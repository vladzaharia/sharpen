import { base64url, hex } from "../bytes";
import type { Env } from "../env";
import { cookieDomain } from "../hosts";
import { deviceAppAt } from "../mobile/model";
import { isSnowflake } from "../protocol";
import { reviewRequest } from "../review/access";
import { REVIEW_USER, reviewActor } from "../review/club";
import { cookieCopies, inexactNames, onlyCookie } from "./cookies";
import { accounts } from "./index";
import { type Audience, lifetimeOf, type SignInMethodUsed } from "./lifetimes";

/** The session every call site reads. `src/auth.ts` re-exports this shape. */
export interface SignedIn {
  /** Discord ID; REVIEW_USER for a demo account. */
  id: string;
  name: string;
  /** Discord avatar hash. */
  avatar?: string;
  /** base64url(HMAC-SHA256(SESSION_SECRET, "csrf\0" + token)). */
  csrf: string;
  /** ms since epoch, the audience-clamped end. */
  expires: number;
  audience?: Audience;
  /** hex SHA-256 of the session token. */
  key: string;
  /** Better Auth user.id. */
  accountId: string;
  /** How the session started; null for a session from before the method was recorded. */
  method: SignInMethodUsed | null;
}
export type LoginSession = Omit<SignedIn, "key" | "accountId">;

export const SESSION_TOKEN_COOKIE = "__Secure-sharpen.session_token";
const SESSION_DATA_COOKIE = "__Secure-sharpen.session_data";
/** The cookies the hand-rolled sessions used; never read, cleared whenever a session starts or ends. */
const LEGACY_COOKIES = ["sharpen_session", "__Secure-sharpen_session"];
const AVATAR =
  /^https:\/\/cdn\.discordapp\.com\/avatars\/\d{17,20}\/((?:a_)?[a-f\d]{32})\.(?:png|gif)$/;
const encoder = new TextEncoder();

/** The avatar hash in a Discord CDN image address, if it is one. */
export const avatarHashOf = (image: string | null | undefined) =>
  image?.match(AVATAR)?.[1];

export async function sessionKey(token: string): Promise<string> {
  return hex(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", encoder.encode(token)),
    ),
  );
}

export async function csrfFor(token: string, env: Env): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(env.SESSION_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return base64url(
    new Uint8Array(
      await crypto.subtle.sign("HMAC", key, encoder.encode(`csrf\0${token}`)),
    ),
  );
}

interface StoredSession {
  token: string;
  createdAt: Date | string;
  expiresAt: Date | string;
  audience?: string | null;
  method?: string | null;
}
interface StoredUser {
  id: string;
  name: string;
  image?: string | null;
  discordId?: string | null;
  kind?: string | null;
  disabledAt?: Date | string | null;
}

/** The end of a session: a person's row end, or the audience's fixed lifetime from sign-in, whichever is sooner. */
function endOf(session: StoredSession, audience: Audience | null) {
  const row = new Date(session.expiresAt).getTime();
  if (!audience) return row;
  return Math.min(
    row,
    new Date(session.createdAt).getTime() + lifetimeOf(audience) * 1000,
  );
}

async function shape(
  session: StoredSession,
  user: StoredUser,
  env: Env,
): Promise<SignedIn | null> {
  const audience = session.audience ?? null;
  if (
    audience !== null &&
    audience !== "activity" &&
    audience !== "review" &&
    audience !== "link"
  )
    return null;
  if (user.disabledAt) return null;
  const demo = user.kind === "demo";
  if (demo !== (audience === "review")) return null;
  if (!demo && (user.kind !== "person" || !isSnowflake(user.discordId)))
    return null;
  const expires = endOf(session, audience);
  if (!Number.isFinite(expires) || Date.now() >= expires) return null;
  const avatar = demo ? undefined : avatarHashOf(user.image);
  return {
    id: demo ? REVIEW_USER : (user.discordId as string),
    name: demo ? reviewActor.name : user.name,
    ...(avatar ? { avatar } : {}),
    csrf: await csrfFor(session.token, env),
    expires,
    ...(audience ? { audience } : {}),
    key: await sessionKey(session.token),
    accountId: user.id,
    method: methodOf(session.method),
  };
}

