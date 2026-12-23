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
import { DELETE_ACCOUNT } from "../core/app-head";
import { playerPaths } from "../core/player-paths";
import type { Env } from "../env";
import { publicUrl } from "../hosts";
import { deletionReturn, type NativeApp, nativeCallback } from "../native-apps";
import {
  type NativeIdentity,
  nativeKey,
  nativeProof,
  nativeStart,
} from "../native-auth";
import { CANONICAL_ORIGIN } from "../origin";
import { redeemLinkTicket } from "./link-ticket.ts";
import {
  accountMethodId,
  readyMethods,
  SIGN_IN_METHODS,
  signInStarts,
} from "./methods";
import { FINISH_PATH } from "./options";
import {
  issueSession,
  requestWith,
  startedClears,
  takeSessionCookies,
} from "./session";
import { confirmSheetLink } from "./unconfirmed.ts";

const NATIVE_COOKIE = "__Host-sharpen_native";
const NATIVE_SECONDS = 600;
const NATIVE_CLEAR = `${NATIVE_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`;

export interface Pending {
  app: NativeApp;
  state: string;
  challenge: string;
  next: string;
  started: number;
  /** Correlates this browser navigation without forwarding app state to a provider. */
  attempt: string;
  /** The signed session the callback made for this attempt, the only one that can become an approval. It is kept here and never in the browser's shared cookies, so a website session stays as it was. */
  approved?: string;
  /** Key of the session the sheet held when it started; that session is never approved. */
  before: string | null;
  /** The account whose web view asked to link a provider, from a spent ticket: `key` is the web view's session, `session` the signed link-only session once the sheet has started its link. */
  link?: {
    accountId: string;
    method: "apple" | "google";
    key: string;
    session?: string;
  };
  /** Set only by the link's own end, after the provider is held by that account. A link sheet is approved by nothing else. */
  linked?: true;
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
  // A link spends its ticket, which must be for this app and this provider.
  let link: Pending["link"];
  if (intent.link) {
    const { method, ticket } = intent.link;
    const spent = readyMethods(env).some((m) => m.id === method)
      ? await redeemLinkTicket(env, ticket, intent.native.app)
      : null;
    if (!spent || spent.method !== method)
      return new Response("Invalid sign-in", { status: 400 });
    link = spent;
  }
  const now = Date.now();
  const pending: Pending = {
    ...intent.native,
    next: intent.next,
    started: now,
    attempt: randomToken(),
    before: held?.key ?? null,
    ...(link ? { link } : {}),
    expires: now + NATIVE_SECONDS * 1000,
  };
  const query = new URLSearchParams({
    next: intent.next,
    sheet: pending.attempt,
  });
  // Apps built before `via` existed send none and want the primary method.
  const via = link
    ? `/auth/link/${link.method}`
    : (intent.via ?? SIGN_IN_METHODS[0]?.start);
  const location =
    via && (link || signInStarts(env).has(via))
      ? `${via}?${query}`
      : publicUrl(`/signin?${query}`, url.origin);
  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      "Cache-Control": "no-store",
      "Set-Cookie": await pendingCookie(pending, env),
    },
  });
}

export async function pendingCookie(pending: Pending, env: Env) {
  const seconds = Math.max(0, Math.ceil((pending.expires - Date.now()) / 1000));
  return `${NATIVE_COOKIE}=${await signCookie(pending, env.SESSION_SECRET)}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`;
}

/** A closed sheet leaves its cookies in the browser. A navigation must name
 * the same, unexpired attempt, even if it goes to the very same game. */
export async function nativePending(
  request: Request,
  env: Env,
  url = new URL(request.url),
) {
  const attempts = url.searchParams.getAll("sheet");
  if (attempts.length !== 1 || !attempts[0]) return null;
  const pending = await readCookie<Pending>(
    uniqueCookie(request, NATIVE_COOKIE),
    env.SESSION_SECRET,
  );
  return pending?.attempt === attempts[0] ? pending : null;
}

export const finishPath = (sheet?: string) =>
  sheet ? `${FINISH_PATH}?sheet=${encodeURIComponent(sheet)}` : FINISH_PATH;

/** Moves the session a sheet's sign-in made out of the shared cookies and into
 * the pending sign-in. The browser's own session stays, and a concurrent login
 * in another tab never supplies the identity to an app. */
export async function bindNativeSession(
  request: Request,
  env: Env,
  headers: Headers,
) {
  const location = headers.get("Location");
  if (!location?.startsWith(`${FINISH_PATH}?`)) return;
  const url = new URL(location, request.url);
  if (!url.searchParams.has("sheet")) return;
  const approved = takeSessionCookies(headers);
  if (!approved) return;
  const pending = await nativePending(request, env, url);
  if (
    !pending ||
    pending.link ||
    pending.approved ||
    location !== finishPath(pending.attempt)
  ) {
    // No sign-in is waiting for this session, so nobody would hold it.
    await revokeSession([], requestWith(request, approved), env);
    return;
  }
  headers.append(
    "Set-Cookie",
    await pendingCookie({ ...pending, approved }, env),
  );
}

/** Whether the sheet is signing in an app right now: the pending sign-in is unexpired and the browser still holds only the session it started with. A stale cookie after any other sign-in is not in progress. */
export async function nativeInProgress(
  request: Request,
  env: Env,
  held: { key: string } | null,
) {
  const pending = await nativePending(request, env);
  return pending &&
    !pending.approved &&
    (held === null || held.key === pending.before)
    ? pending
    : null;
}

