import { base64url, hex } from "./bytes";
import { ACCESS_ERRORS } from "./copy";
import { type StaffGrants, staffGrants } from "./core/access";
import { platformOperators } from "./core/platform-operators";
import { readTheme } from "./core/theme";
import { DiscordError, discordRequest } from "./discord";
import type { Env } from "./env";
import {
  callbackUrl,
  cookieDomain,
  hostMode,
  hostRole,
  loginReturnUrl,
  publicUrl,
} from "./hosts";
import { ADMINISTRATOR } from "./install-permissions";
import { nativeCallback } from "./native-apps";
import {
  type NativeIdentity,
  type NativeRequest,
  nativeKey,
  nativeProof,
  nativeStart,
  pkce,
} from "./native-auth";
import {
  avatarHash,
  canInteract,
  isSnowflake,
  type MemberStatus,
} from "./protocol";
import { bodyText, isJsonRequest } from "./request-body";
import {
  isReviewGuild,
  REVIEW_PREFIX,
  reviewDestination,
  reviewDigest,
  reviewKey,
  reviewRequest,
  reviewServer,
  SESSION_SECONDS,
} from "./review/access";
import { REVIEW_USER, reviewActor } from "./review/club";
import { SERVER_SIGNATURE } from "./server-link";
import type { Actor } from "./settings";
import {
  accessError,
  DEFAULT_RETURN,
  dashboardPage,
  withGuild,
} from "./web-routes";

export { base64url, hex } from "./bytes";