const methodOf = (value: string | null | undefined): SignInMethodUsed | null =>
  value === "discord" ||
  value === "apple" ||
  value === "google" ||
  value === "email" ||
  value === "password"
    ? value
    : null;

const clearing = (name: string, domain?: string) =>
  `${name}=; ${domain ? `Domain=${domain}; ` : ""}Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`;
const sharedDomain = (url: string) => cookieDomain(new URL(url).hostname);

/** Set-Cookie values that clear each named cookie at Path=/ on the shared Domain, where the host has one, and on the host alone. */
function clearCookies(url: string, names: string[]): string[] {
  const domain = sharedDomain(url);
  return names.flatMap((name) =>
    domain ? [clearing(name, domain), clearing(name)] : [clearing(name)],
  );
}

/** What a session that starts drops: the cookies the old sessions used, and a host-only copy that would sit beside the shared one. */
export function startedClears(url: string): string[] {
  return [
    ...clearCookies(url, LEGACY_COOKIES),
    ...(sharedDomain(url)
      ? [SESSION_TOKEN_COOKIE, SESSION_DATA_COOKIE].map((name) =>
          clearing(name),
        )
      : []),
  ];
}

/** The only paths a link-only session is ever read on: the link's own start, the library's link callback and where it ends. */
const LINK_PATHS =
  /^\/auth\/(?:link\/(?:apple|google)|linked|callback\/(?:apple|google))$/;

const bearerOf = (request: Request) =>
  request.headers.get("Authorization")?.match(/^Bearer (\S+)$/)?.[1];

/** How many times the request names the session cookie. An inexact spelling counts as a second name. */
const namedCount = (request: Request) => {
  const { values, exact } = cookieCopies(
    request.headers.get("Cookie"),
    SESSION_TOKEN_COOKIE,
  );
  return exact ? values.length : Math.max(values.length, 2);
};

/** The one channel a request may present a session through: its bearer, or else its session cookie named exactly once. The library is given nothing else. */
export function channelHeaders(request: Request): Headers | null {
  const bearer = bearerOf(request);
  if (bearer) return new Headers({ Authorization: `Bearer ${bearer}` });
  // A doubled name is no session, whichever copy comes first.
  const value = onlyCookie(request.headers.get("Cookie"), SESSION_TOKEN_COOKIE);
  return value === undefined
    ? null
    : new Headers({ Cookie: `${SESSION_TOKEN_COOKIE}=${value}` });
}

/** Whether a browser request names the session cookie more than once. */
export const isDoubled = (request: Request) =>
  !bearerOf(request) && namedCount(request) > 1;

/** The same request holding only the given session, for a session the browser does not keep in its shared cookies. */
export function requestWith(request: Request, signed: string): Request {
  const headers = new Headers(request.headers);
  headers.delete("Authorization");
  headers.set("Cookie", `${SESSION_TOKEN_COOKIE}=${signed}`);
  return new Request(request.url, { method: request.method, headers });
}

/** Takes the session and cache cookies out of a response, so whatever the browser holds stays, and returns the session it would have set. */
export function takeSessionCookies(headers: Headers): string | undefined {
  const all = headers.getSetCookie();
  const named = (value: string, name: string) => value.startsWith(`${name}=`);
  headers.delete("Set-Cookie");
  for (const value of all)
    if (
      !named(value, SESSION_TOKEN_COOKIE) &&
      !named(value, SESSION_DATA_COOKIE)
    )
      headers.append("Set-Cookie", value);
  return all
    .filter((value) => named(value, SESSION_TOKEN_COOKIE))
    .map((value) =>
      value
        .slice(SESSION_TOKEN_COOKIE.length + 1)
        .split(";")[0]
        ?.trim(),
    )
    .find(Boolean);
}

