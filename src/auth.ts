import { cookieCopies, onlyCookie } from "./accounts/cookies";
import {
  endSession,
  type LoginSession,
  readSession,
  type SignedIn,
} from "./accounts/session";
import { base64url } from "./bytes";
import { ACCESS_ERRORS } from "./copy";
import { type StaffGrants, staffGrants } from "./core/access";
import { DELETE_ACCOUNT } from "./core/app-head";
import { platformOperators } from "./core/platform-operators";
import { readAppearance } from "./core/theme";
import { DiscordError, discordRequest } from "./discord";
import type { Env } from "./env";
import { ADMINISTRATOR } from "./install-permissions";
import {
  avatarHash,
  canInteract,
  isSnowflake,
  type MemberStatus,
  type Pause,
  pausedMember,
} from "./protocol";
import { isJsonRequest } from "./request-body";
import { isReviewGuild, reviewServer } from "./review/access";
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
  const { values, exact } = cookieCopies(request.headers.get("Cookie"), name);
  return exact ? values[0] : undefined;
}
export function uniqueCookie(
  request: Request,
  name: string,
): string | undefined {
  return onlyCookie(request.headers.get("Cookie"), name);
}
export const LOGIN_COOKIE = "__Host-sharpen_login";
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
const handoffSecret = (env: Env, key: string) =>
  `${env.SESSION_SECRET}\0handoff\0${key}`;
/** The Set-Cookie value that approves one hand-off to `next` for 30 seconds, bound to the session. `form` keeps the visit on Auth first. */
export async function handoffApproval(
  env: Env,
  session: Pick<SignedIn, "key">,
  next: string,
  form: boolean,
): Promise<string> {
  const approval = await signCookie(
    { next, form, expires: Date.now() + 30_000 },
    handoffSecret(env, session.key),
  );
  return `${HANDOFF_COOKIE}=${approval}; Path=/; Max-Age=30; Secure; HttpOnly; SameSite=Lax`;
}
export async function handoffDestination(
  request: Request,
  env: Env,
  session: SignedIn,
): Promise<{ next: string; expires: number; form: boolean } | null> {
  if (
    !env.SESSION_SECRET ||
    env.SESSION_SECRET.length < 32 ||
    request.headers.has("Authorization")
  )
    return null;
  const approval = await readCookie<{
    next: string;
    form?: boolean;
    expires: number;
  }>(uniqueCookie(request, HANDOFF_COOKIE), handoffSecret(env, session.key));
  const next = checkedReturn(approval?.next);
  return next && approval
    ? { next, expires: approval.expires, form: approval.form === true }
    : null;
}
export const LOGIN_CLEAR = `${LOGIN_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`;

