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
import { libraryCookies } from "./cookies";
import { accounts } from "./index";
import type { OAuthMethodId } from "./methods";
import { finishPath, nativePending } from "./native";
import { carryRenewals, startedClears } from "./session";

const LOGIN_SECONDS = 600;
/** Discord answers a silent attempt it cannot complete with one of these. */
const RETRY_ERRORS = [
  "consent_required",
  "login_required",
  "interaction_required",
];

export type Login = {
  silent: boolean;
  /** The provider this attempt started with. */
  method?: OAuthMethodId;
  next: string;
  expires: number;
  sheet?: string;
  state?: string;
};

/** Reads the login cookie this attempt set, or null when it is missing, forged or expired. */
export async function readLogin(request: Request, env: Env) {
  const login = await readCookie<Login>(
    cookie(request, LOGIN_COOKIE),
    env.SESSION_SECRET,
  );
  return login && { ...login, next: safeReturnPath(login.next) };
}

export { discordReady } from "./methods";

/** Starts sign-in with one provider through the library and sends the browser there. For Discord, a silent attempt asks for nothing on screen and an interactive one asks for consent; Apple and Google always show their own screen. */
export async function startProvider(
  request: Request,
  env: Env,
  method: OAuthMethodId,
  next: string,
  interactive: boolean,
): Promise<Response> {
  const url = new URL(request.url);
  const pending = await nativePending(request, env, url);
  if (
    url.searchParams.has("sheet") &&
    (!pending || pending.approved || pending.next !== next)
  )
    return accessPage(request, env, "expired", 400);
  // Better Auth round-trips this path inside its provider state.
  const finish = finishPath(pending?.attempt);
  const auth = originOf(url.origin, "auth");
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
          provider: method,
          callbackURL: finish,
          errorCallbackURL: finish,
          disableRedirect: true,
          additionalParams:
            method === "discord" && interactive
              ? { prompt: "consent" }
              : undefined,
        }),
      }),
    )
    .catch(() => null);
  const target = started?.ok
    ? ((await started.json().catch(() => null)) as { url?: unknown } | null)
        ?.url
    : null;
  if (!started || typeof target !== "string")
    return accessPage(
      request,
      env,
      method === "discord" ? "discord" : "setup",
      502,
      next,
    );
  const response = new Response(null, {
    status: 302,
    headers: { Location: target, "Cache-Control": "no-store" },
  });
  for (const value of started.headers.getSetCookie())
    response.headers.append("Set-Cookie", value);
  const login = await signCookie(
    {
      silent: method === "discord" && !interactive,
      method,
      next,
      expires: Date.now() + LOGIN_SECONDS * 1000,
      ...(pending
        ? {
            sheet: pending.attempt,
            state: new URL(target).searchParams.get("state"),
          }
        : {}),
    },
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
    if (
      login?.silent &&
      (!login.sheet ||
        (login.state &&
          url.searchParams.getAll("state").length === 1 &&
          url.searchParams.get("state") === login.state))
    ) {
      const retry = new URL("/auth/discord", url.origin);
      retry.searchParams.set("interactive", "1");
      retry.searchParams.set("next", login.next);
      if (login.sheet) retry.searchParams.set("sheet", login.sheet);
      return Response.redirect(retry.toString(), 302);
    }
  }
  return providerCallback(request, env);
}

/** The library's callback for any provider. */
export async function providerCallback(
  request: Request,
  env: Env,
): Promise<Response> {
  const url = new URL(request.url);
  // The library reads its own cookies, each only when it is named exactly once.
  const headers = new Headers(request.headers);
  headers.set("Cookie", libraryCookies(request.headers.get("Cookie")));
  const own = new Request(request, { headers });
  carryRenewals(own, request);
  const response = await accounts(env, url.origin).handler(own);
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