/** Where the sheet's sign-in ends. Null when the sheet is not signing in an app. */
export async function nativeFinish(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const pending = await nativePending(request, env);
  if (!pending) return null;
  const url = new URL(request.url);
  const end = (
    result: { code: string } | { error: "cancelled" | "failed" },
  ) => {
    const response = nativeCallback(
      pending.app,
      url.origin,
      pending.state,
      result,
    );
    for (const value of [NATIVE_CLEAR, LOGIN_CLEAR])
      response.headers.append("Set-Cookie", value);
    return response;
  };
  // The sheet's own session ends with the sheet, however it ends. The browser's is not touched.
  const signed = pending.link ? pending.link.session : pending.approved;
  const own = signed ? requestWith(request, signed) : null;
  const session = own && (await loginSession(own, env, true));
  const endOwn = async () => {
    if (own) await revokeSession(session ?? [], own, env);
  };
  const error = url.searchParams.get("error");
  if (error) {
    await endOwn();
    return end({ error: error === "access_denied" ? "cancelled" : "failed" });
  }
  // A prefetch must not spend the sign-in.
  if (!browserNavigation(request))
    return new Response("Sign in again", { status: 400 });
  // Seals an approval the app can redeem once with its own verifier.
  const approve = async (identity: NativeIdentity) => {
    const code = randomToken();
    const proof = await nativeKey(
      { app: pending.app, state: pending.state, challenge: pending.challenge },
      code,
    );
    await signIns(env, proof.row).saveNativeApproval(
      proof.row,
      await proof.seal(identity),
    );
    return code;
  };
  if (pending.link) {
    await endOwn();
    // Only the link's own end, after the provider is held, approves; a session never does. Nor does a link without the asking session's key.
    if (!pending.linked || typeof pending.link.key !== "string")
      return end({ error: "failed" });
    try {
      return end({
        code: await approve({
          accountId: pending.link.accountId,
          issuedAt: new Date().toISOString(),
          next: pending.next,
          method: "discord",
          kind: "link",
          link: pending.link.key,
          provider: pending.link.method,
          sheet: pending.attempt,
        }),
      });
    } catch {
      return end({ error: "failed" });
    }
  }
  // A session the browser already had is not this sign-in.
  if (!session) return end({ error: "failed" });
  try {
    const code = await approve({
      accountId: session.accountId,
      issuedAt: new Date().toISOString(),
      next: pending.next,
      method: session.method,
    });
    await endOwn();
    return end({ code });
  } catch {
    await endOwn().catch(() => undefined);
    return end({ error: "failed" });
  }
}

/** Where a link made in an app ends: where the new sign-in is seen. The app knows the return as
 * Stride's Settings, so the account is named only here, once it has asked. */
function linkedReturn(next: string) {
  const url = new URL(next, CANONICAL_ORIGIN);
  if (url.pathname !== playerPaths.settings) return next;
  url.searchParams.set("side", "account");
  return playerPaths.home + url.search;
}

/** Trades an approved code for the web view's own session. A link approval is redeemed only by the web view session that asked, which stays; nothing new is issued. */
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
  const method = accountMethodId(identity.method);
  // Legacy approvals have no method. Review accounts use a separate audience.
  if (identity.method != null && identity.method !== "password" && !method)
    return again();
  const ended = await env.ACCOUNTS.prepare(
    `SELECT 1 FROM "account_events" WHERE "accountId" = ?1 AND "createdAt" > ?2 AND ("kind" = 'signed-out-everywhere' OR ("kind" = 'method-removed' AND "method" = ?3))
     UNION ALL SELECT 1 FROM "user" WHERE "id" = ?1 AND "signedOutAt" > ?2 LIMIT 1`,
  )
    .bind(identity.accountId, identity.issuedAt, method ?? "discord")
    .first()
    .catch(() => true);
  if (ended) return again();
  // The destination alias is restored only after the app's one-time proof.
  const next =
    identity.next === deletionReturn(request) ? DELETE_ACCOUNT : identity.next;
  // An approval of a link is never traded for a session, whatever it lacks.
  if (identity.kind === "link" || identity.link !== undefined) {
    const held = await loginSession(request, env, true).catch(() => null);
    if (
      !held ||
      held.audience ||
      held.method !== "discord" ||
      held.key !== identity.link ||
      held.accountId !== identity.accountId
    )
      return again();
    // The identity the sheet linked becomes usable only now, when the asking session is confirmed.
    if (
      (identity.provider !== "apple" && identity.provider !== "google") ||
      typeof identity.sheet !== "string" ||
      !(await confirmSheetLink(
        env,
        identity.accountId,
        identity.provider,
        identity.sheet,
      ))
    )
      return again();
    return new Response(null, {
      status: 303,
      headers: {
        Location: HANDOFF_PATH,
        "Cache-Control": "no-store",
        "Set-Cookie": await handoffApproval(
          env,
          held,
          linkedReturn(next),
          false,
        ),
      },
    });
  }
  const issued = await issueSession(
    env,
    url.origin,
    identity.accountId,
    undefined,
    method,
  ).catch(() => null);
  if (!issued) return again();
  const headers = new Headers({
    Location: HANDOFF_PATH,
    "Cache-Control": "no-store",
  });
  // The app has its own cookie store. Clearing the browser sheet can't clean it.
  for (const value of [...issued.setCookie, ...startedClears(request.url)])
    headers.append("Set-Cookie", value);
  headers.append(
    "Set-Cookie",
    await handoffApproval(env, issued.session, next, false),
  );
  return new Response(null, { status: 303, headers });
}