export type { LoginSession, SignedIn };
export type ServerList = (Partial<StaffGrants> & {
  id: string;
  name: string;
  icon: string | null;
  // Reaches Teams only: no dashboard access.
  member?: true;
})[];
/** A list as a session keeps it, with the servers the person is in and may not use just now. */
export type KeptServers = { servers: ServerList; paused: string[] };
const SERVER_LIST_MS = 30_000;
const LISTING_WINDOW_MS = 60_000;
const LISTINGS_PER_WINDOW = 10;
// A unit is about one bot call: the membership lookup, then whatever else a page asks Discord for
// (see chargeReads). A busy game night across a person's tabs and phone stays near half of this,
// and one person's full allowance is a tenth of what Discord gives the bot.
export const LOOKUP_UNITS_PER_MINUTE = 300;
// A write rereads the member, the roles and the server; a read mostly reuses the last two.
export const WRITE_LOOKUP_UNITS = 3;
// A server's channels and roles, and what a page reads beside them.
export const GUILD_CHOICE_UNITS = 2;
export const TEAM_LIST_UNITS = 3;
// Lookups that may find no membership: enough for a stale tab, not for trying ids.
export const REFUSED_LOOKUPS_PER_MINUTE = 15;
// A server the person was recently in stays askable when that allowance is spent.
const KNOWN_SERVER_MS = 24 * 3_600_000;
// A listing reuses "not a member" this long, so it asks only about the person's own servers.
const ABSENT_SERVER_MS = 60_000;
// The store keeps each session's server list for a few seconds: authorization
// never reads that list, every server-scoped request rechecks Discord, and a
// fresh denial or a sign-out drops the session's lists.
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
  saveLink(key: string, value: string, expiresAt: number) {
    this.put(`link:${key}`, value, expiresAt);
  }
  takeLink(key: string) {
    // One statement spends the ticket exactly once, even for two taps at the same moment.
    const row = this.sql
      .exec<{ value: string; expires_at: number }>(
        "DELETE FROM sign_ins WHERE key=? RETURNING value, expires_at",
        `link:${key}`,
      )
      .toArray()[0];
    return row && row.expires_at > Date.now() ? row.value : null;
  }
  claimHandoff(session: string, expires: number) {
    const key = `handoff:${session}`;
    if (expires <= Date.now() || this.row(key)) return false;
    this.put(key, "", expires);
    return true;
  }
  servers(session: string, scope: string): KeptServers | null {
    const cached = this.row(`servers:${session}:list:${scope}`);
    return cached ? (JSON.parse(cached.value) as KeptServers) : null;
  }
  private count(key: string) {
    return Number(this.row(key)?.value ?? 0);
  }
  private add(key: string, amount: number) {
    const window = this.row(key);
    this.put(
      key,
      String(Math.max(0, Number(window?.value ?? 0) + amount)),
      window?.expires_at ?? Date.now() + LISTING_WINDOW_MS,
    );
  }
  claimListing(person: string) {
    if (this.count(`rate:${person}`) >= LISTINGS_PER_WINDOW) return false;
    this.add(`rate:${person}`, 1);
    return true;
  }
  // Null refuses. A "new" server holds a place in the refusals allowance until settled.
  takeLookup(person: string, guild: string | null, units: number) {
    if (this.count(`spent:${person}`) + units > LOOKUP_UNITS_PER_MINUTE)
      return null;
    const known = !guild || !!this.row(`known:${person}:${guild}`);
    if (!known) {
      if (this.count(`refused:${person}`) >= REFUSED_LOOKUPS_PER_MINUTE)
        return null;
      this.add(`refused:${person}`, 1);
    }
    this.add(`spent:${person}`, units);
    return known ? ("known" as const) : ("new" as const);
  }
  settleLookup(
    person: string,
    guild: string,
    outcome: "member" | "refused" | "unknown",
  ) {
    const known = `known:${person}:${guild}`;
    if (outcome === "refused") {
      // A known server's refusal was not counted when it was taken.
      if (this.row(known)) this.add(`refused:${person}`, 1);
      this.sql.exec("DELETE FROM sign_ins WHERE key=?", known);
      return;
    }
    this.add(`refused:${person}`, -1);
    if (outcome === "member") this.put(known, "", Date.now() + KNOWN_SERVER_MS);
  }
  absent(person: string, guilds: string[]) {
    return guilds.filter((guild) => this.row(`absent:${person}:${guild}`));
  }
  rememberAbsent(person: string, guilds: string[]) {
    for (const guild of guilds)
      this.put(`absent:${person}:${guild}`, "", Date.now() + ABSENT_SERVER_MS);
  }
  remember(session: string, scope: string, servers: KeptServers) {
    this.put(
      `servers:${session}:list:${scope}`,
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
// Sharded by the person's id, so their budget follows them across sessions and devices.
export const lookupBudget = (env: Env, person: string) =>
  env.WORKSHOPS.getByName(`lookup-budget:${person.slice(-2)}`);
export class LookupsExceeded extends Error {}
/** Charges lookups that are not about the person's own membership. */
export async function chargeLookups(env: Env, person: string, units: number) {
  if (!(await lookupBudget(env, person).takeLookup(person, null, units)))
    throw new LookupsExceeded();
}
/** Charges the bot calls a page read makes beyond its membership lookup. Demo sessions never ask Discord. */
export async function chargeReads(
  env: Env,
  session: { id: string; audience?: string },
  units: number,
) {
  if (session.audience !== "review")
    await chargeLookups(env, session.id, units);
}
/** Runs one membership lookup within the person's budget. */
export async function budgetedLookup<T>(
  env: Env,
  person: string,
  guildId: string,
  units: number,
  read: () => Promise<T>,
): Promise<T> {
  const budget = lookupBudget(env, person);
  const claim = await budget.takeLookup(person, guildId, units);
  if (!claim) throw new LookupsExceeded();
  let found: T;
  try {
    found = await read();
  } catch (error) {
    if (claim === "new") await budget.settleLookup(person, guildId, "unknown");
    throw error;
  }
  if (claim === "new" || !found)
    await budget.settleLookup(person, guildId, found ? "member" : "refused");
  return found;
}
const writes = (request: Request) =>
  request.method !== "GET" && request.method !== "HEAD";
/** Ends the session in the accounts database and returns the Set-Cookie values that clear it. */
export async function revokeSession(
  sessions: Pick<SignedIn, "key"> | Pick<SignedIn, "key">[],
  request: Request,
  env: Env,
): Promise<string[]> {
  const cleared = await endSession(request, env);
  // Cached server lists lapse on their own within seconds; a failure here must not undo the sign-out.
  for (const session of [sessions].flat())
    await forgetServers(session, env).catch(() => undefined);
  return cleared;
}
export async function loginSession(
  request: Request,
  env: Env,
  fresh = writes(request),
): Promise<SignedIn | null> {
  return readSession(request, env, fresh);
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
type GuildActor = Actor & {
  server: { id: string; name: string; icon: string | null };
  /** Administrator comes from `PLATFORM_OPERATORS` alone, not from the member's own Discord permissions. */
  viaOperator?: true;
};
/** The person as somebody who may act in the server, or null. */
export async function guildActor(
  ...asked: Parameters<typeof guildStanding>
): Promise<GuildActor | null> {
  const standing = await guildStanding(...asked);
  return typeof standing === "string" ? null : standing;
}
/** As `guildActor`, and what keeps a member out just now. Only for telling them so: a pause grants nothing. */
export async function guildStanding(
  session: Pick<LoginSession, "id" | "audience"> & { key?: string },
  guildId: string,
  env: Env,
  fresh = false,
): Promise<GuildActor | Pause | null> {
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
    if (!member) return null;
    if (!canInteract(member)) return pausedMember(member) ?? null;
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
/** Whether `userId` is a current member of `guildId`. False on Discord 404/403 and for a review server; throws on other failures. */
export async function serverMember(guildId: string, userId: string, env: Env) {
  if (!isSnowflake(guildId) || !isSnowflake(userId) || isReviewGuild(guildId))
    return false;
  try {
    await membershipGet(`/guilds/${guildId}/members/${userId}`, env);
    return true;
  } catch (error) {
    if (
      error instanceof DiscordError &&
      (error.status === 403 || error.status === 404)
    )
      return false;
    throw error;
  }
}
type OnMember = (
  guildId: string,
  name: string,
  roles: string[],
  actor?: Actor,
) => void;
// With a session key the list is cached briefly and listings are rate limited per person:
// null means the person has used up the minute's uncached listings.
// `onPaused` hears of each server they are in and may not use just now; the list leaves it out.
export async function managedServers(
  session: Pick<SignedIn, "id" | "key">,
  env: Env,
  includeMembers?: boolean,
  onMember?: OnMember,
  onPaused?: (guildId: string) => void,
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
  onMember?: OnMember,
  onPaused?: (guildId: string) => void,
): Promise<ServerList | null> {
  if (session.audience === "review") {
    const server = reviewServer(env, session);
    if (!server) return [];
    onMember?.(server.id, reviewActor.name, reviewActor.roles);
    return includeMembers ? [{ ...server, member: true }] : [];
  }
  const scope = includeMembers ? "members" : "operators";
  if (session.key) {
    const cached = await signIns(env, session.key).sessionServers(
      session.key,
      scope,
    );
    if (cached) {
      for (const id of cached.paused) onPaused?.(id);
      return cached.servers;
    }
    if (!(await lookupBudget(env, session.id).claimListing(session.id)))
      return null;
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
  const budget = lookupBudget(env, session.id);
  const skipped = new Set(
    await budget.lookupAbsent(
      session.id,
      installed.map(({ id }) => id),
    ),
  );
  const asked = installed.filter(({ id }) => !skipped.has(id));
  const missing: string[] = [];
  const paused: string[] = [];
  for (let offset = 0; offset < asked.length; offset += 4) {
    const checked = await Promise.all(
      asked.slice(offset, offset + 4).map(async (guild) => {
        const actor = await guildStanding(session, guild.id, env);
        if (typeof actor === "string") {
          paused.push(guild.id);
          onPaused?.(guild.id);
          return null;
        }
        if (!actor) {
          missing.push(guild.id);
          return null;
        }
        // Only a live membership may identify a sweater. Never use a cached listing.
        onMember?.(guild.id, actor.name, actor.roles, actor);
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
  if (missing.length) await budget.rememberAbsent(session.id, missing);
  result.sort((a, b) => a.name.localeCompare(b.name));
  if (session.key)
    await signIns(env, session.key).rememberSessionServers(session.key, scope, {
      servers: result,
      paused,
    });
  return result;
}
export const tooManyRequests = (retryAfter = 60) =>
  Response.json(
    { error: ACCESS_ERRORS.limited },
    { status: 429, headers: { "Retry-After": String(retryAfter) } },
  );
export async function forgetServers(session: Pick<SignedIn, "key">, env: Env) {
  await signIns(env, session.key).forgetSessionServers(session.key);
}
export const accessUnavailable = (
  task: "session" | "logout" | "servers" | "apps" | "membership",
) => Response.json({ error: ACCESS_ERRORS[task] }, { status: 503 });

export async function apiSession(request: Request, env: Env) {
  try {
    const session = await loginSession(request, env);
    // A link-only session is for finishing its link, never for an API.
    return session && session.audience !== "link"
      ? session
      : Response.json({ error: "Sign in with Discord." }, { status: 401 });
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
export async function authenticate(
  request: Request,
  env: Env,
  url?: URL,
  // "media" is a film's bytes, many a minute: the member is still asked for, and the server's roles
  // are reused as a page read reuses them, even by an upload part.
  freshMembership: boolean | "media" = false,
  // The refusal for a write without this site's Origin and the session's token; null for the
  // one route that proves itself otherwise.
  stale: (() => Response) | null = () =>
    Response.json({ error: ACCESS_ERRORS.stale }, { status: 403 }),
) {
  const guildId = requestedGuild(request, url);
  if (url && !isSnowflake(guildId))
    return Response.json(
      { error: "Choose a Discord server." },
      { status: 400 },
    );
  const session = await apiSession(request, env);
  if (session instanceof Response) return session;
  if (session.audience === "link")
    return Response.json({ error: "Sign in with Discord." }, { status: 401 });
  if (
    stale &&
    writes(request) &&
    !(
      validOrigin(request, env) &&
      (await secretMatches(request.headers.get("X-CSRF-Token"), session.csrf))
    )
  )
    return stale();
  try {
    const fresh =
      freshMembership !== "media" && (freshMembership || writes(request));
    // Demo sessions and servers never ask Discord, so they spend nothing.
    const live = session.audience !== "review" && !isReviewGuild(guildId ?? "");
    let paused: Pause | undefined;
    const read = async (guild: string) => {
      const standing = await (fresh || !live
        ? guildStanding(session, guild, env, true)
        : signIns(env, session.key).readGuildActor(
            session.id,
            guild,
            // A link-only session was refused above.
            session.audience as "activity" | undefined,
          ));
      if (typeof standing !== "string") return standing;
      paused = standing;
      return null;
    };
    // A revoked membership must also disappear from this session's cached server list.
    const actor = !isSnowflake(guildId)
      ? null
      : live
        ? await budgetedLookup(
            env,
            session.id,
            guildId,
            fresh ? WRITE_LOOKUP_UNITS : 1,
            () => read(guildId),
          )
        : await read(guildId);
    if (actor && isSnowflake(guildId)) {
      const { viaOperator, ...member } = actor;
      if (viaOperator) await auditOperatorAdmin(env, session.id, guildId);
      return { actor: member, csrf: session.csrf, guildId, session };
    }
    await forgetServers(session, env);
    // The page keeps what waits for somebody who is only paused, and lets go for one who is gone.
    return Response.json(
      {
        error: ACCESS_ERRORS[paused ?? "denied"],
        code: paused ?? "not-member",
      },
      { status: 403 },
    );
  } catch (error) {
    return error instanceof LookupsExceeded
      ? tooManyRequests()
      : accessUnavailable("membership");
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
  const session = await loginSession(request, env).catch(() => null);
  return accessError(
    kind,
    status,
    next,
    session?.csrf,
    new URL(request.url).origin,
    readAppearance(request),
  );
}
export function validJsonWrite(request: Request, env: Env, csrf: string) {
  return (
    validOrigin(request, env) &&
    isJsonRequest(request) &&
    secretMatches(request.headers.get("X-CSRF-Token"), csrf)
  );
}
export async function secretMatches(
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
  if (value === DELETE_ACCOUNT) return value;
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