const encoder = new TextEncoder();
function unbase64(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(
    atob(value.replaceAll("-", "+").replaceAll("_", "/")),
    (c) => c.charCodeAt(0),
  );
}
export function randomToken(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}
async function hmac(secret: string) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}
export async function signCookie(
  payload: object,
  secret: string,
): Promise<string> {
  const body = base64url(encoder.encode(JSON.stringify(payload)));
  return `${body}.${base64url(new Uint8Array(await crypto.subtle.sign("HMAC", await hmac(secret), encoder.encode(body))))}`;
}
export async function readCookie<T extends { expires: number }>(
  value: string | undefined,
  secret: string,
): Promise<T | null> {
  if (!value || value.length > 4096 || !secret) return null;
  try {
    const [body, signature, extra] = value.split(".");
    if (!body || !signature || extra !== undefined) return null;
    const bytes = unbase64(signature);
    // The revocation key hashes the issued token, so accept only its exact wire encoding.
    if (
      bytes.length !== 32 ||
      base64url(bytes) !== signature ||
      !(await crypto.subtle.verify(
        "HMAC",
        await hmac(secret),
        bytes,
        encoder.encode(body),
      ))
    )
      return null;
    const payload = JSON.parse(new TextDecoder().decode(unbase64(body))) as T;
    return typeof payload.expires === "number" && payload.expires > Date.now()
      ? payload
      : null;
  } catch {
    return null;
  }
}
export function cookie(request: Request, name: string): string | undefined {
  return request.headers
    .get("Cookie")
    ?.split(";")
    .map((v) => v.trim())
    .find((v) => v.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}
/** The session token, or undefined when the name arrives more than once: a planted copy with a narrower Path must not win, so such a request is signed out. */
export function sessionToken(request: Request): string | undefined {
  return uniqueCookie(request, SESSION_COOKIE);
}
function uniqueCookie(request: Request, name: string): string | undefined {
  const found = (request.headers.get("Cookie") ?? "")
    .split(";")
    .map((v) => v.trim())
    .filter((v) => v.startsWith(`${name}=`));
  return found.length === 1 ? found[0]?.slice(name.length + 1) : undefined;
}
// Expire narrower copies along the request path. Duplicates remain signed out even
// if an unusually deep path exhausts the cleanup response's header budget.
const COOKIE_CLEANUP_BYTES = 16 * 1024;
export function clearPlantedSession(headers: Headers, request: Request) {
  const url = new URL(request.url);
  if (
    (request.headers.get("Cookie") ?? "")
      .split(";")
      .filter((v) => v.trim().startsWith(`${SESSION_COOKIE}=`)).length < 2
  )
    return;
  if (headers.getSetCookie().some((c) => c.startsWith(`${SESSION_COOKIE}=`)))
    return;
  const domain = cookieDomain(url.hostname);
  const scopes = domain ? [`Domain=${domain}; `, ""] : [""];
  let budget = COOKIE_CLEANUP_BYTES;
  const pending: string[] = [];
  function clear(path: string) {
    const values = scopes.map(
      (scope) =>
        `${SESSION_COOKIE}=; ${scope}Path=${path}; Max-Age=0; Secure; HttpOnly; SameSite=Lax`,
    );
    const bytes = values.reduce(
      (sum, value) => sum + "Set-Cookie: \r\n".length + value.length,
      0,
    );
    if (bytes > budget) return false;
    budget -= bytes;
    pending.push(...values);
    return true;
  }
  clear("/");
  const path = url.pathname;
  // A semicolon or control cannot be part of a cookie Path attribute.
  const invalid = path.search(/[^\x20-\x3a\x3c-\x7e]/);
  for (
    let end = 1;
    end <= path.length && (invalid < 0 || end < invalid);
    end++
  ) {
    if (end < path.length && path[end] !== "/") continue;
    const prefix = path.slice(0, end);
    if (!prefix.endsWith("/") && !clear(prefix)) return;
    if (end < path.length || !prefix.endsWith("/")) {
      if (!clear(`${prefix}/`)) return;
    }
  }
  // Partial cleanup could leave only a narrower planted cookie on the next request.
  for (const value of pending) headers.append("Set-Cookie", value);
}
/** One session for every host: the cookie carries the shared Domain where the host has one. */
export const SESSION_COOKIE = "__Secure-sharpen_session";
/** The old host-only cookie. Never read; cleared whenever a session starts or ends. */
const LEGACY_SESSION_COOKIE = "sharpen_session";
const LOGIN_COOKIE = "__Host-sharpen_login";
const HANDOFF_COOKIE = "__Host-sharpen_handoff";
export const HANDOFF_PATH = "/auth/continue";
export const HANDOFF_CLEAR = `${HANDOFF_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`;
export function browserNavigation(request: Request) {
  const destination = request.headers.get("Sec-Fetch-Dest");
  return (
    request.method === "GET" &&
    !request.headers.get("Sec-Purpose")?.includes("prefetch") &&
    (destination === "document" ||
      (!destination && request.headers.get("Accept")?.includes("text/html")))
  );
}
// An approval is valid only alongside the browser session issued with it.
const handoffSecret = (env: Env, token: string) =>
  `${env.SESSION_SECRET}\0handoff\0${token}`;
export async function handoffDestination(request: Request, env: Env) {
  const token = sessionToken(request);
  if (
    !token ||
    token.length > 4096 ||
    !env.SESSION_SECRET ||
    env.SESSION_SECRET.length < 32 ||
    request.headers.has("Authorization")
  )
    return null;
  const approval = await readCookie<{ next: string; expires: number }>(
    uniqueCookie(request, HANDOFF_COOKIE),
    handoffSecret(env, token),
  );
  const next = checkedReturn(approval?.next);
  return next && approval ? { next, expires: approval.expires } : null;
}
const LEGACY_CLEAR = `${LEGACY_SESSION_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`;
const LOGIN_CLEAR = `${LOGIN_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`;
function sessionCookieHeader(url: URL, value: string, maxAge: number): string {
  const domain = cookieDomain(url.hostname);
  return `${SESSION_COOKIE}=${value};${domain ? ` Domain=${domain};` : ""} Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Lax`;
}
/** Starts the session on every host, and drops the legacy cookie so nobody carries two. */
function startSession(headers: Headers, url: URL, signed: string) {
  headers.append(
    "Set-Cookie",
    sessionCookieHeader(url, signed, SESSION_SECONDS),
  );
  headers.append("Set-Cookie", LEGACY_CLEAR);
}
/** Ends the session on every host, and drops the legacy cookie. */
export function endSession(headers: Headers, url: URL) {
  headers.append("Set-Cookie", sessionCookieHeader(url, "", 0));
  headers.append("Set-Cookie", LEGACY_CLEAR);
}
export interface LoginSession {
  id: string;
  name: string;
  avatar?: string;
  csrf: string;
  expires: number;
  audience?: "activity" | "review";
}
export type SignedIn = LoginSession & { key: string };
export type ServerList = (Partial<StaffGrants> & {
  id: string;
  name: string;
  icon: string | null;
  // Reaches Teams only: no dashboard access.
  member?: true;
})[];
const SERVER_LIST_MS = 30_000;
const LISTING_WINDOW_MS = 60_000;
const LISTINGS_PER_WINDOW = 10;
// Signed sessions are stateless, so sign-out records the token's hash until it
// expires. The same store keeps each session's server list for a few seconds:
// authorization never reads that list, every server-scoped request rechecks
// Discord, and a fresh denial or a sign-out drops the session's lists.
export class SignIns {
  constructor(private readonly sql: SqlStorage) {
    sql.exec(
      `CREATE TABLE IF NOT EXISTS sign_ins (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS sign_ins_expiry ON sign_ins (expires_at)`,
    );
  }
  private row(key: string) {
    return this.sql
      .exec<{ value: string; expires_at: number }>(
        "SELECT value, expires_at FROM sign_ins WHERE key=? AND expires_at > ?",
        key,
        Date.now(),
      )
      .toArray()[0];
  }
  private put(key: string, value: string, expiresAt: number) {
    this.sql.exec("DELETE FROM sign_ins WHERE expires_at <= ?", Date.now());
    this.sql.exec(
      "INSERT OR REPLACE INTO sign_ins VALUES (?, ?, ?)",
      key,
      value,
      expiresAt,
    );
  }
  revoked(session: string) {
    return Boolean(this.row(`revoked:${session}`));
  }
  saveNative(key: string, sealed: string) {
    this.put(`native:${key}`, sealed, Date.now() + 90_000);
  }
  takeNative(key: string) {
    // A single SQLite statement claims this approval exactly once, even if
    // the OS delivers a verified link twice or the directory is restarted.
    const row = this.sql
      .exec<{ value: string; expires_at: number }>(
        "DELETE FROM sign_ins WHERE key=? RETURNING value, expires_at",
        `native:${key}`,
      )
      .toArray()[0];
    return row && row.expires_at > Date.now() ? row.value : null;
  }
  claimHandoff(session: string, expires: number) {
    const key = `handoff:${session}`;
    if (expires <= Date.now() || this.revoked(session) || this.row(key))
      return false;
    this.put(key, "", expires);
    return true;
  }
  revoke(session: string, expires: number) {
    this.forget(session);
    this.put(`revoked:${session}`, "", expires);
  }
  // Returns a fresh cached list, or claims one uncached lookup from the window.
  servers(session: string, scope: string) {
    const cached = this.row(`servers:${session}:${scope}`);
    if (cached) return { servers: JSON.parse(cached.value) as ServerList };
    const window = this.row(`rate:${session}`);
    const count = Number(window?.value ?? 0);
    if (count >= LISTINGS_PER_WINDOW) return { limited: true };
    this.put(
      `rate:${session}`,
      String(count + 1),
      window?.expires_at ?? Date.now() + LISTING_WINDOW_MS,
    );
    return {};
  }
  remember(session: string, scope: string, servers: ServerList) {
    this.put(
      `servers:${session}:${scope}`,
      JSON.stringify(servers),
      Date.now() + SERVER_LIST_MS,
    );
  }
  forget(session: string) {
    this.sql.exec(
      "DELETE FROM sign_ins WHERE key >= ? AND key < ?",
      `servers:${session}:`,
      `servers:${session};`,
    );
  }
}
// Every record is keyed by one session, so the directory is sharded by the
// session key's first byte: no single object sees every request.
export const sessionDirectory = (key: string) =>
  `session-directory:${key.slice(0, 2)}`;
export const signIns = (env: Env, key: string) =>
  env.WORKSHOPS.getByName(sessionDirectory(key));
// Sessions this isolate saw as not revoked, briefly: a sign-out elsewhere
// takes effect here within NOT_REVOKED_MS, and at once in this isolate.
const NOT_REVOKED_MS = 10_000;
const notRevoked = new Map<string, number>();
const writes = (request: Request) =>
  request.method !== "GET" && request.method !== "HEAD";
async function revoked(env: Env, key: string, fresh = false) {
  if (!fresh && (notRevoked.get(key) ?? 0) > Date.now()) return false;
  if (await signIns(env, key).sessionRevoked(key)) return true;
  if (notRevoked.size >= 10_000) notRevoked.clear();
  notRevoked.set(key, Date.now() + NOT_REVOKED_MS);
  return false;
}
export async function revokeSession(
  session: Pick<SignedIn, "key" | "expires">,
  env: Env,
) {
  notRevoked.delete(session.key);
  await signIns(env, session.key).revokeSession(session.key, session.expires);
}
export async function loginSession(
  request: Request,
  env: Env,
  fresh = writes(request),
): Promise<SignedIn | null> {
  const bearer = request.headers
    .get("Authorization")
    ?.match(/^Bearer (\S+)$/)?.[1];
  const token = bearer || sessionToken(request);
  if (!token) return null;
  const review = token.startsWith(REVIEW_PREFIX);
  const secret = review ? reviewKey(env) : env.SESSION_SECRET;
  if (!secret || (review && !reviewRequest(request))) return null;
  const session = await readCookie<LoginSession>(
    review ? token.slice(REVIEW_PREFIX.length) : token,
    secret,
  );
  const audience = review ? "review" : bearer ? "activity" : undefined;
  if (
    !session ||
    session.audience !== audience ||
    !isSnowflake(session.id) ||
    (session.id === REVIEW_USER) !== review
  )
    return null;
  const key = hex(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", encoder.encode(token)),
    ),
  );
  return (await revoked(env, key, fresh)) ? null : { ...session, key };
}
export function validOrigin(request: Request, env: Env): boolean {
  const origin = request.headers.get("Origin");
  // Sibling hosts are same-site, so the browser's own verdict must also say same-origin.
  const site = request.headers.get("Sec-Fetch-Site");
  if (site && site !== "same-origin") return false;
  // Exact tuple origins: no suffix matching, arbitrary Discord apps, or opaque origins.
  return (
    origin === new URL(request.url).origin ||
    origin === `https://${env.DISCORD_APPLICATION_ID}.discordsays.com`
  );
}
export async function activityLogin(
  payload: unknown,
  env: Env,
): Promise<Response> {
  const input = payload as { code?: unknown; verifier?: unknown } | null;
  if (
    !input ||
    typeof input.code !== "string" ||
    input.code.length > 2048 ||
    !input.code ||
    typeof input.verifier !== "string" ||
    !/^[A-Za-z0-9_-]{43,128}$/.test(input.verifier)
  )
    return Response.json(
      { error: "Invalid Discord authorization." },
      { status: 400 },
    );
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32)
    return Response.json(
      { error: "Discord sign-in setup required." },
      { status: 503 },
    );
  try {
    const response = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: env.DISCORD_APPLICATION_ID,
        grant_type: "authorization_code",
        code: input.code,
        code_verifier: input.verifier,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("Token exchange failed");
    }
    const token = (await response.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!token.access_token) throw new Error("Missing access token");
    const identity = await fetch("https://discord.com/api/v10/users/@me", {
      headers: { Authorization: `Bearer ${token.access_token}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!identity.ok) {
      await identity.body?.cancel();
      throw new Error("Identity lookup failed");
    }
    const user = (await identity.json()) as { id: string; username: string };
    if (!isSnowflake(user.id)) throw new Error("Invalid identity");
    const csrf = randomToken();
    const expires =
      Date.now() +
      Math.min(3600, Math.max(60, token.expires_in || 3600)) * 1000;
    const session = await signCookie(
      { id: user.id, name: user.username, csrf, expires, audience: "activity" },
      env.SESSION_SECRET,
    );
    return Response.json({
      session,
      csrf,
      expires,
      access_token: token.access_token,
    });
  } catch {
    return Response.json(
      { error: "Discord sign-in failed. Reopen the Activity." },
      { status: 502 },
    );
  }
}
type GuildDetails = Awaited<ReturnType<typeof fetchGuildDetails>>;
const GUILD_DETAILS_MS = 60_000;
// Reads share role definitions and guild details briefly. Writes refresh both before checking authority.
export async function guildDetails(guildId: string, env: Env, fresh = false) {
  const key = new Request(`https://guild-details.sharpen.internal/${guildId}`);
  const cache = await caches.open("guild-details").catch(() => null);
  const hit = !fresh && (await cache?.match(key).catch(() => undefined));
  if (hit) {
    const stored = await hit
      .json<{ at: number; details: GuildDetails }>()
      .catch(() => null);
    if (stored && Date.now() - stored.at < GUILD_DETAILS_MS)
      return stored.details;
  }
  const details = await fetchGuildDetails(guildId, env);
  if (details[0] && details[1])
    await cache
      ?.put(
        key,
        Response.json(
          { at: Date.now(), details },
          { headers: { "Cache-Control": "max-age=60" } },
        ),
      )
      .catch(() => undefined);
  return details;
}
// Setup refreshes several views together. Retry only Discord reads, never the
// operation being authorized, and leave long rate limits to the caller.
async function membershipGet<T>(path: string, env: Env) {
  const read = () =>
    discordRequest<T>("GET", path, undefined, env.DISCORD_BOT_TOKEN);
  try {
    return await read();
  } catch (error) {
    if (
      !(error instanceof DiscordError) ||
      error.status !== 429 ||
      error.retryAfterMs > 2000
    )
      throw error;
    await scheduler.wait(error.retryAfterMs);
    return read();
  }
}

// Membership is checked first so guilds the user is not in cost one request.
function fetchGuildDetails(guildId: string, env: Env) {
  return Promise.all([
    membershipGet<{ id: string; permissions: string; managed?: boolean }[]>(
      `/guilds/${guildId}/roles`,
      env,
    ),
    membershipGet<{ owner_id: string; name?: string; icon?: string | null }>(
      `/guilds/${guildId}`,
      env,
    ),
  ]);
}
const MANAGE_GUILD = 1n << 5n;
// Operators already audited in this isolate. The directory insert is idempotent, so a
// cold isolate costs one call per server and a warm one costs none.
const operatorAudited = new Set<string>();
export async function auditOperatorAdmin(
  env: Env,
  operatorId: string,
  guildId: string,
) {
  const key = `${operatorId}:${guildId}`;
  if (operatorAudited.has(key)) return;
  const directory = env.WORKSHOPS.getByName("member-directory");
  await directory.recordOperatorAdmin(operatorId, guildId);
  operatorAudited.add(key);
}
export async function guildActor(
  session: Pick<LoginSession, "id" | "audience"> & { key?: string },
  guildId: string,
  env: Env,
  fresh = false,
): Promise<
  | (Actor & {
      server: { id: string; name: string; icon: string | null };
      /** Administrator comes from `PLATFORM_OPERATORS` alone, not from the member's own Discord permissions. */
      viaOperator?: true;
    })
  | null
> {
  if (session.audience === "review") {
    const server = reviewServer(env, session);
    return server?.id === guildId ? { ...reviewActor, server } : null;
  }
  if (session.id === REVIEW_USER || isReviewGuild(guildId)) return null;
  if (!isSnowflake(guildId)) return null;
  try {
    const member = await membershipGet<
      MemberStatus & {
        roles: string[];
        nick?: string;
        user: {
          username: string;
          global_name?: string;
          bot?: boolean;
          avatar?: string | null;
        };
      }
    >(`/guilds/${guildId}/members/${session.id}`, env);
    if (!member || !canInteract(member)) return null;
    const [roles, guild] = await guildDetails(guildId, env, fresh);
    if (!roles || !guild) return null;
    const permissions =
      guild.owner_id === session.id
        ? 8n
        : roles
            .filter(
              (role) => role.id === guildId || member.roles.includes(role.id),
            )
            .reduce((bits, role) => bits | BigInt(role.permissions), 0n);
    // A platform operator is an administrator on every server they belong to. Dashboard
    // sessions only: an Activity or review session never counts, as for /platform.
    const viaOperator =
      !session.audience &&
      !(permissions & (ADMINISTRATOR | MANAGE_GUILD)) &&
      platformOperators(env).has(session.id);
    return {
      ...(viaOperator ? { viaOperator: true as const } : {}),
      id: session.id,
      name: member.nick || member.user.global_name || member.user.username,
      avatar: avatarHash(member.user.avatar),
      server: {
        id: guildId,
        name: guild.name || "",
        icon: avatarHash(guild.icon)
          ? `/guild-icons/${guildId}/${guild.icon}.png`
          : null,
      },
      roles: member.roles,
      permissions: (viaOperator
        ? permissions | ADMINISTRATOR
        : permissions
      ).toString(),
    };
  } catch (error) {
    if (
      error instanceof DiscordError &&
      (error.status === 403 || error.status === 404)
    )
      return null;
    throw error;
  }
}
// Returns null when the session has used up its uncached lookups for the minute.
// With a session key the list is cached briefly and lookups are rate limited:
// null means the session is over its limit.
export async function managedServers(
  session: Pick<SignedIn, "id" | "key">,
  env: Env,
  includeMembers?: boolean,
  onMember?: (guildId: string, name: string) => void,
): Promise<ServerList | null>;
export async function managedServers(
  session: { id: string },
  env: Env,
  includeMembers?: boolean,
): Promise<ServerList>;
export async function managedServers(
  session: Pick<LoginSession, "id" | "audience"> & { key?: string },
  env: Env,
  includeMembers = false,
  onMember?: (guildId: string, name: string) => void,
): Promise<ServerList | null> {
  if (session.audience === "review") {
    const server = reviewServer(env, session);
    if (!server) return [];
    onMember?.(server.id, reviewActor.name);
    return includeMembers ? [{ ...server, member: true }] : [];
  }
  const scope = includeMembers ? "members" : "operators";
  if (session.key) {
    const cached = await signIns(env, session.key).sessionServers(
      session.key,
      scope,
    );
    if (cached.servers) return cached.servers;
    if (cached.limited) return null;
  }
  const installed: { id: string; name: string; icon?: string | null }[] = [];
  let after = "";
  while (true) {
    const page =
      (await membershipGet<
        { id: string; name: string; icon?: string | null }[]
      >(`/users/@me/guilds?limit=200${after ? `&after=${after}` : ""}`, env)) ??
      [];
    installed.push(...page);
    if (page.length < 200) break;
    const next = page.at(-1)?.id ?? "";
    if (!next || next === after) break;
    after = next;
  }
  const result: ServerList = [];
  for (let offset = 0; offset < installed.length; offset += 4) {
    const checked = await Promise.all(
      installed.slice(offset, offset + 4).map(async (guild) => {
        const actor = await guildActor(session, guild.id, env);
        if (!actor) return null;
        // Only a live membership may identify a sweater. Never use a cached listing.
        onMember?.(guild.id, actor.name);
        const server = {
          id: guild.id,
          name: guild.name,
          icon:
            guild.icon && /^(a_)?[a-f\d]{32}$/.test(guild.icon)
              ? `/guild-icons/${guild.id}/${guild.icon}.png`
              : null,
        };
        if (includeMembers) return server;
        const access = await env.WORKSHOPS.getByName(guild.id).accessTiers(
          actor,
        );
        const grants = staffGrants(access);
        if (grants.manager || grants.operator || grants.scheduler)
          return { ...server, ...grants };
        return access.captain || access.alternate
          ? { ...server, ...grants, member: true as const }
          : null;
      }),
    );
    for (const server of checked) if (server) result.push(server);
  }
  result.sort((a, b) => a.name.localeCompare(b.name));
  if (session.key)
    await signIns(env, session.key).rememberSessionServers(
      session.key,
      scope,
      result,
    );
  return result;
}
export const tooManyRequests = () =>
  Response.json(
    { error: ACCESS_ERRORS.limited },
    { status: 429, headers: { "Retry-After": "60" } },
  );
export async function forgetServers(session: Pick<SignedIn, "key">, env: Env) {
  await signIns(env, session.key).forgetSessionServers(session.key);
}
export const accessUnavailable = (
  task: "session" | "logout" | "servers" | "apps" | "membership",
) => Response.json({ error: ACCESS_ERRORS[task] }, { status: 503 });

export async function apiSession(request: Request, env: Env) {
  try {
    return (
      (await loginSession(request, env)) ??
      Response.json({ error: "Sign in with Discord." }, { status: 401 })
    );
  } catch {
    return accessUnavailable("session");
  }
}

export function requestedGuild(request: Request, url?: URL) {
  return (
    url?.searchParams.get("guild") || request.headers.get("X-Sharpen-Guild")
  );
}

/** An explicit server selection is checked before sign-in. Header-only dashboard calls keep their session-first contract. */
export async function authenticate(request: Request, env: Env, url?: URL) {
  const guildId = requestedGuild(request, url);
  if (url && !isSnowflake(guildId))
    return Response.json(
      { error: "Choose a Discord server." },
      { status: 400 },
    );
  const session = await apiSession(request, env);
  if (session instanceof Response) return session;
  try {
    // A revoked membership must also disappear from this session's cached server list.
    const actor =
      isSnowflake(guildId) &&
      (writes(request) ||
      session.audience === "review" ||
      isReviewGuild(guildId)
        ? await guildActor(session, guildId, env, true)
        : await signIns(env, session.key).readGuildActor(
            session.id,
            guildId,
            session.audience,
          ));
    if (actor) {
      const { viaOperator, ...member } = actor;
      if (viaOperator) await auditOperatorAdmin(env, session.id, guildId);
      return { actor: member, csrf: session.csrf, guildId, session };
    }
    await forgetServers(session, env);
    return Response.json({ error: ACCESS_ERRORS.denied }, { status: 403 });
  } catch {
    return accessUnavailable("membership");
  }
}
// A server-rendered access page offers Sign out only while the browser holds a live session.
export async function accessPage(
  request: Request,
  env: Env,
  kind: Parameters<typeof accessError>[0],
  status: number,
  next?: string,
) {
  const session = sessionToken(request)
    ? await loginSession(request, env).catch(() => null)
    : null;
  return accessError(
    kind,
    status,
    next,
    session?.csrf,
    new URL(request.url).origin,
    readTheme(request.headers.get("Cookie")),
  );
}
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
  try {
    await revokeSession(session, env);
  } catch {
    return new Response(ACCESS_ERRORS.logout, { status: 503 });
  }
  const headers = new Headers({ Location: "/", "Cache-Control": "no-store" });
  endSession(headers, new URL(request.url));
  return new Response(null, { status: 303, headers });
}
// A finished or failed attempt leaves nothing to replay.
function withoutLogin(response: Response) {
  response.headers.append("Set-Cookie", LOGIN_CLEAR);
  return response;
}
async function beginDiscord(
  url: URL,
  env: Env,
  next: string,
  interactive: boolean,
  native?: NativeRequest,
) {
  const verifier = randomToken();
  const state = randomToken();
  const target = new URL("https://discord.com/oauth2/authorize");
  target.search = new URLSearchParams({
    client_id: env.DISCORD_APPLICATION_ID,
    response_type: "code",
    scope: "identify",
    redirect_uri: callbackUrl(url.origin),
    state,
    code_challenge: await pkce(verifier),
    code_challenge_method: "S256",
    prompt: interactive ? "consent" : "none",
  }).toString();
  const signed = await signCookie(
    {
      verifier,
      state,
      silent: !interactive,
      next,
      native,
      expires: Date.now() + 10 * 60_000,
    },
    env.SESSION_SECRET,
  );
  return new Response(null, {
    status: 302,
    headers: {
      Location: target.toString(),
      "Set-Cookie": `${LOGIN_COOKIE}=${signed}; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=Lax`,
      "Cache-Control": "no-store",
    },
  });
}

async function finishSignIn(
  url: URL,
  env: Env,
  { next, ...identity }: NativeIdentity & { audience?: "review" },
  handoff: boolean,
  status: 302 | 303,
) {
  const demo = identity.audience === "review";
  const secret = demo ? reviewKey(env) : env.SESSION_SECRET;
  if (!secret) return new Response(null, { status: 403 });
  const signed =
    (demo ? REVIEW_PREFIX : "") +
    (await signCookie(
      {
        ...identity,
        csrf: randomToken(),
        expires: Date.now() + SESSION_SECONDS * 1000,
      },
      secret,
    ));
  const headers = new Headers({
    Location: loginReturnUrl(next, url.origin),
    "Cache-Control": "no-store",
  });
  startSession(headers, url, signed);
  headers.append("Set-Cookie", LOGIN_CLEAR);
  if (handoff) {
    const approval = await signCookie(
      { next, expires: Date.now() + 30_000 },
      handoffSecret(env, signed),
    );
    headers.set("Location", HANDOFF_PATH);
    headers.append(
      "Set-Cookie",
      `${HANDOFF_COOKIE}=${approval}; Path=/; Max-Age=30; Secure; HttpOnly; SameSite=Lax`,
    );
  }
  return new Response(null, { status, headers });
}

/** Only the same-origin /signin form reaches here. Never replace a live Discord session. */
export async function signInReview(
  request: Request,
  env: Env,
  form: URLSearchParams,
) {
  const next = reviewDestination(env, checkedReturn(form.get("next")));
  if (
    !next ||
    form.size !== 3 ||
    !form.has("username") ||
    !form.has("password")
  )
    return new Response(null, { status: 400 });
  if (!(await secretMatches(await reviewDigest(form), env.APP_REVIEW_DIGEST)))
    return next;
  const url = new URL(request.url);
  if (await loginSession(request, env, true))
    return new Response(null, {
      status: 303,
      headers: {
        Location: publicUrl("/signin", url.origin),
        "Cache-Control": "no-store",
      },
    });
  return finishSignIn(
    url,
    env,
    { id: REVIEW_USER, name: reviewActor.name, next, audience: "review" },
    true,
    303,
  );
}

async function exchangeNative(request: Request, env: Env, url: URL) {
  const proof = await nativeProof(request, url).catch(() => null);
  if (proof) {
    try {
      const sealed = await signIns(env, proof.row).takeNativeApproval(
        proof.row,
      );
      if (sealed)
        return await finishSignIn(
          url,
          env,
          await proof.open(sealed),
          true,
          303,
        );
    } catch {
      return new Response(ACCESS_ERRORS.session, { status: 503 });
    }
  }
  return new Response("Sign in again", { status: 400 });
}

export async function authRoute(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/auth/logout" && request.method === "POST")
    return formLogout(request, env);
  // Only the auth host starts or finishes OAuth, whatever the method or framing.
  if (
    (url.pathname === "/auth/discord" ||
      url.pathname === "/auth/callback" ||
      url.pathname.startsWith("/auth/native/")) &&
    hostMode(url.hostname) !== "single" &&
    hostRole(url.hostname) !== "auth"
  )
    return new Response("Not found", { status: 404 });
  if (
    !env.SESSION_SECRET ||
    env.SESSION_SECRET.length < 32 ||
    !env.DISCORD_APPLICATION_ID
  )
    return accessError(
      "setup",
      503,
      signInDestination(url.searchParams),
      undefined,
      url.origin,
      readTheme(request.headers.get("Cookie")),
    );
  if (url.pathname === "/auth/native/exchange")
    return exchangeNative(request, env, url);
  if (
    !["/auth/discord", "/auth/callback", "/auth/native/start"].includes(
      url.pathname,
    )
  )
    return new Response("Not found", { status: 404 });
  const destination = request.headers.get("Sec-Fetch-Dest");
  if (
    request.method !== "GET" ||
    (destination && destination !== "document") ||
    request.headers.get("Sec-Purpose")?.includes("prefetch") ||
    request.headers.get("Purpose")?.includes("prefetch")
  )
    return new Response("Invalid sign-in", { status: 400 });
  if (url.pathname === "/auth/native/start") {
    const intent = nativeStart(url, checkedReturn);
    if (!intent) return new Response("Invalid sign-in", { status: 400 });
    return beginDiscord(url, env, intent.next, false, intent.native);
  }
  if (url.pathname === "/auth/discord") {
    return beginDiscord(
      url,
      env,
      signInDestination(url.searchParams),
      url.searchParams.get("interactive") === "1",
    );
  }
  const login = await readCookie<{
    verifier: string;
    next?: string;
    state: string;
    silent?: boolean;
    native?: NativeRequest;
    expires: number;
  }>(uniqueCookie(request, LOGIN_COOKIE), env.SESSION_SECRET);
  const params = url.searchParams;
  if (
    !login ||
    params.getAll("state").length !== 1 ||
    params.get("state") !== login.state ||
    params.getAll("code").length > 1 ||
    params.getAll("error").length > 1 ||
    (params.has("code") && params.has("error"))
  )
    return withoutLogin(await accessPage(request, env, "expired", 400));
  if (
    login.silent &&
    ["consent_required", "login_required", "interaction_required"].includes(
      url.searchParams.get("error") ?? "",
    )
  ) {
    if (login.native)
      return beginDiscord(
        url,
        env,
        safeReturnPath(login.next),
        true,
        login.native,
      );
    const target = new URL("/auth/discord", url.origin);
    target.searchParams.set("interactive", "1");
    target.searchParams.set("next", safeReturnPath(login.next));
    return Response.redirect(target.toString(), 302);
  }
  const back = (error: "cancelled" | "failed") =>
    login.native
      ? withoutLogin(
          nativeCallback(login.native.app, url.origin, login.native.state, {
            error,
          }),
        )
      : null;
  if (!url.searchParams.get("code"))
    return (
      back("cancelled") ??
      withoutLogin(
        await accessPage(
          request,
          env,
          "cancelled",
          400,
          safeReturnPath(login.next),
        ),
      )
    );
  try {
    // Discord supports public-client S256 PKCE: no client secret is needed.
    const tokenResponse = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: env.DISCORD_APPLICATION_ID,
        grant_type: "authorization_code",
        code: url.searchParams.get("code") ?? "",
        code_verifier: login.verifier,
        redirect_uri: callbackUrl(url.origin),
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!tokenResponse.ok) {
      await tokenResponse.body?.cancel();
      throw new Error("Token exchange failed");
    }
    const token = (await tokenResponse.json()) as { access_token?: unknown };
    if (typeof token.access_token !== "string" || !token.access_token)
      throw new Error("Invalid token response");
    const userResponse = await fetch("https://discord.com/api/v10/users/@me", {
      redirect: "error",
      headers: { Authorization: `Bearer ${token.access_token}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!userResponse.ok) {
      await userResponse.body?.cancel();
      throw new Error("Identity lookup failed");
    }
    const user = (await userResponse.json()) as {
      id: string;
      username: string;
      avatar?: unknown;
    };
    if (
      !isSnowflake(user.id) ||
      typeof user.username !== "string" ||
      !user.username
    )
      throw new Error("Invalid identity");
    const avatar = avatarHash(user.avatar);
    const identity = {
      id: user.id,
      name: user.username,
      ...(avatar ? { avatar } : {}),
      next: safeReturnPath(login.next),
    };
    if (login.native) {
      const code = randomToken();
      const proof = await nativeKey(login.native, code);
      await signIns(env, proof.row).saveNativeApproval(
        proof.row,
        await proof.seal(identity),
      );
      return withoutLogin(
        nativeCallback(login.native.app, url.origin, login.native.state, {
          code,
        }),
      );
    }
    return await finishSignIn(
      url,
      env,
      identity,
      Boolean(browserNavigation(request)),
      302,
    );
  } catch {
    return (
      back("failed") ??
      withoutLogin(
        await accessPage(
          request,
          env,
          "discord",
          502,
          safeReturnPath(login.next),
        ),
      )
    );
  }
}

export function validJsonWrite(request: Request, env: Env, csrf: string) {
  return (
    validOrigin(request, env) &&
    isJsonRequest(request) &&
    secretMatches(request.headers.get("X-CSRF-Token"), csrf)
  );
}
async function secretMatches(
  token: string | null | undefined,
  expected: string,
): Promise<boolean> {
  if (!token || token.length !== expected.length) return false;
  const key = await hmac(expected);
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(expected),
  );
  return crypto.subtle.verify("HMAC", key, signature, encoder.encode(token));
}

/** An in-app destination or the routing rule's own page: a single-slash path of printable ASCII, no scheme, no `//`, no backslash, no fragment. */
export const safeReturnPath = (value: unknown) =>
  checkedReturn(value) ?? DEFAULT_RETURN;

/** The destination `value` names, or null when it is absent or fails the checks. */
export function checkedReturn(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    value.length > 300 ||
    !/^\/[\x21-\x7e]*$/.test(value) ||
    /^\/[/\\]/.test(value) ||
    /[\\#]/.test(value)
  )
    return null;
  const path = /^[^?#]+/.exec(value)?.[0];
  if (!path || !dashboardPage(path)) return null;
  try {
    const parsed = new URL(value, "https://sharpen.invalid");
    if (parsed.origin !== "https://sharpen.invalid" || parsed.pathname !== path)
      return null;
    // A link must not put the app into Discord activity mode.
    if (parsed.searchParams.has("frame_id")) return null;
    // A server is one snowflake. Its signature is one value of the fixed length and alphabet, and only with a server.
    // Anything else is not a destination, rather than a destination that quietly loses its server.
    const guilds = parsed.searchParams.getAll("guild");
    const sigs = parsed.searchParams.getAll("sig");
    if (
      guilds.length > 1 ||
      guilds.some((guild) => !isSnowflake(guild)) ||
      sigs.length > 1 ||
      sigs.some((sig) => !SERVER_SIGNATURE.test(sig)) ||
      (sigs.length && !guilds.length)
    )
      return null;
  } catch {
    return null;
  }
  return path === "/" ? `${DEFAULT_RETURN}${value.slice(1)}` : value;
}

/** Where sign-in leads: the validated `next`, in the validated `guild` (with its signature) when one is named. Access to that server is still checked after sign-in. */
export function signInDestination(params: URLSearchParams) {
  const guild = params.get("guild");
  const sig = params.get("sig");
  const next = safeReturnPath(params.get("next"));
  if (!isSnowflake(guild)) return next;
  const proof = sig && SERVER_SIGNATURE.test(sig) ? sig : undefined;
  const named = safeReturnPath(withGuild(next, guild, proof));
  // A destination too long to carry the server still opens the server.
  return named === DEFAULT_RETURN && next !== DEFAULT_RETURN
    ? withGuild(DEFAULT_RETURN, guild, proof)
    : named;
}
