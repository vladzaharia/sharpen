import {
  checkedReturn,
  HANDOFF_PATH,
  handoffApproval,
  loginSession,
} from "../auth";
import { readWorn } from "../core/theme";
import type { Env } from "../env";
import { originOf, publicUrl } from "../hosts";
import { reviewDestination } from "../review/access";
import { signedServer } from "../server-brand";
import { signInPage } from "../web-routes";
import { accounts } from "./index";
import { leavesHost } from "./moving";
import { finishPath, nativeInProgress } from "./native";
import { sessionKey, startedClears } from "./session";

const SESSION_TOKEN_COOKIE = "__Secure-sharpen.session_token";

/** Only the same-origin /signin form reaches here. Never replaces a live session. Returns a response, or the checked `next` when the credentials are wrong. */
export async function signInDemo(
  request: Request,
  env: Env,
  form: URLSearchParams,
): Promise<Response | string> {
  const next = reviewDestination(checkedReturn(form.get("next")));
  const username = form.get("username");
  const password = form.get("password");
  if (
    !next ||
    form.get("step") !== "password" ||
    form.size !== 4 ||
    username === null ||
    password === null
  )
    return new Response(null, { status: 400 });
  const url = new URL(request.url);
  // An app's sheet signs in again whatever it already holds; its old session is never approved.
  const held = await loginSession(request, env, true);
  const sheet = await nativeInProgress(request, env, held);
  if (!sheet && !held && url.searchParams.has("sheet"))
    return new Response("Sign in again", { status: 400 });
  if (!sheet && held)
    return new Response(null, {
      status: 303,
      headers: {
        Location: publicUrl("/signin", url.origin),
        "Cache-Control": "no-store",
      },
    });
  const origin = originOf(url.origin, "auth");
  const headers = new Headers({
    "Content-Type": "application/json",
    Origin: origin,
  });
  const ip = request.headers.get("CF-Connecting-IP");
  if (ip) headers.set("CF-Connecting-IP", ip);
  const result = await accounts(env, url.origin).handler(
    new Request(`${origin}/auth/sign-in/username`, {
      method: "POST",
      headers,
      body: JSON.stringify({ username, password }),
    }),
  );
  if (result.status === 429) {
    const page = signInPage(
      next,
      await signedServer(env, next),
      url.origin,
      readWorn(request),
      {
        kind: "password",
        address: username,
        error: "limited",
        wait: Number(result.headers.get("X-Retry-After")) || undefined,
      },
      request.headers.get("User-Agent") ?? "",
      sheet?.attempt,
      env,
    );
    return page;
  }
  // A person's account, a disabled one and a wrong password all end here: the library refuses the session or the password.
  if (result.status >= 500) {
    const body = await result.json<{ code?: string }>().catch(() => null);
    if (body?.code !== "FAILED_TO_CREATE_SESSION")
      return new Response(null, { status: 503 });
    return next;
  }
  if (result.status !== 200) return next;
  const cookies = result.headers.getSetCookie();
  const session = cookies
    .find((c) => c.startsWith(`${SESSION_TOKEN_COOKIE}=`))
    ?.split(";")[0]
    ?.slice(SESSION_TOKEN_COOKIE.length + 1);
  if (!session) return new Response(null, { status: 503 });
  const out = new Headers({
    Location: sheet ? finishPath(sheet.attempt) : HANDOFF_PATH,
    "Cache-Control": "no-store",
  });
  for (const value of [...cookies, ...startedClears(request.url)])
    out.append("Set-Cookie", value);
  if (sheet)
    return leavesHost(new Response(null, { status: 303, headers: out }));
  out.append(
    "Set-Cookie",
    await handoffApproval(
      env,
      {
        key: await sessionKey(decodeURIComponent(session).split(".")[0] ?? ""),
      },
      next,
      true,
    ),
  );
  return new Response(null, { status: 303, headers: out });
}
