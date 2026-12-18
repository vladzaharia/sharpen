import {
  browserNavigation,
  checkedReturn,
  HANDOFF_PATH,
  handoffApproval,
  LOGIN_CLEAR,
  loginSession,
  randomToken,
  readCookie,
  revokeSession,
  signCookie,
  signIns,
  uniqueCookie,
} from "../auth";
import { ACCESS_ERRORS } from "../copy";
import type { Env } from "../env";
import { publicUrl } from "../hosts";
import { type NativeApp, nativeCallback } from "../native-apps";
import { nativeKey, nativeProof, nativeStart } from "../native-auth";
import { SIGN_IN_METHODS } from "./methods";
import { issueSession, type SignedIn } from "./session";

const NATIVE_COOKIE = "__Host-sharpen_native";
const NATIVE_SECONDS = 600;
const NATIVE_CLEAR = `${NATIVE_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`;

/** The sign-in starts a shell may name with `via`. No start means the primary method; anything else opens the sign-in page with every method. */
export const SIGN_IN_STARTS: ReadonlySet<string> = new Set(
  SIGN_IN_METHODS.map((method) => method.start),
);

export interface Pending {
  app: NativeApp;
  state: string;
  challenge: string;
  next: string;
  started: number;
  /** Key of the session the sheet held when it started; that session is never approved. */
  before: string | null;
  expires: number;
}

/** Starts a sign-in for an installed app in the browser sheet. */
export async function nativeStartRoute(
  request: Request,
  env: Env,
): Promise<Response> {
  const url = new URL(request.url);
  const intent = nativeStart(url, checkedReturn);
  if (
    request.method !== "GET" ||
    !intent ||
    request.headers.get("Sec-Fetch-Dest") === "iframe" ||
    request.headers.get("Sec-Purpose")?.includes("prefetch") ||
    // The system browser sheet opens this URL itself. A website's link, redirect or form is cross-site or same-site, and may not sign a visitor out. A client with no Fetch-Metadata is allowed, as for the exchange.
    (request.headers.get("Sec-Fetch-Site") ?? "none") !== "none" ||
    (request.headers.get("Sec-Fetch-Mode") ?? "navigate") !== "navigate" ||
    (request.headers.get("Sec-Fetch-Dest") ?? "document") !== "document"
  )
    return new Response("Invalid sign-in", { status: 400 });
  const held = await loginSession(request, env, true).catch(() => undefined);
  if (held === undefined)
    return new Response(ACCESS_ERRORS.session, { status: 503 });
  const now = Date.now();
  const pending: Pending = {
    ...intent.native,
    next: intent.next,
    started: now,
    before: held?.key ?? null,
    expires: now + NATIVE_SECONDS * 1000,
  };
  const query = new URLSearchParams({ next: intent.next });
  // Apps built before `via` existed send none and want the primary method.
  const via = intent.via ?? SIGN_IN_METHODS[0]?.start;
  const location =
    via && SIGN_IN_STARTS.has(via)
      ? `${via}?${query}`
      : publicUrl(`/signin?${query}`, url.origin);
  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      "Cache-Control": "no-store",
      "Set-Cookie": `${NATIVE_COOKIE}=${await signCookie(pending, env.SESSION_SECRET)}; Path=/; Max-Age=${NATIVE_SECONDS}; Secure; HttpOnly; SameSite=Lax`,
    },
  });
}

/** The app's sign-in this browser sheet has started and not yet ended, or null. */
export const nativePending = (request: Request, env: Env) =>
  readCookie<Pending>(uniqueCookie(request, NATIVE_COOKIE), env.SESSION_SECRET);

/** Whether the sheet is signing in an app right now: the pending sign-in is unexpired and the browser still holds only the session it started with. A stale cookie after any other sign-in is not in progress. */
export async function nativeInProgress(
  request: Request,
  env: Env,
  held: { key: string } | null,
) {
  const pending = await nativePending(request, env);
  return pending && (held === null || held.key === pending.before)
    ? pending
    : null;
}

/** Where the sheet's sign-in ends. Null when the sheet is not signing in an app. */
export async function nativeFinish(
  request: Request,
  env: Env,
  session: SignedIn | null,
): Promise<Response | null> {
  const pending = await nativePending(request, env);
  if (!pending) return null;
  const url = new URL(request.url);
  const end = (
    result: { code: string } | { error: "cancelled" | "failed" },
    clear: string[] = [],
  ) => {
    const response = nativeCallback(
      pending.app,
      url.origin,
      pending.state,
      result,
    );
    for (const value of [...clear, NATIVE_CLEAR, LOGIN_CLEAR])
      response.headers.append("Set-Cookie", value);
    return response;
  };
  const error = url.searchParams.get("error");
  if (error)
    return end({ error: error === "access_denied" ? "cancelled" : "failed" });
  // A prefetch must not spend the sign-in.
  if (!browserNavigation(request))
    return new Response("Sign in again", { status: 400 });
  // A session the sheet already had is not this sign-in.
  if (!session || session.key === pending.before)
    return end({ error: "failed" });
  try {
    const code = randomToken();
    const proof = await nativeKey(
      { app: pending.app, state: pending.state, challenge: pending.challenge },
      code,
    );
    await signIns(env, proof.row).saveNativeApproval(
      proof.row,
      await proof.seal({
        accountId: session.accountId,
        issuedAt: new Date().toISOString(),
        next: pending.next,
        method: session.method,
      }),
    );
    // The system browser keeps no session.
    return end({ code }, await revokeSession(session, request, env));
  } catch {
    return end({ error: "failed" });
  }
}

/** Trades an approved code for the web view's own session. */
export async function nativeExchange(
  request: Request,
  env: Env,
): Promise<Response> {
  const url = new URL(request.url);
  const again = () => new Response("Sign in again", { status: 400 });
  const proof = await nativeProof(request, url).catch(() => null);
  if (!proof) return again();
  let identity: Awaited<ReturnType<typeof proof.open>> | null;
  try {
    const sealed = await signIns(env, proof.row).takeNativeApproval(proof.row);
    identity = sealed ? await proof.open(sealed) : null;
  } catch {
    return new Response(ACCESS_ERRORS.session, { status: 503 });
  }
  if (
    typeof identity?.accountId !== "string" ||
    typeof identity.issuedAt !== "string"
  )
    return again();
  // A sign out everywhere, or the removal of the method that approved it, ends the approval too.
  const method =
    identity.method === "discord" || identity.method === "email"
      ? identity.method
      : null;
  const ended = await env.ACCOUNTS.prepare(
    `SELECT 1 FROM "account_events" WHERE "accountId" = ?1 AND "createdAt" > ?2 AND ("kind" = 'signed-out-everywhere' OR ("kind" = 'method-removed' AND "method" = ?3)) LIMIT 1`,
  )
    .bind(identity.accountId, identity.issuedAt, method ?? "discord")
    .first()
    .catch(() => true);
  if (ended) return again();
  const issued = await issueSession(
    env,
    url.origin,
    identity.accountId,
    undefined,
    method ?? undefined,
  ).catch(() => null);
  if (!issued) return again();
  const headers = new Headers({
    Location: HANDOFF_PATH,
    "Cache-Control": "no-store",
  });
  for (const value of issued.setCookie) headers.append("Set-Cookie", value);
  headers.append(
    "Set-Cookie",
    await handoffApproval(env, issued.session, identity.next, false),
  );
  return new Response(null, { status: 303, headers });
}