/** Clears the session and cache cookies on both scopes, so the next sign-in starts clean. */
const doubledClears = (url: string) =>
  clearCookies(url, [SESSION_TOKEN_COOKIE, SESSION_DATA_COOKIE]);

const renewals = new WeakMap<Request, string[]>();
const originals = new WeakMap<Request, Request>();

/** Renewals recorded for `copy` are sent with the response to `original`. */
export function carryRenewals(copy: Request, original: Request): void {
  originals.set(copy, original);
}
const record = (request: Request, set: string[]) =>
  renewals.set(originals.get(request) ?? request, set);

/** The sessions each copy of a doubled cookie names, one read per copy. */
export async function doubledSessions(
  request: Request,
  env: Env,
): Promise<SignedIn[]> {
  const found: SignedIn[] = [];
  for (const headers of presented(request)) {
    const copy = new Headers(request.headers);
    copy.set("Cookie", headers.get("Cookie") ?? "");
    const session = await readSession(
      new Request(request.url, { method: request.method, headers: copy }),
      env,
      true,
    );
    if (session) found.push(session);
  }
  return found;
}

// An activity can outlive the foreground request. Bind it to the exact
// database row, without forwarding the sign-in cookie to the Workshop.
const activityRows = new WeakMap<Request, string>();
export const activitySession = (request: Request) => activityRows.get(request);

export async function activityMember(
  env: Env,
  member: string,
  session: string,
) {
  const row = await env.ACCOUNTS.prepare(
    'SELECT 1 AS live FROM "session" s JOIN "user" u ON u.id = s."userId" ' +
      'WHERE s.id = ? AND u."discordId" = ? AND s."expiresAt" > ? AND s.audience IS NULL ' +
      "AND u.\"disabledAt\" IS NULL AND u.kind = 'person' LIMIT 1",
  )
    .bind(session, member, new Date().toISOString())
    .first<{ live: number }>();
  return row?.live === 1;
}

// A person's own page, told apart from a background job or an Activity.
const pages = new WeakSet<Request>();
/** Whether this request read a session its browser holds. */
export const heldSession = (request: Request) => pages.has(request);

/** Reads a session. A write (any method but GET or HEAD) always reads the database; a GET does when the caller asks for `fresh`. */
export async function readSession(
  request: Request,
  env: Env,
  fresh: boolean,
): Promise<SignedIn | null> {
  if (isDoubled(request)) {
    record(request, doubledClears(request.url));
    return null;
  }
  const headers = channelHeaders(request);
  if (!headers) return null;
  const bearer = headers.has("Authorization");
  const database = fresh || !["GET", "HEAD"].includes(request.method);
  const url = new URL(request.url);
  // Background jobs use a copy of the app's cookie. Only a foreground request
  // can save a renewal. A background POST must still check the database.
  const background =
    request.method === "POST" && deviceAppAt(url.pathname) !== null;
  const mayRenew = !bearer && !background;
  const auth = accounts(env, url.origin);
  // With `deferSessionRefresh`, a GET read never writes; only a POST renews.
  const get = (method: "GET" | "POST", query: Record<string, boolean>) =>
    auth.api
      .getSession({ method, headers, query, returnHeaders: true })
      // A refresh that raced a deletion answers 401: the session is gone.
      .catch(() => null);
  let result = await get("GET", {
    ...(database ? { disableCookieCache: true } : {}),
    ...(!mayRenew ? { disableRefresh: true } : {}),
  });
  const due = result?.response as { needsRefresh?: boolean } | null;
  // Only a person's browser session renews; a demo or Activity session never moves.
  if (mayRenew && due?.needsRefresh && !result?.response?.session.audience)
    result = await get("POST", { disableCookieCache: true });
  if (!result) return null;
  const set = mayRenew ? result.headers.getSetCookie() : [];
  const found = result.response;
  if (!found) {
    // What the library sends for a session that is gone clears the stale cookie.
    if (set.length) record(request, set);
    return null;
  }
  const audience = found.session.audience ?? null;
  if (bearer ? audience !== "activity" : audience === "activity") return null;
  // A link-only session is read nowhere else, so it can do nothing but finish its link.
  if (audience === "link" && (bearer || !LINK_PATHS.test(url.pathname)))
    return null;
  if (audience === "review" && !reviewRequest(request)) return null;
  const shaped = await shape(found.session, found.user, env);
  if (
    shaped &&
    !shaped.audience &&
    background &&
    request.headers.has("X-Sharpen-Activity")
  )
    activityRows.set(request, found.session.id);
  if (shaped && mayRenew && audience !== "link")
    pages.add(originals.get(request) ?? request);
  // A read that is refused renews nothing.
  if (shaped && set.length) record(request, set);
  return shaped;
}

