import {
  accessPage,
  loginSession,
  revokeSession,
  secretMatches,
  validOrigin,
} from "../auth";
import { ACCESS_ERRORS } from "../copy";
import type { Env } from "../env";
import { hostMode, hostRole } from "../hosts";
import { bodyText } from "../request-body";
import { signInDestination } from "../auth";
import { discordCallback, discordReady, startDiscord } from "./discord";
import { finishSignIn } from "./finish";
import { nativeExchange, nativeStartRoute } from "./native";
import { renewedCookies } from "./session";

async function formLogout(request: Request, env: Env): Promise<Response> {
  const invalid = () => new Response(ACCESS_ERRORS.stale, { status: 403 });
  if (!validOrigin(request, env)) return invalid();
  const session = await loginSession(request, env).catch(() => undefined);
  if (session === undefined)
    return new Response(ACCESS_ERRORS.session, { status: 503 });
  if (!session) return invalid();
  let form: FormData;
  try {
    const text = await bodyText(request, 8192);
    form = await new Response(text, { headers: request.headers }).formData();
  } catch {
    return invalid();
  }
  const token = form.get("csrf");
  // The form token is tied to the session, and SameSite=Lax keeps the cookie off cross-site posts.
  if (typeof token !== "string" || !(await secretMatches(token, session.csrf)))
    return invalid();
  const headers = new Headers({ Location: "/", "Cache-Control": "no-store" });
  try {
    for (const value of await revokeSession(session, request, env))
      headers.append("Set-Cookie", value);
  } catch {
    return new Response(ACCESS_ERRORS.logout, { status: 503 });
  }
  // A renewal from the read above must not bring the cookie back.
  renewedCookies(request, new Headers());
  return new Response(null, { status: 303, headers });
}

/** The routes the accounts layer serves, or null for a path it does not own. */
export async function accountsRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  switch (url.pathname) {
    case "/auth/logout":
      return request.method === "POST" ? formLogout(request, env) : null;
    case "/auth/discord":
    case "/auth/callback/discord":
    case "/auth/finish": {
      // Only the auth host starts or finishes OAuth, whatever the method or framing.
      if (
        hostMode(url.hostname) !== "single" &&
        hostRole(url.hostname) !== "auth"
      )
        return new Response("Not found", { status: 404 });
      if (!discordReady(env))
        return accessPage(
          request,
          env,
          "setup",
          503,
          signInDestination(url.searchParams),
        );
      if (url.pathname === "/auth/callback/discord")
        return discordCallback(request, env);
      if (request.method !== "GET")
        return new Response("Not found", { status: 404 });
      return url.pathname === "/auth/finish"
        ? finishSignIn(request, env)
        : startDiscord(
            request,
            env,
            signInDestination(url.searchParams),
            url.searchParams.get("interactive") === "1",
          );
    }
    case "/auth/native/start":
    case "/auth/native/exchange": {
      if (
        hostMode(url.hostname) !== "single" &&
        hostRole(url.hostname) !== "auth"
      )
        return new Response("Not found", { status: 404 });
      if (!discordReady(env))
        return accessPage(
          request,
          env,
          "setup",
          503,
          signInDestination(url.searchParams),
        );
      return url.pathname === "/auth/native/start"
        ? nativeStartRoute(request, env)
        : nativeExchange(request, env);
    }
    default:
      return null;
  }
}
