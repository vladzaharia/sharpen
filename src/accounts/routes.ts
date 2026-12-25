import {
  accessPage,
  loginSession,
  postedForm,
  revokeSession,
  secretMatches,
  signInDestination,
  validOrigin,
} from "../auth";
import { ACCESS_ERRORS } from "../copy";
import { readAppearance } from "../core/theme";
import type { Env } from "../env";
import { hostMode, hostRole } from "../hosts";
import { bodyText } from "../request-body";
import { barePage } from "../web-routes";
import {
  discordCallback,
  discordReady,
  providerCallback,
  startProvider,
} from "./discord";
import { emailLinkRoute } from "./email-routes";
import { finishSignIn } from "./finish";
import { attachRoute, linkedRoute, linkRoute, linkStartRoute } from "./link";
import { readyMethods } from "./methods";
import { leavesHost } from "./moving";
import { nativeExchange, nativeStartRoute } from "./native";
import { addEmailLink } from "./self-routes";
import { doubledSessions, isDoubled, renewedCookies } from "./session";

async function formLogout(request: Request, env: Env): Promise<Response> {
  // A form's refusal is a page somebody reads; anything else keeps its one line.
  const refusal = (
    kind: "stale" | "session" | "signout",
    text: string,
    status: number,
    token?: string,
  ) =>
    postedForm(request)
      ? barePage(
          kind,
          status,
          new URL(request.url).origin,
          token,
          readAppearance(request),
        )
      : new Response(text, { status });
  const invalid = () => refusal("stale", ACCESS_ERRORS.stale, 403);
  if (!validOrigin(request, env)) return invalid();
  // A doubled cookie reads as no session; sign-out ends every copy that verifies.
  const doubled = isDoubled(request);
  const sessions = doubled
    ? await doubledSessions(request, env).catch(() => undefined)
    : await loginSession(request, env)
        .then((session) => session && [session])
        .catch(() => undefined);
  if (sessions === undefined)
    return refusal("session", ACCESS_ERRORS.session, 503);
  if (!sessions?.length && !doubled) return invalid();
  let form: FormData;
  try {
    const text = await bodyText(request, 8192);
    form = await new Response(text, { headers: request.headers }).formData();
  } catch {
    return invalid();
  }
  const token = form.get("csrf");
  // The form token is tied to the session, and SameSite=Lax keeps the cookie off cross-site posts.
  if (
    typeof token !== "string" ||
    (sessions?.length &&
      !(
        await Promise.all(
          sessions.map((session) => secretMatches(token, session.csrf)),
        )
      ).some(Boolean))
  )
    return invalid();
  const headers = new Headers({ Location: "/", "Cache-Control": "no-store" });
  try {
    for (const value of await revokeSession(sessions ?? [], request, env))
      headers.append("Set-Cookie", value);
  } catch {
    return refusal("signout", ACCESS_ERRORS.logout, 503, token);
  }
  // A renewal from the read above must not bring the cookie back.
  renewedCookies(request, new Headers());
  const response = new Response(null, { status: 303, headers });
  // Signed out, the root of these two hosts is on the sign-in host.
  const { hostname } = new URL(request.url);
  const role = hostRole(hostname);
  return hostMode(hostname) !== "single" && (role === "home" || role === "go")
    ? leavesHost(response)
    : response;
}

/** The routes the accounts layer serves, or null for a path it does not own. */
export async function accountsRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  switch (url.pathname) {
    case "/auth/email/add":
      if (
        hostMode(url.hostname) !== "single" &&
        hostRole(url.hostname) !== "auth"
      )
        return new Response("Not found", { status: 404 });
      return addEmailLink(request, env);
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
        : startProvider(
            request,
            env,
            "discord",
            signInDestination(url.searchParams),
            url.searchParams.get("interactive") === "1",
          );
    }
    case "/auth/apple":
    case "/auth/google":
    case "/auth/callback/apple":
    case "/auth/callback/google": {
      if (
        hostMode(url.hostname) !== "single" &&
        hostRole(url.hostname) !== "auth"
      )
        return new Response("Not found", { status: 404 });
      const method = url.pathname.endsWith("apple") ? "apple" : "google";
      // A provider with no credentials has no routes at all.
      if (!readyMethods(env).some((m) => m.id === method))
        return new Response("Not found", { status: 404 });
      if (url.pathname.startsWith("/auth/callback/"))
        return providerCallback(request, env);
      if (request.method !== "GET")
        return new Response("Not found", { status: 404 });
      return startProvider(
        request,
        env,
        method,
        signInDestination(url.searchParams),
        true,
      );
    }
    case "/auth/link/apple":
    case "/auth/link/google":
      if (
        hostMode(url.hostname) !== "single" &&
        hostRole(url.hostname) !== "auth"
      )
        return new Response("Not found", { status: 404 });
      return linkStartRoute(
        request,
        env,
        url.pathname.endsWith("apple") ? "apple" : "google",
      );
    case "/auth/email/attach":
    case "/auth/linked":
    case "/auth/link":
      if (
        hostMode(url.hostname) !== "single" &&
        hostRole(url.hostname) !== "auth"
      )
        return new Response("Not found", { status: 404 });
      if (url.pathname === "/auth/linked") return linkedRoute(request, env);
      return url.pathname === "/auth/link"
        ? linkRoute(request, env)
        : attachRoute(request, env);
    case "/auth/email":
      if (
        hostMode(url.hostname) !== "single" &&
        hostRole(url.hostname) !== "auth"
      )
        return new Response("Not found", { status: 404 });
      return emailLinkRoute(request, env);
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
