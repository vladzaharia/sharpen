import {
  accessPage,
  cookie,
  LOGIN_COOKIE,
  readCookie,
  safeReturnPath,
  signCookie,
} from "../auth";
import type { Env } from "../env";
import { originOf } from "../hosts";
import { accounts } from "./index";
import { FINISH_PATH } from "./options";
import { startedClears } from "./session";

const LOGIN_SECONDS = 600;
/** Discord answers a silent attempt it cannot complete with one of these. */
const RETRY_ERRORS = [
  "consent_required",
  "login_required",
  "interaction_required",
];

export type Login = { silent: boolean; next: string; expires: number };

/** Reads the login cookie this attempt set, or null when it is missing, forged or expired. */
export async function readLogin(request: Request, env: Env) {
  const login = await readCookie<Login>(
    cookie(request, LOGIN_COOKIE),
    env.SESSION_SECRET,
  );
  return login && { ...login, next: safeReturnPath(login.next) };
}

/** Whether the secrets a Discord sign-in needs are all present. */
export const discordReady = (env: Env) =>
  Boolean(
    env.SESSION_SECRET &&
      env.SESSION_SECRET.length >= 32 &&
      env.DISCORD_APPLICATION_ID &&
      env.DISCORD_CLIENT_SECRET,
  );

/** Starts Discord sign-in through the library and sends the browser to Discord. A silent attempt asks for nothing on screen; an interactive one asks for consent. */
export async function startDiscord(
  request: Request,
  env: Env,
  next: string,
  interactive: boolean,
): Promise<Response> {
  const auth = originOf(new URL(request.url).origin, "auth");
  const headers = new Headers({
    "Content-Type": "application/json",
    Origin: auth,
  });
  const ip = request.headers.get("CF-Connecting-IP");
  if (ip) headers.set("CF-Connecting-IP", ip);
  const started = await accounts(env, auth)
    .handler(
      new Request(`${auth}/auth/sign-in/social`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          provider: "discord",
          callbackURL: FINISH_PATH,
          errorCallbackURL: FINISH_PATH,
          disableRedirect: true,
          additionalParams: interactive ? { prompt: "consent" } : undefined,
        }),
      }),
    )
    .catch(() => null);
  const target = started?.ok
    ? ((await started.json().catch(() => null)) as { url?: unknown } | null)
        ?.url
    : null;
  if (!started || typeof target !== "string")
    return accessPage(request, env, "discord", 502, next);
  const response = new Response(null, {
    status: 302,
    headers: { Location: target, "Cache-Control": "no-store" },
  });
  for (const value of started.headers.getSetCookie())
    response.headers.append("Set-Cookie", value);
  const login = await signCookie(
    { silent: !interactive, next, expires: Date.now() + LOGIN_SECONDS * 1000 },
    env.SESSION_SECRET,
  );
  response.headers.append(
    "Set-Cookie",
    `${LOGIN_COOKIE}=${login}; Path=/; Max-Age=${LOGIN_SECONDS}; Secure; HttpOnly; SameSite=Lax`,
  );
  return response;
}

/** The library's Discord callback. A silent attempt Discord refuses goes round once more with consent; everything else is the library's. */
export async function discordCallback(
  request: Request,
  env: Env,
): Promise<Response> {
  const url = new URL(request.url);
  if (RETRY_ERRORS.includes(url.searchParams.get("error") ?? "")) {
    const login = await readLogin(request, env);
    if (login?.silent) {
      const retry = new URL("/auth/discord", url.origin);
      retry.searchParams.set("interactive", "1");
      retry.searchParams.set("next", login.next);
      return Response.redirect(retry.toString(), 302);
    }
  }
  const response = await accounts(env, url.origin).handler(request);
  // A session that starts drops what the old sessions left in the browser.
  const started = response.headers
    .getSetCookie()
    .some(
      (c) =>
        c.startsWith("__Secure-sharpen.session_token=") &&
        !/;\s*Max-Age=0\b/i.test(c),
    );
  if (!started) return response;
  const out = new Response(response.body, response);
  for (const value of startedClears(request.url))
    out.headers.append("Set-Cookie", value);
  return out;
}