/** Appends the Set-Cookie values the last read of this request produced. */
export function renewedCookies(request: Request, headers: Headers): void {
  // A cookie the response sets itself, for the same name and scope, wins over a renewal or a clear.
  const scope = (value: string) =>
    `${value.split("=")[0]};${/;\s*Domain=([^;]+)/i.exec(value)?.[1]?.toLowerCase() ?? ""}`;
  const own = new Set(headers.getSetCookie().map(scope));
  for (const value of renewals.get(request) ?? [])
    if (!own.has(scope(value))) headers.append("Set-Cookie", value);
  renewals.delete(request);
  for (const value of clearCookies(
    request.url,
    inexactNames(request.headers.get("Cookie")),
  ))
    headers.append("Set-Cookie", value);
}

export async function issueSession(
  env: Env,
  origin: string,
  accountId: string,
  audience?: Audience,
  method?: SignInMethodUsed,
): Promise<{
  token: string;
  signed: string;
  setCookie: string[];
  session: SignedIn;
}> {
  const auth = accounts(env, origin);
  const { headers, response } = await auth.api.issueSession({
    body: {
      accountId,
      ...(audience ? { audience } : {}),
      ...(method ? { method } : {}),
    },
    returnHeaders: true,
  });
  const setCookie = headers.getSetCookie();
  const signed = setCookie
    .find((c) => c.startsWith(`${SESSION_TOKEN_COOKIE}=`))
    ?.split(";")[0]
    ?.slice(SESSION_TOKEN_COOKIE.length + 1);
  const found = await (await auth.$context).internalAdapter.findSession(
    response.token,
  );
  const session = found && (await shape(found.session, found.user, env));
  if (!signed || !session) throw new Error("Session not issued");
  return { token: response.token, signed, setCookie, session };
}

/** Every way the request names a session: its bearer, or each session cookie it carries, so a planted copy cannot keep the real session alive. */
function presented(request: Request): Headers[] {
  const bearer = bearerOf(request);
  if (bearer) return [new Headers({ Authorization: `Bearer ${bearer}` })];
  const { values } = cookieCopies(
    request.headers.get("Cookie"),
    SESSION_TOKEN_COOKIE,
  );
  return [...new Set(values)].map(
    (value) => new Headers({ Cookie: `${SESSION_TOKEN_COOKIE}=${value}` }),
  );
}

/** Deletes every session the request presents whose signature verifies, and returns the Set-Cookie values that clear the session and cache cookies. */
export async function endSession(
  request: Request,
  env: Env,
): Promise<string[]> {
  const auth = accounts(env, new URL(request.url).origin);
  const sessions = presented(request);
  let cleared: string[] = [];
  // The library verifies each signature and deletes only a session that verifies.
  for (const headers of sessions.length ? sessions : [new Headers()]) {
    const result = await auth.api.signOut({ headers, returnHeaders: true });
    cleared = result.headers.getSetCookie();
  }
  return [
    ...cleared,
    ...(isDoubled(request) ? doubledClears(request.url) : []),
    ...clearCookies(request.url, LEGACY_COOKIES),
  ];
}
