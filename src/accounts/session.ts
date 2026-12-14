import { base64url, hex } from "../bytes";
import type { Env } from "../env";
import { isSnowflake } from "../protocol";
import { reviewRequest } from "../review/access";
import { REVIEW_USER, reviewActor } from "../review/club";
import { accounts } from "./index";
import { type Audience, lifetimeOf } from "./lifetimes";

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
}
export type LoginSession = Omit<SignedIn, "key" | "accountId">;

const SESSION_TOKEN_COOKIE = "__Secure-sharpen.session_token";
const AVATAR = /^https:\/\/cdn\.discordapp\.com\/avatars\/\d{17,20}\/((?:a_)?[a-f\d]{32})\.(?:png|gif)$/;
const encoder = new TextEncoder();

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
  if (audience !== null && audience !== "activity" && audience !== "review")
    return null;
  if (user.disabledAt) return null;
  const demo = user.kind === "demo";
  if (demo !== (audience === "review")) return null;
  if (!demo && (user.kind !== "person" || !isSnowflake(user.discordId)))
    return null;
  const expires = endOf(session, audience);
  if (!Number.isFinite(expires) || Date.now() >= expires) return null;
  const avatar = demo ? undefined : user.image?.match(AVATAR)?.[1];
  return {
    id: demo ? REVIEW_USER : (user.discordId as string),
    name: demo ? reviewActor.name : user.name,
    ...(avatar ? { avatar } : {}),
    csrf: await csrfFor(session.token, env),
    expires,
    ...(audience ? { audience } : {}),
    key: await sessionKey(session.token),
    accountId: user.id,
  };
}

const bearerOf = (request: Request) =>
  request.headers.get("Authorization")?.match(/^Bearer (\S+)$/)?.[1];

/** The one channel a request may present a session through: its bearer, or else its session cookie named exactly once. */
function channelHeaders(request: Request): Headers | null {
  const bearer = bearerOf(request);
  if (bearer) return new Headers({ Authorization: `Bearer ${bearer}` });
  const cookie = request.headers.get("Cookie");
  if (!cookie) return null;
  // A copy planted with a narrower Path must not win, so a doubled name is no session.
  const named = cookie
    .split(";")
    .filter((c) => c.trim().startsWith(`${SESSION_TOKEN_COOKIE}=`)).length;
  return named === 1 ? new Headers({ Cookie: cookie }) : null;
}

const renewals = new WeakMap<Request, string[]>();

/** Reads a session. A write (any method but GET or HEAD) always reads the database; a GET does when the caller asks for `fresh`. */
export async function readSession(
  request: Request,
  env: Env,
  fresh: boolean,
): Promise<SignedIn | null> {
  const headers = channelHeaders(request);
  if (!headers) return null;
  const bearer = headers.has("Authorization");
  const database = fresh || !["GET", "HEAD"].includes(request.method);
  const auth = accounts(env, new URL(request.url).origin);
  // With `deferSessionRefresh`, a GET read never writes; only a POST renews.
  const get = (method: "GET" | "POST", query: Record<string, boolean>) =>
    auth.api
      .getSession({ method, headers, query, returnHeaders: true })
      // A refresh that raced a deletion answers 401: the session is gone.
      .catch(() => null);
  let result = await get("GET", {
    ...(database ? { disableCookieCache: true } : {}),
    // An Activity session never renews.
    ...(bearer ? { disableRefresh: true } : {}),
  });
  const due = result?.response as { needsRefresh?: boolean } | null;
  // Only a person's browser session renews; a demo or Activity session never moves.
  if (!bearer && due?.needsRefresh && !result?.response?.session.audience)
    result = await get("POST", { disableCookieCache: true });
  if (!result) return null;
  // Only a browser's cookie is renewed; a bearer never turns into a cookie.
  if (!bearer) {
    const set = result.headers.getSetCookie();
    if (set.length) renewals.set(request, set);
  }
  const found = result.response;
  if (!found) return null;
  const audience = found.session.audience ?? null;
  if (bearer ? audience !== "activity" : audience === "activity") return null;
  if (audience === "review" && !reviewRequest(request)) return null;
  return shape(found.session, found.user, env);
}

/** Appends the Set-Cookie values the last read of this request produced. */
export function renewedCookies(request: Request, headers: Headers): void {
  for (const value of renewals.get(request) ?? [])
    headers.append("Set-Cookie", value);
  renewals.delete(request);
}

export async function issueSession(
  env: Env,
  origin: string,
  accountId: string,
  audience?: Audience,
): Promise<{
  token: string;
  signed: string;
  setCookie: string[];
  session: SignedIn;
}> {
  const auth = accounts(env, origin);
  const { headers, response } = await auth.api.issueSession({
    body: { accountId, ...(audience ? { audience } : {}) },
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
  const named = (request.headers.get("Cookie") ?? "")
    .split(";")
    .map((c) => c.trim())
    .filter((c) => c.startsWith(`${SESSION_TOKEN_COOKIE}=`));
  return [...new Set(named)].map((cookie) => new Headers({ Cookie: cookie }));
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
  return cleared;
}
