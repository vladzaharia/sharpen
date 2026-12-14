import {
  accessPage,
  browserNavigation,
  HANDOFF_PATH,
  handoffApproval,
  LOGIN_CLEAR,
  loginSession,
} from "../auth";
import type { Env } from "../env";
import { loginReturnUrl } from "../hosts";
import { readLogin } from "./discord";

/** The library's own codes for a state that is gone, replayed or past its time: the attempt cannot be finished, only started again. */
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
  const login = await readLogin(request, env);
  const error = url.searchParams.get("error");
  if (error) {
    const [kind, status] =
      error === "access_denied"
        ? (["cancelled", 400] as const)
        : EXPIRED.includes(error)
          ? (["expired", 400] as const)
          : (["discord", 502] as const);
    return cleared(await accessPage(request, env, kind, status, login?.next));
  }
  const session = login && (await loginSession(request, env, true));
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
