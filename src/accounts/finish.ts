import {
  accessPage,
  browserNavigation,
  HANDOFF_PATH,
  handoffApproval,
  LOGIN_CLEAR,
  loginSession,
} from "../auth";
import { readAppearance } from "../core/theme";
import type { Env } from "../env";
import { loginReturnUrl } from "../hosts";
import { unknownProviderPage } from "../web-routes";
import { readLogin } from "./discord";
import { providerLinkCookie, readLink } from "./link.ts";
import { APPLE_METHOD, GOOGLE_METHOD } from "./methods.ts";
import { nativeFinish, nativeInProgress } from "./native";

/** The library's own codes for a state that is gone, replayed or past its time: the attempt cannot be finished, only started again. */
const UNKNOWN = ["signup_disabled", "account_not_linked"];
const EXPIRED = ["state_mismatch", "state_not_found", "state_invalid"];

function cleared(response: Response) {
  response.headers.set("Cache-Control", "no-store");
  response.headers.append("Set-Cookie", LOGIN_CLEAR);
  return response;
}

/** Where the library's Discord callback ends, signed in or not. A signed-in browser goes on through the hand-off approval; every failure ends on the access page. */
export async function finishSignIn(
  request: Request,
  env: Env,
): Promise<Response> {
  const url = new URL(request.url);
  // An app's sheet finishes with its own approval, whatever method signed in.
  const session = await loginSession(request, env, true);
  const login = await readLogin(request, env);
  const error = url.searchParams.get("error");
  // An Apple or Google identity no account holds creates nothing; Discord is the one way on.
  if (
    error &&
    UNKNOWN.includes(error) &&
    (login?.method === "apple" || login?.method === "google") &&
    browserNavigation(request)
  ) {
    // Keep the person in the same sheet. Only a web sign-in may
    // carry a pending link through Discord.
    if (login.sheet || url.searchParams.has("sheet")) {
      const pending = await nativeInProgress(request, env, session);
      if (
        !pending ||
        pending.attempt !== login.sheet ||
        pending.next !== login.next
      )
        return accessPage(request, env, "expired", 400);
    }
    const page = cleared(
      unknownProviderPage(
        (login.method === "apple" ? APPLE_METHOD : GOOGLE_METHOD).label,
        login.next,
        url.origin,
        readAppearance(request),
        login.sheet,
      ),
    );
    if (!login.sheet)
      page.headers.append(
        "Set-Cookie",
        await providerLinkCookie(env, login.method, login.next),
      );
    return page;
  }
  const native = await nativeFinish(request, env);
  if (native) return native;
  // A stale sheet never becomes a normal web sign-in, even after a second sheet opens.
  if (url.searchParams.has("sheet"))
    return accessPage(request, env, "expired", 400);
  if (login?.sheet) return accessPage(request, env, "expired", 400);
  // Only an ordinary web login can confirm an email attachment. A previous browser tab must not intercept an app's return.
  if (
    session?.method === "discord" &&
    !session.audience &&
    !error &&
    browserNavigation(request) &&
    (await readLink(request, env))
  )
    return cleared(
      new Response(null, { status: 302, headers: { Location: "/auth/link" } }),
    );
  if (error) {
    const [kind, status] =
      error === "access_denied"
        ? (["cancelled", 400] as const)
        : EXPIRED.includes(error)
          ? (["expired", 400] as const)
          : (["discord", 502] as const);
    return cleared(
      await accessPage(request, env, kind, status, login?.next, login?.method),
    );
  }
  if (!login || !session)
    return cleared(await accessPage(request, env, "expired", 400));
  if (!browserNavigation(request))
    return cleared(
      new Response(null, {
        status: 302,
        headers: { Location: loginReturnUrl(login.next, url.origin) },
      }),
    );
  const response = cleared(
    new Response(null, { status: 302, headers: { Location: HANDOFF_PATH } }),
  );
  response.headers.append(
    "Set-Cookie",
    await handoffApproval(env, session, login.next, false),
  );
  return response;
}
