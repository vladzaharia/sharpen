import { DurableObject } from "cloudflare:workers";
import { Temporal } from "@js-temporal/polyfill";
import pkg from "../../../package.json";
import { readBody } from "../../body-stream";
import type { Env } from "../../env";
import { CANONICAL_ORIGIN } from "../../origin";
import { sha256Hex } from "../../sha256.ts";
import { FeedDeliveries } from "./feed-deliveries";
import {
  IMAGES_SCHEMA,
  type ImageMime,
  readImage,
  storeImage,
} from "./images.ts";
import {
  denyHosts,
  LEGACY_LINK_KEY,
  linkKeys,
  linkServers,
  openLink,
  queueAad,
  sealLink,
} from "./link-secret.ts";
import type {
  FeedRequest,
  FeedResponse,
  LinkFailure,
  Scope,
} from "./provider.ts";
import {
  allowed,
  normalizePath,
  parseRobots,
  type RobotsRules,
} from "./robots.ts";
import { type LeagueSource, leagueSource } from "./source.ts";
import {
  budgetValue,
  DEFAULT_MIN_INTERVAL_MS,
  DEFAULT_PER_HOST_DAY,
  DEFAULT_ZONE,
  hostServerShare,
  sourceOff,
} from "./sources.ts";

/** Every outbound league request goes through this object, one per source. Its limits and rules come from the source's descriptor; robots.txt, spacing and holds are kept per host. */

export type FeedClass = 0 | 1 | 2 | 3 | 4 | 5;
/**
 * `sealed` holds a per-link request's url, encrypted: the stored row carries only the host. `background` marks reading
 * no team waits for: it goes only into a quiet time.
 */
export type QueuedRequest = FeedRequest & {
  cls: FeedClass;
  background?: boolean;
  sealed?: string;
  keyId?: string;
};
export type FeedStatus = {
  day: string;
  fetch: Scope;
  server: { sent: number; reserve: number; budget: number };
  all: { sent: number; reserve: number; budget: number };
  hold: { until: number; reason: HoldReason } | null;
  /** Protected requests waiting for 00:00 league time. */
  paused: boolean;
  /** Page kinds robots.txt disallows. */
  disallowed: string[];
  robotsReadAt: number | null;
};
type HoldReason = "refused" | "retry-after" | "error";
type Hold = { until: number; reason: HoldReason; step: number };
/** A kind of page a host refused (`kind:<page>`), or all background reading of a host that asked for less. */
type Pause = { until: number; step: number };
/** A hold on one link: whose it is, and the host it is on. */
type LinkHold = Hold & { host: string; guildId: string };
/** `text` null: no copy yet. "" allows everything (a 404). */
type RobotsState = {
  text: string | null;
  readAt: number;
  checkedAt: number;
  failed: boolean;
};
type QueueRow = {
  guild_id: string;
  key: string;
  job_id: string;
  request: string;
  cls: FeedClass;
  due_at: number;
  held: number;
};
type ResponseRow = {
  key: string;
  status: number;
  etag: string | null;
  last_modified: string | null;
  body: ArrayBuffer | null;
  fetched_at: number;
};
type Got = {
  response: Response | null;
  bytes: Uint8Array | null;
  failure: LinkFailure | null;
  network: boolean;
};
/** What a refusal of the guard means to the person who gave the link. */
function failureOf(code: string): LinkFailure {
  switch (code) {
    case "robots":
      return "robots";
    case "redirect":
    case "hops":
    case "scheme":
      return "redirect";
    default:
      return "unreachable";
  }
}
export const USER_AGENT = `SharpenBot/${pkg.version} (+${CANONICAL_ORIGIN}/bot)`;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
export const MIN_GAP_MS = 10 * SECOND;
/** A background request waits until its host has been asked for nothing this long. */
export const BACKGROUND_GAP_MS = 5 * MINUTE;
/** A pause is a day at first, doubled each time, up to this many days. */
const MAX_PAUSE_DAYS = 32;
const BODY_CAP = 1_000_000;
/** Class ceilings for classes 0 to 4, as a share of the budget (5.1 rule 8). */
export const CLASS_CEILING = [0.6, 0.7, 0.8, 0.85, 0.9] as const;
export const DEFAULT_DAILY_BUDGET = 150;
export const DEFAULT_GLOBAL_BUDGET = 2000;
/** Backfill's share of a server's day: 40 of 150. */
const BACKFILL_SHARE = 4 / 15;
/** The most of a day every server's reserve together may hold back: under the lowest ceiling, so backfill still runs. */
const RESERVE_SHARE = 0.3;
/** How far into the day a server with no successful read on an earlier day is served: the rest is kept for those with one. */
const NEW_SERVER_SHARE = 0.7;
/** Requests a day kept for each server that syncs, however busy the rest are; less once the reserve share is too small for it. */
const SERVER_FLOOR = 5;
/** A server syncs while it was read within this long. */
const SYNCING_MS = 7 * 24 * 60 * MINUTE;
/** Servers whose links must fail on a shared host before it is held for every link. */
const SERVERS_TO_HOLD_HOST = 3;
const SYNC_NOW_CACHE_MS = 10 * MINUTE;
const SCOPES: Scope[] = ["off", "schedule", "full"];
const ACCEPT: Record<FeedRequest["accept"], string> = {
  csv: "text/csv, text/plain;q=0.9, */*;q=0.1",
  json: "application/json, */*;q=0.1",
  html: "text/html, */*;q=0.1",
  text: "text/plain, */*;q=0.1",
  image: "image/png, image/jpeg, image/gif, */*;q=0.1",
  pdf: "application/pdf, */*;q=0.1",
};

/** The server's league-time day (the default zone) of an instant, and when it ends: the day its budgets count in. */
export function leagueDay(now: number): { day: string; endsAt: number } {
  const date = Temporal.Instant.fromEpochMilliseconds(now)
    .toZonedDateTimeISO(DEFAULT_ZONE)
    .toPlainDate();
  return {
    day: date.toString(),
    endsAt: date.add({ days: 1 }).toZonedDateTime({ timeZone: DEFAULT_ZONE })
      .epochMilliseconds,
  };
}

export { budgetValue };

/** Seconds or an HTTP date; undefined when absent or unreadable. */
export function readRetryAfter(
  value: string | null,
  now: number,
): number | undefined {
  if (value === null || value.trim() === "") return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0)
    return Math.min(seconds * SECOND, 7 * DAY);
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.min(Math.max(0, date - now), 7 * DAY);
  return undefined;
}

/** Seconds or an HTTP date; 15 minutes when absent or unreadable. */
export function retryAfter(value: string | null, now: number): number {
  return readRetryAfter(value, now) ?? 15 * MINUTE;
}

export { readBody };

/** The wait after the `step`th failure in a row. */
const errorWait = (step: number) => Math.min(HOUR, MINUTE * 2 ** (step - 1));

/** One name per host: a trailing dot names the same one. */
const hostName = (url: URL) => url.hostname.toLowerCase().replace(/\.+$/, "");

const isChallenge = (response: Response, bytes: Uint8Array | null) => {
  if (response.headers.get("cf-mitigated") === "challenge") return true;
  if (!bytes || !response.headers.get("Content-Type")?.includes("html"))
    return false;
  const head = new TextDecoder().decode(bytes.subarray(0, 20_000));
  return (
    head.includes("challenge-platform") ||
    /<title>\s*Just a moment\.\.\.\s*<\/title>/i.test(head)
  );
};

/** Budget shedding, holds and refusals; never a URL, a server or a person. */
const log = (event: string, fields: Record<string, unknown>) =>
  console.warn(JSON.stringify({ event, ...fields }));

export class LeagueFeed extends DurableObject<Env> {
  private running: Promise<void> | undefined;
  private readonly deliveries: FeedDeliveries;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS queue (guild_id TEXT NOT NULL, key TEXT NOT NULL, job_id TEXT NOT NULL, request TEXT NOT NULL, cls INTEGER NOT NULL, due_at INTEGER NOT NULL, enqueued_at INTEGER NOT NULL, held INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(guild_id, key));
      CREATE TABLE IF NOT EXISTS responses (key TEXT PRIMARY KEY, url TEXT, status INTEGER NOT NULL, etag TEXT, last_modified TEXT, body BLOB, body_hash TEXT, fetched_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS budget (day TEXT NOT NULL, guild_id TEXT NOT NULL, cls INTEGER NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(day, guild_id, cls));
      CREATE TABLE IF NOT EXISTS reserves (day TEXT NOT NULL, guild_id TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(day, guild_id));
      CREATE TABLE IF NOT EXISTS servers (guild_id TEXT PRIMARY KEY, scope TEXT NOT NULL DEFAULT 'full', served_at INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS host_budget (day TEXT NOT NULL, host TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(day, host));
      ${IMAGES_SCHEMA};
    `);
    if (
      !ctx.storage.sql
        .exec(
          "SELECT 1 FROM pragma_table_info('servers') WHERE name='synced_at'",
        )
        .toArray().length
    )
      // A server already served counts as one with a successful read.
      ctx.storage.sql.exec(`
        ALTER TABLE servers ADD COLUMN synced_at INTEGER NOT NULL DEFAULT 0;
        UPDATE servers SET synced_at=1 WHERE served_at>0;
      `);
    // A feed object made when `responses.url` was NOT NULL: rebuild the table so a per-link response can store no url.
    if (
      ctx.storage.sql
        .exec<{ name: string; notnull: number }>("PRAGMA table_info(responses)")
        .toArray()
        .some((column) => column.name === "url" && column.notnull)
    )
      ctx.storage.transactionSync(() => {
        ctx.storage.sql.exec(`
          CREATE TABLE responses_new (key TEXT PRIMARY KEY, url TEXT, status INTEGER NOT NULL, etag TEXT, last_modified TEXT, body BLOB, body_hash TEXT, fetched_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
          INSERT INTO responses_new SELECT key,url,status,etag,last_modified,body,body_hash,fetched_at,expires_at FROM responses;
          DROP TABLE responses;
          ALTER TABLE responses_new RENAME TO responses;
        `);
      });
    this.deliveries = new FeedDeliveries(ctx.storage.sql);
    // Sheets queued before `background` existed. It matches nothing, and writes nothing, once they are marked.
    ctx.storage.sql.exec(
      "UPDATE queue SET request=json_set(request,'$.background',json('true')) WHERE cls=0 AND (job_id LIKE 'saved-sheet:%' OR job_id LIKE 'sheet-backfill:%') AND json_extract(request,'$.background') IS NOT 1",
    );
    this.releaseHost();
  }

  /** Once: before a refusal held only its kind of page, a background page's held the host too, at the instant it paused background reading. */
  private releaseHost() {
    const hold = this.hold("");
    const pause = this.pause("background");
    if (hold?.reason !== "refused" || !pause) return;
    const days = Math.min(MAX_PAUSE_DAYS, 2 ** (pause.step - 1));
    if (Math.abs(hold.until - DAY - (pause.until - days * DAY)) > 1000) return;
    // The pause did not name the kind; the background reading still queued is of it.
    const page = this.ctx.storage.sql
      .exec<{ page: string }>(
        "SELECT json_extract(request,'$.page') AS page FROM queue WHERE json_extract(request,'$.background') IS 1 GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1",
      )
      .toArray()[0]?.page;
    if (!page) return;
    this.kv.put(`kind:${page}`, pause);
    this.kv.put("refused", page);
    this.kv.delete("hold");
    this.kv.delete("background");
    void this.ctx.storage.setAlarm(Date.now());
  }

  private get sql() {
    return this.ctx.storage.sql;
  }
  private get kv() {
    return this.ctx.storage.kv;
  }
  private get providerId() {
    return this.ctx.id.name ?? "";
  }
  private get source(): LeagueSource | undefined {
    return leagueSource(this.providerId);
  }
  /** A source whose links name their own hosts: each host has its own robots.txt, spacing and holds. */
  private get perLink(): boolean {
    return !!this.source && "perLink" in this.source.hosts;
  }
  /** The global kill switch, `LEAGUE_FETCH`. */
  private get fetchScope(): Scope {
    if (sourceOff(this.env, this.providerId)) return "off";
    const value = String(this.env.LEAGUE_FETCH ?? "full");
    return (SCOPES as string[]).includes(value) ? (value as Scope) : "off";
  }
  /** The source's own limit; the environment can only lower it. */
  private limit(own: number | undefined, env: unknown): number {
    const base = own ?? 0;
    return Math.min(base, budgetValue(env, base));
  }
  private get dailyBudget() {
    return this.limit(
      this.source?.politeness.perServerDay,
      this.env.LEAGUE_DAILY_BUDGET,
    );
  }
  private get globalBudget() {
    return this.limit(
      this.source?.politeness.sourceDay,
      this.env.LEAGUE_GLOBAL_BUDGET,
    );
  }
  /** A limit counts only when it is a positive finite number; a missing or broken one never means unlimited. */
  private positive(value: number | undefined): number | undefined {
    return typeof value === "number" && Number.isFinite(value) && value > 0
      ? value
      : undefined;
  }
  private get minGap() {
    return this.positive(this.source?.politeness.minGapMs) ?? 10 * SECOND;
  }
  /** Per host per day: a per-link source gets the conservative default when it states none; a fixed-host source has no host limit. */
  private get hostDay(): number | undefined {
    return (
      this.positive(this.source?.politeness.perHostDay) ??
      (this.perLink ? DEFAULT_PER_HOST_DAY : undefined)
    );
  }
  /** The shortest time between two fetches of one link. */
  private get minInterval(): number {
    return (
      this.positive(this.source?.politeness.minIntervalMs) ??
      (this.perLink ? DEFAULT_MIN_INTERVAL_MS : 0)
    );
  }

  /** A per-link request key is exactly `<source>:<guild>:<sha256 hex>`: nothing of the link, not even a path, can ride in it. */
  private linkKey(guildId: string, key: string): boolean {
    return (
      /^\d{17,20}$/.test(guildId) &&
      /^[a-z][a-z0-9]*$/.test(this.providerId) &&
      key === key.toLowerCase() &&
      new RegExp(`^${this.providerId}:${guildId}:[0-9a-f]{64}$`).test(key)
    );
  }

  /** Queues one request for a server's job; idempotent on (guildId, key). A refused or cached request is delivered at once. `scope` is the server's fetch scope, kept for its later requests. */
  async request(
    guildId: string,
    jobId: string,
    request: QueuedRequest,
    scope?: Scope,
  ): Promise<void> {
    if (
      typeof guildId !== "string" ||
      !guildId ||
      typeof jobId !== "string" ||
      !jobId ||
      !request ||
      typeof request.key !== "string" ||
      !request.key ||
      request.key.length > 300 ||
      typeof request.url !== "string" ||
      !Number.isFinite(request.ttlMs) ||
      !Number.isFinite(request.maxBytes) ||
      !this.source?.feed.kinds.includes(request.page) ||
      !Object.hasOwn(ACCEPT, request.accept) ||
      ![0, 1, 2, 3, 4, 5].includes(request.cls) ||
      (this.perLink && !this.linkKey(guildId, request.key))
    )
      throw new Error("Invalid league request.");
    const now = Date.now();
    // A link a person supplies is never stored in clear: the queued row keeps its host and the url sealed.
    let stored: QueuedRequest = request;
    if (this.perLink) {
      const ring = linkKeys(this.env);
      const sealed = await sealLink(
        ring?.active,
        request.url,
        queueAad(request.key),
      );
      const host = this.hostOf(request.url);
      if (!ring || !sealed || !host) throw new Error("Invalid league request.");
      stored = {
        ...request,
        url: `https://${host}/`,
        sealed: btoa(String.fromCharCode(...sealed.iv, ...sealed.secret)),
        keyId: ring.id,
      };
    }
    this.ctx.storage.transactionSync(() => {
      if (scope && SCOPES.includes(scope)) this.setScope(guildId, scope);
      const refusal = this.listed(guildId)
        ? this.refusal(guildId, request, now)
        : "scope";
      if (refusal) {
        this.refuse(guildId, jobId, request, refusal, now);
        return;
      }
      if (this.serveCached(guildId, jobId, request, now)) return;
      if (
        request.background &&
        (this.paused(this.slot("background", this.hostOf(request.url)), now) ||
          this.paused(`kind:${request.page}`, now))
      ) {
        // A refusal reaches every job waiting for the page, so none is given while a team's ask for it is queued.
        const waits = this.sql
          .exec(
            "SELECT 1 FROM queue WHERE guild_id=? AND key=? AND json_extract(request,'$.background') IS NOT 1",
            guildId,
            request.key,
          )
          .toArray().length;
        if (!waits) {
          // It answers every job waiting for the page, so a row left waiting would be read for nobody.
          this.sql.exec(
            "DELETE FROM queue WHERE guild_id=? AND key=?",
            guildId,
            request.key,
          );
          this.refuse(guildId, jobId, request, "budget", now);
        }
        return;
      }
      // A background ask never takes over a row a team waits for; its answer reaches both, by the key.
      this.sql.exec(
        `INSERT INTO queue(guild_id,key,job_id,request,cls,due_at,enqueued_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(guild_id,key) DO UPDATE SET job_id=excluded.job_id,request=excluded.request,cls=MAX(queue.cls,excluded.cls),
           due_at=CASE WHEN json_extract(queue.request,'$.background') THEN excluded.due_at ELSE queue.due_at END
         WHERE json_extract(excluded.request,'$.background') IS NOT 1 OR json_extract(queue.request,'$.background') IS 1`,
        guildId,
        request.key,
        jobId,
        JSON.stringify(stored),
        request.cls,
        now,
        now,
      );
    });
    await this.arm();
  }

  /** The server's protected requests still planned for the day (5.1 rule 8). */
  async reserve(guildId: string, day: string, count: number): Promise<void> {
    if (
      typeof guildId !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      !Number.isInteger(count) ||
      count < 0
    )
      throw new Error("Invalid reserve.");
    this.sql.exec(
      "INSERT INTO reserves(day,guild_id,count) VALUES (?,?,?) ON CONFLICT(day,guild_id) DO UPDATE SET count=excluded.count",
      day,
      guildId,
      // No server holds back more than it has left of its own day.
      Math.min(count, Math.max(0, this.dailyBudget - this.sent(day, guildId))),
    );
  }

  /** A server stopped needing these requests: they leave the queue unsent, and a response already fetched for them is not delivered. Safe to repeat. */
  async forget(guildId: string, keys: string[]): Promise<void> {
    if (
      typeof guildId !== "string" ||
      !Array.isArray(keys) ||
      keys.some((key) => typeof key !== "string")
    )
      throw new Error("Invalid forget.");
    this.ctx.storage.transactionSync(() => {
      for (const key of keys) {
        this.sql.exec(
          "DELETE FROM queue WHERE guild_id=? AND key=?",
          guildId,
          key,
        );
        this.deliveries.forget(guildId, key);
        // A link's stored body goes with it; its key is one server's own.
        if (this.perLink && this.linkKey(guildId, key))
          this.sql.exec("DELETE FROM responses WHERE key=?", key);
      }
    });
    await this.arm();
  }

  /** A server's fetch scope changed; its queued requests are checked against it before sending. */
  async scope(guildId: string, scope: Scope): Promise<void> {
    if (!SCOPES.includes(scope)) throw new Error("Invalid scope.");
    this.setScope(guildId, scope);
    if (scope === "off" && this.perLink)
      this.sql.exec(
        "DELETE FROM responses WHERE key LIKE ?",
        `${this.providerId}:${guildId}:%`,
      );
    await this.arm();
  }

  /** A server's records are deleted: nothing about it stays here, and nothing more is sent to it. */
  async forgetServer(guildId: string): Promise<void> {
    if (!guildId) throw new Error("Invalid server.");
    await this.scope(guildId, "off");
    this.ctx.storage.transactionSync(() => {
      for (const table of [
        "queue",
        "deliveries",
        "budget",
        "reserves",
        "servers",
      ])
        this.sql.exec(`DELETE FROM ${table} WHERE guild_id=?`, guildId);
    });
    await this.arm();
  }

  /** The day's counts, any host hold and the page kinds robots.txt disallows, for the League page. */
  async status(guildId: string): Promise<FeedStatus> {
    const now = Date.now();
    const { day } = leagueDay(now);
    const hold = this.hold("");
    const robots = this.rules("", now);
    return {
      day,
      fetch: this.fetchScope,
      server: {
        sent: this.sent(day, guildId),
        reserve: this.reserved(day, guildId),
        budget: this.dailyBudget,
      },
      all: {
        sent: this.sent(day),
        reserve: this.reserved(day),
        budget: this.globalBudget,
      },
      hold:
        hold && hold.until > now
          ? { until: hold.until, reason: hold.reason }
          : null,
      paused:
        this.sql
          .exec(
            "SELECT 1 FROM queue WHERE held=1 AND due_at>? AND guild_id=? LIMIT 1",
            now,
            guildId,
          )
          .toArray().length > 0,
      disallowed: robots
        ? Object.entries(this.source?.feed.samples ?? {})
            .filter(([, path]) => !allowed(robots, path))
            .map(([kind]) => kind)
        : [],
      robotsReadAt: this.robotsState("")?.readAt || null,
    };
  }

  /** A stored league logo, served by `/league-logos/<provider>/<hash>.<ext>`. */
  async image(
    hash: string,
  ): Promise<{ mime: ImageMime; bytes: ArrayBuffer } | null> {
    if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) return null;
    return readImage(this.sql, this.providerId, hash);
  }

  async alarm(): Promise<void> {
    if (!this.running)
      this.running = this.pass().finally(() => {
        this.running = undefined;
      });
    await this.running;
  }

  private async pass(): Promise<void> {
    await this.sendNext();
    await this.deliveries.deliver(this.env.WORKSHOPS);
    this.prune();
    await this.arm();
  }

  private setScope(guildId: string, scope: Scope) {
    this.sql.exec(
      "INSERT INTO servers(guild_id,scope) VALUES (?,?) ON CONFLICT(guild_id) DO UPDATE SET scope=excluded.scope",
      guildId,
      scope,
    );
  }

  private serverScope(guildId: string): Scope {
    const row = this.sql
      .exec<{ scope: Scope }>(
        "SELECT scope FROM servers WHERE guild_id=?",
        guildId,
      )
      .toArray()[0];
    return row?.scope ?? "full";
  }

  /** The host a URL's robots.txt, spacing and holds are kept under: one shared state for a source with fixed hosts (""), the URL's own host for a per-link source. */
  private hostOf(url: string): string {
    if (!this.perLink) return "";
    try {
      return hostName(new URL(url));
    } catch {
      return "";
    }
  }

  /** The path and query when the URL is on one of this source's hosts and may ever be fetched; null otherwise. */
  private target(url: string): string | null {
    const source = this.source;
    if (!source) return null;
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    const host = hostName(parsed);
    const origin =
      "fixed" in source.hosts ? source.hosts.origin : `https://${host}`;
    if (
      parsed.protocol !== "https:" ||
      parsed.username ||
      parsed.password ||
      parsed.port ||
      !host ||
      ("fixed" in source.hosts && !source.hosts.fixed.includes(host)) ||
      parsed.pathname.includes("\\") ||
      url.includes("\\")
    )
      return null;
    const path = normalizePath(parsed.pathname).replace(/\/{2,}/g, "/");
    if (
      /(^|\/)\.\.?(\/|$)/.test(path) ||
      source.feed.neverFetched(`${origin}${path}`) ||
      source.feed.neverFetched(parsed.href) ||
      path === "/sites/print"
    )
      return null;
    return `${parsed.pathname}${parsed.search}`;
  }

  private pageOf(request: FeedRequest, path: string): string {
    return (
      this.source?.feed.fullPage?.(normalizePath(path.split("?")[0] ?? "")) ??
      request.page
    );
  }

  /** The scope a server really has: its own and the global one, and no wider than the source's scopes. */
  private effectiveScope(guildId: string): Scope {
    const server = this.serverScope(guildId);
    const scopes = this.source?.scopes ?? {};
    let effective =
      SCOPES[
        Math.min(SCOPES.indexOf(this.fetchScope), SCOPES.indexOf(server))
      ] ?? "off";
    if (effective === "full" && !scopes.full) effective = "schedule";
    if (effective === "schedule" && !scopes.schedule) effective = "off";
    return effective;
  }

  /** Why a request may not be sent now, or null. Never-fetched paths, other hosts, the effective scope and robots.txt. */
  private refusal(
    guildId: string,
    request: FeedRequest,
    now: number,
  ): FeedResponse["refused"] | null {
    const path = this.target(request.url);
    if (path === null) return "disallowed";
    const effective = this.effectiveScope(guildId);
    const page = this.pageOf(request, path);
    if (
      effective === "off" ||
      (effective === "schedule" && !this.source?.feed.schedule.includes(page))
    )
      return "scope";
    const host = this.hostOf(request.url);
    // A per-link host whose copy is due for its re-read is judged by the new one, at send time: a stale refusal would keep the host shut.
    const robots =
      this.perLink && this.robotsDue(host, now) ? null : this.rules(host, now);
    if (robots && !allowed(robots, path)) return "disallowed";
    return null;
  }

  /** Whether a server may use this source's links: always for a source with fixed hosts, else only while its server is on the operator's allow list. */
  private listed(guildId: string): boolean {
    return !this.perLink || linkServers(this.env).includes(guildId);
  }

  private refuse(
    guildId: string,
    jobId: string,
    request: FeedRequest,
    refused: NonNullable<FeedResponse["refused"]>,
    now: number,
    reason?: LinkFailure,
  ) {
    // A link the site's robots.txt does not allow is told as that, so its administrator can replace it.
    const why =
      reason ??
      (this.perLink && refused === "disallowed" ? "robots" : undefined);
    this.deliveries.enqueue(guildId, jobId, {
      key: request.key,
      status: 0,
      fetchedAt: now,
      fromCache: false,
      refused,
      accept: request.accept,
      ...(why ? { reason: why } : {}),
    });
  }

  private cacheMissing(page: string, status: number) {
    return (
      (status === 404 || status === 410) &&
      this.source?.feed.cacheMissing?.includes(page)
    );
  }

  private cachedRow(key: string): ResponseRow | undefined {
    return this.sql
      .exec<ResponseRow>(
        "SELECT key,status,etag,last_modified,body,fetched_at FROM responses WHERE key=?",
        key,
      )
      .toArray()[0];
  }

  /** Serves a fresh copy: within the request's TTL, a Sync Now only from a copy under 10 minutes old, and the suspensions page at most once an hour and a division page once a week, whatever asks. */
  private serveCached(
    guildId: string,
    jobId: string,
    request: FeedRequest,
    now: number,
  ): boolean {
    const row = this.cachedRow(request.key);
    const missing = row && this.cacheMissing(request.page, row.status);
    if (!row || (!missing && (row.status !== 200 || row.body === null)))
      return false;
    if (row.fetched_at < (request.notBefore ?? 0)) return false;
    const age = now - row.fetched_at;
    const minInterval = this.minInterval;
    const fresh =
      age < (this.source?.feed.minimumAgeMs?.[request.page] ?? 0) ||
      (minInterval > 0 && age < minInterval) ||
      (request.bypassTtl ? age < SYNC_NOW_CACHE_MS : age < request.ttlMs);
    if (!fresh) return false;
    // A game sheet not published yet is shared like a page: the next server for the hour is told so, not sent.
    if (missing) {
      this.deliveries.enqueue(guildId, jobId, {
        key: request.key,
        status: row.status,
        fetchedAt: row.fetched_at,
        fromCache: true,
        accept: request.accept,
      });
      return true;
    }
    this.deliveries.enqueue(guildId, jobId, {
      key: request.key,
      status: 200,
      fetchedAt: row.fetched_at,
      fromCache: true,
      accept: request.accept,
      cached: true,
      ...(row.etag ? { etag: row.etag } : {}),
      ...(row.last_modified ? { lastModified: row.last_modified } : {}),
    });
    return true;
  }

  /** A host's state key: the plain name for the shared state, `name:host` for a per-link host. */
  private slot(name: string, host: string) {
    return host ? `${name}:${host}` : name;
  }
  private hold(host: string): Hold | undefined {
    return this.kv.get<Hold>(this.slot("hold", host));
  }
  private setHold(host: string, reason: HoldReason, ms: number, step: number) {
    this.kv.put(this.slot("hold", host), {
      until: Date.now() + ms,
      reason,
      step,
    });
  }
  /** Other 5xx and network errors: 1 minute, doubling to 1 hour. */
  private holdForError(host: string) {
    const step = (this.hold(host)?.step ?? 0) + 1;
    this.setHold(host, "error", errorWait(step), step);
  }
  private linkHold(key: string): LinkHold | undefined {
    return this.perLink ? this.kv.get<LinkHold>(`linkhold:${key}`) : undefined;
  }
  /** A page read that failed for now; `ms` is what the host asked for. A source with fixed hosts holds the host. A link a person supplies is held alone, and its host only once links of several servers are held. */
  private holdPage(
    host: string,
    row: QueueRow,
    reason: HoldReason,
    ms?: number,
  ) {
    const last = this.perLink ? this.linkHold(row.key) : this.hold(host);
    const step = (last?.step ?? 0) + (ms === undefined ? 1 : 0);
    const wait = ms ?? errorWait(step);
    if (!this.perLink) return this.setHold(host, reason, wait, step);
    const now = Date.now();
    this.kv.put(`linkhold:${row.key}`, {
      until: now + wait,
      reason,
      step,
      host,
      guildId: row.guild_id,
    } satisfies LinkHold);
    const held = new Set<string>();
    for (const [, hold] of this.kv.list<LinkHold>({ prefix: "linkhold:" }))
      if (hold.host === host && hold.until > now) held.add(hold.guildId);
    if (held.size >= SERVERS_TO_HOLD_HOST)
      this.setHold(host, reason, Math.min(wait, HOUR), step);
  }
  private clearHold(host: string) {
    const hold = this.hold(host);
    if (hold && hold.until <= Date.now())
      this.kv.delete(this.slot("hold", host));
  }

  private pause(name: string): Pause | undefined {
    return this.kv.get<Pause>(name);
  }
  private paused(name: string, now: number): boolean {
    return (this.pause(name)?.until ?? 0) > now;
  }
  /** Stops reading what `name` names, for a day at first and twice as long each time, or for `atLeast` if that is longer. Says for how many days the rule stopped it. */
  private stop(name: string, atLeast = 0): number {
    const step = (this.pause(name)?.step ?? 0) + 1;
    const days = Math.min(MAX_PAUSE_DAYS, 2 ** (step - 1));
    this.kv.put(name, {
      until: Date.now() + Math.max(days * DAY, atLeast),
      step,
    });
    return days;
  }
  /** Notes a request as it leaves, so that a refusal can say how many went out in the minute up to it. */
  private noteSent(host: string, now: number) {
    this.kv.put(this.slot("recent", host), [...this.recent(host, now), now]);
  }
  private recent(host: string, now: number): number[] {
    return (this.kv.get<number[]>(this.slot("recent", host)) ?? []).filter(
      (at) => now - at < MINUTE,
    );
  }

  private robotsState(host: string): RobotsState | undefined {
    return this.kv.get<RobotsState>(this.slot("robots", host));
  }
  /** The rules in force: the last copy, kept for 24 h past its re-read time when re-reads fail; null when there is none. */
  private rules(host: string, now: number): RobotsRules | null {
    const state = this.robotsState(host);
    if (!state || state.text === null) return null;
    if (now - state.readAt >= 2 * DAY) return null;
    return parseRobots(state.text);
  }
  /** Read before the first request and every 24 h; after a failed re-read, retried at most hourly while the old copy still serves. */
  private robotsDue(host: string, now: number): boolean {
    const state = this.robotsState(host);
    if (!state || state.text === null) return true;
    if (now - state.readAt < DAY) return false;
    if (!state.failed || this.rules(host, now) === null) return true;
    return now - state.checkedAt >= HOUR;
  }
  private gap(host: string, now: number): number {
    return Math.max(this.minGap, this.rules(host, now)?.crawlDelayMs ?? 0);
  }
  private lastSent(host: string): number {
    return this.kv.get<number>(this.slot("lastSent", host)) ?? 0;
  }
  /** When the host may next be asked for a request: after its spacing, any hold and any hold on the request's link. */
  private readyAt(host: string, now: number, key: string): number {
    return Math.max(
      this.lastSent(host) + this.gap(host, now),
      this.hold(host)?.until ?? 0,
      this.linkHold(key)?.until ?? 0,
    );
  }
  /** What a host's daily count is kept under: a per-link host is counted per server, so one server never spends another's share of it. */
  private hostKey(guildId: string, name: string): string {
    return this.perLink && guildId !== "*" && name
      ? `${guildId}:${name}`
      : name;
  }
  /** The host's own name, without the server a per-link count is kept under. */
  private bareHost(key: string): string {
    return this.perLink ? key.slice(key.indexOf(":") + 1) : key;
  }
  private hostSent(day: string, host: string): number {
    return this.sql
      .exec<{ n: number }>(
        "SELECT COALESCE(SUM(count),0) AS n FROM host_budget WHERE day=? AND host=?",
        day,
        host,
      )
      .one().n;
  }

  private sent(day: string, guildId?: string, cls?: number): number {
    const where = [
      "day=?",
      ...(guildId ? ["guild_id=?"] : []),
      ...(cls !== undefined ? ["cls=?"] : []),
    ];
    return this.sql
      .exec<{ n: number }>(
        `SELECT COALESCE(SUM(count),0) AS n FROM budget WHERE ${where.join(" AND ")}`,
        day,
        ...(guildId ? [guildId] : []),
        ...(cls !== undefined ? [cls] : []),
      )
      .one().n;
  }
  /**
   * A server's reserve, never past what is left of its day; without one, every server's together, never past their share
   * of the day. `establishedOnly` leaves out the new servers': what they hold back is never taken from the rest.
   */
  private reserved(
    day: string,
    guildId?: string,
    establishedOnly = false,
  ): number {
    if (guildId)
      return Math.min(
        this.sql
          .exec<{ n: number }>(
            "SELECT COALESCE(SUM(count),0) AS n FROM reserves WHERE day=? AND guild_id=?",
            day,
            guildId,
          )
          .one().n,
        Math.max(0, this.dailyBudget - this.sent(day, guildId)),
      );
    return Math.min(
      this.sql
        .exec<{ guild_id: string; count: number }>(
          "SELECT guild_id,count FROM reserves WHERE day=?",
          day,
        )
        .toArray()
        .filter(
          (row) => !establishedOnly || this.established(row.guild_id, day),
        )
        .reduce((sum, row) => sum + Math.min(row.count, this.dailyBudget), 0),
      Math.floor(this.globalBudget * RESERVE_SHARE),
    );
  }

  /** Whether a server had a successful read before this league day. */
  private established(guildId: string, day: string): boolean {
    const at = this.sql
      .exec<{ synced_at: number }>(
        "SELECT synced_at FROM servers WHERE guild_id=?",
        guildId,
      )
      .toArray()[0]?.synced_at;
    return !!at && leagueDay(at).day < day;
  }

  /**
   * The part of the day each syncing server is sure of, and what is still unsent of the other servers' parts. A server
   * syncs when it was read on an earlier day and within the last week.
   */
  private floors(day: string, guildId: string, now: number) {
    const others = this.sql
      .exec<{ guild_id: string; synced_at: number; n: number }>(
        "SELECT s.guild_id,s.synced_at,COALESCE(SUM(b.count),0) AS n FROM servers s LEFT JOIN budget b ON b.guild_id=s.guild_id AND b.day=? WHERE s.synced_at>0 AND s.served_at>? GROUP BY s.guild_id",
        day,
        now - SYNCING_MS,
      )
      .toArray()
      .filter((row) => leagueDay(row.synced_at).day < day);
    // Rounded down to none past that many servers: parts that add up to the whole day would stop every read.
    const floor = Math.min(
      SERVER_FLOOR,
      Math.floor(
        (this.globalBudget * RESERVE_SHARE) / Math.max(1, others.length),
      ),
    );
    const held = others
      .filter((row) => row.guild_id !== guildId)
      .reduce((sum, row) => sum + Math.max(0, floor - row.n), 0);
    return { floor, held };
  }

  /**
   * Classes 0 to 4 are sent while sent + reserve stays below their ceiling, for the server and globally; class 5 is sent
   * to 100 % and then held to 00:00 (5.1 rule 8). Nothing takes another syncing server's unsent floor, and a server below
   * its own floor is not stopped by the global class ceiling.
   */
  private decide(
    guildId: string,
    cls: FeedClass,
    leagueWide: boolean,
    host: string,
    now: number,
  ): "send" | "drop" | "hold" {
    const { day } = leagueDay(now);
    const all = this.sent(day);
    const server = leagueWide ? 0 : this.sent(day, guildId);
    const perHost = this.hostDay;
    // A per-link host has a day across every server, and each server a smaller share of it: one server never fills it for the rest.
    const shared =
      perHost !== undefined && host
        ? this.hostSent(day, this.bareHost(host))
        : 0;
    const own =
      this.perLink &&
      perHost !== undefined &&
      host &&
      host !== this.bareHost(host)
        ? this.hostSent(day, host)
        : 0;
    const share = perHost === undefined ? 0 : hostServerShare(perHost);
    const hostAt = (fraction: number) =>
      perHost !== undefined &&
      host !== "" &&
      (shared >= perHost * fraction ||
        (own > 0 && own >= Math.max(1, Math.floor(share * fraction))));
    const hostFull = hostAt(1);
    const newcomer = !leagueWide && !this.established(guildId, day);
    const globalAt = (fraction: number) =>
      this.globalBudget *
      (newcomer ? Math.min(fraction, NEW_SERVER_SHARE) : fraction);
    // A shared robots.txt has no server of its own and holds every server's reads with it, so no floor stands in its way.
    const { floor, held } =
      guildId === "*"
        ? { floor: 0, held: 0 }
        : this.floors(day, leagueWide ? "" : guildId, now);
    const spent = all + held >= this.globalBudget;
    if (cls === 5) {
      if (all >= globalAt(1) || spent || hostFull) return "hold";
      if (!leagueWide && server >= this.dailyBudget) return "hold";
      return "send";
    }
    const ceiling = CLASS_CEILING[cls];
    const sure = !leagueWide && !newcomer && server < floor;
    if (
      spent ||
      (!sure &&
        all + this.reserved(day, undefined, !newcomer) >= globalAt(ceiling))
    )
      return "drop";
    if (hostAt(ceiling)) return "drop";
    if (leagueWide) return "send";
    if (server + this.reserved(day, guildId) >= this.dailyBudget * ceiling)
      return "drop";
    if (
      cls === 0 &&
      this.sent(day, guildId, 0) >=
        Math.floor(this.dailyBudget * BACKFILL_SHARE)
    )
      return "drop";
    return "send";
  }

  private charge(guildId: string, cls: FeedClass, now: number) {
    const { day } = leagueDay(now);
    this.sql.exec(
      "INSERT INTO budget(day,guild_id,cls,count) VALUES (?,?,?,1) ON CONFLICT(day,guild_id,cls) DO UPDATE SET count=count+1",
      day,
      guildId,
      cls,
    );
    if (cls === 5 && guildId !== "*")
      this.sql.exec(
        "UPDATE reserves SET count=MAX(0,count-1) WHERE day=? AND guild_id=?",
        day,
        guildId,
      );
  }

  /** The host name of a URL, whatever state it is kept under. */
  private nameOf(url: string): string {
    try {
      return hostName(new URL(url));
    } catch {
      return "";
    }
  }

  /** The robots.txt of a host's state: the source's origin, or the per-link host itself. */
  private robotsUrl(host: string): string | null {
    const source = this.source;
    if (!source) return null;
    return "fixed" in source.hosts
      ? `${source.hosts.origin}/robots.txt`
      : `https://${host}/robots.txt`;
  }

  /** Sends at most one request: robots.txt when a host's is due, else the highest class, the least recently served server, the oldest. A host still waiting out its spacing or hold is passed over, so one host never slows another. */
  private async sendNext(): Promise<void> {
    const now = Date.now();
    if (this.fetchScope === "off") {
      for (const row of this.sql
        .exec<QueueRow>("SELECT * FROM queue")
        .toArray()) {
        const request = JSON.parse(row.request) as QueuedRequest;
        this.ctx.storage.transactionSync(() => {
          this.refuse(row.guild_id, row.job_id, request, "scope", now);
          this.dequeue(row);
        });
      }
      return;
    }
    const source = this.source;
    if (!source) return;
    let skipped = 0;
    // Every queued row is looked at at most twice (a hold, then a skip), so held hosts never crowd out a ready one.
    const queued = this.sql
      .exec<{ n: number }>("SELECT COUNT(*) AS n FROM queue")
      .one().n;
    for (let i = 0; i < queued * 2 + 1; i++) {
      const row = this.sql
        .exec<QueueRow>(
          "SELECT q.* FROM queue q LEFT JOIN servers s ON s.guild_id=q.guild_id WHERE q.due_at<=? ORDER BY q.cls DESC, COALESCE(s.served_at,0) ASC, q.enqueued_at ASC LIMIT 1 OFFSET ?",
          now,
          skipped,
        )
        .toArray()[0];
      if (!row) return;
      const queued = JSON.parse(row.request) as QueuedRequest;
      const host = this.hostOf(queued.url);
      if (!this.listed(row.guild_id)) {
        // A server taken off the allow list stops being read at once.
        this.ctx.storage.transactionSync(() => {
          this.refuse(row.guild_id, row.job_id, queued, "scope", now);
          this.dequeue(row);
        });
        continue;
      }
      const request = await this.unseal(queued);
      if (!request) {
        this.ctx.storage.transactionSync(() => {
          this.refuse(
            row.guild_id,
            row.job_id,
            queued,
            "disallowed",
            now,
            "unreachable",
          );
          this.dequeue(row);
        });
        continue;
      }
      if (this.readyAt(host, now, row.key) > now) {
        if (!this.perLink) return;
        skipped++;
        continue;
      }
      const name = this.nameOf(request.url);
      if (
        request.background &&
        this.paused(this.slot("background", host), now)
      ) {
        this.ctx.storage.transactionSync(() => {
          this.refuse(row.guild_id, row.job_id, request, "budget", now);
          this.dequeue(row);
        });
        continue;
      }
      // A kind of page the host refused waits, and so does background reading for a quiet time; the others go on.
      const wait = Math.max(
        this.pause(`kind:${request.page}`)?.until ?? 0,
        request.background ? this.lastSent(host) + BACKGROUND_GAP_MS : 0,
      );
      if (wait > now) {
        this.sql.exec(
          // No longer the budget's hold, if it was one.
          "UPDATE queue SET due_at=?, held=0 WHERE guild_id=? AND key=?",
          wait,
          row.guild_id,
          row.key,
        );
        continue;
      }
      if (this.robotsDue(host, now)) {
        // A per-link host's robots.txt is read because of this server's link: it is charged to this server.
        const payer = this.perLink ? row.guild_id : "*";
        if (
          this.decide(
            payer,
            5,
            !this.perLink,
            this.hostKey(payer, name),
            now,
          ) !== "send"
        ) {
          if (this.sent(leagueDay(now).day) >= this.globalBudget)
            this.holdAll(now);
          else
            this.holdHost(host, now, this.perLink ? row.guild_id : undefined);
          continue;
        }
        await this.fetchRobots(host, now, payer);
        return;
      }
      if (this.rules(host, now) === null) {
        if (!this.perLink) return;
        skipped++;
        continue;
      }
      const refusal = this.refusal(row.guild_id, request, now);
      if (refusal) {
        this.ctx.storage.transactionSync(() => {
          this.refuse(row.guild_id, row.job_id, request, refusal, now);
          this.dequeue(row);
        });
        continue;
      }
      const served = this.ctx.storage.transactionSync(() => {
        if (!this.serveCached(row.guild_id, row.job_id, request, now))
          return false;
        this.dequeue(row);
        return true;
      });
      if (served) continue;
      const leagueWide = source.feed.leagueWide.includes(request.page);
      const decision = this.decide(
        row.guild_id,
        row.cls,
        leagueWide,
        this.hostKey(row.guild_id, name),
        now,
      );
      if (decision === "drop") {
        log("league_budget", { state: "dropped", cls: row.cls });
        this.ctx.storage.transactionSync(() => {
          this.refuse(row.guild_id, row.job_id, request, "budget", now);
          this.dequeue(row);
        });
        continue;
      }
      if (decision === "hold") {
        this.holdRow(row, now);
        continue;
      }
      await this.send(row, request, leagueWide, host, name, now);
      return;
    }
  }

  private holdRow(row: QueueRow, now: number) {
    log("league_budget", { state: "protected-held", cls: row.cls });
    this.sql.exec(
      "UPDATE queue SET due_at=?, held=1 WHERE guild_id=? AND key=?",
      leagueDay(now).endsAt,
      row.guild_id,
      row.key,
    );
  }
  /** The global ceiling is spent: nothing, robots.txt included, is sent before 00:00. */
  private holdAll(now: number) {
    for (const row of this.sql
      .exec<QueueRow>("SELECT * FROM queue WHERE due_at<=?", now)
      .toArray())
      this.holdRow(row, now);
  }

  /** A host's daily count is spent: its waiting requests wait for 00:00. */
  private holdHost(host: string, now: number, guildId?: string) {
    for (const row of this.sql
      .exec<QueueRow>("SELECT * FROM queue WHERE due_at<=?", now)
      .toArray())
      if (
        (!guildId || row.guild_id === guildId) &&
        this.hostOf((JSON.parse(row.request) as QueuedRequest).url) === host
      )
        this.holdRow(row, now);
  }

  private dequeue(row: QueueRow) {
    this.sql.exec(
      "DELETE FROM queue WHERE guild_id=? AND key=? AND job_id=?",
      row.guild_id,
      row.key,
      row.job_id,
    );
  }

  /** One request's cost: the server's budget and the host's daily count. */
  private spend(guildId: string, cls: FeedClass, name: string, now: number) {
    this.charge(guildId, cls, now);
    if (this.hostDay !== undefined && name)
      this.sql.exec(
        "INSERT INTO host_budget(day,host,count) VALUES (?,?,1) ON CONFLICT(day,host) DO UPDATE SET count=count+1",
        leagueDay(now).day,
        this.hostKey(guildId, name),
      );
    // The host's count across every server, kept under its bare name.
    if (
      this.hostDay !== undefined &&
      name &&
      this.hostKey(guildId, name) !== name
    )
      this.sql.exec(
        "INSERT INTO host_budget(day,host,count) VALUES (?,?,1) ON CONFLICT(day,host) DO UPDATE SET count=count+1",
        leagueDay(now).day,
        name,
      );
  }

  /** A redirect hop is a request: it is charged to the server that caused it, or refused when that server's budget is spent. */
  private spendHop(guildId: string, cls: FeedClass, name: string): boolean {
    const now = Date.now();
    if (
      this.decide(guildId, cls, false, this.hostKey(guildId, name), now) !==
      "send"
    )
      return false;
    this.spend(guildId, cls, name, now);
    this.noteSent(this.perLink ? name : "", now);
    return true;
  }

  /** Marks the slot taken and charges the budget before the request leaves, so a restart mid-request keeps the spacing and the count. */
  private claimSlot(
    guildId: string,
    cls: FeedClass,
    host: string,
    name: string,
    now: number,
  ) {
    this.ctx.storage.transactionSync(() => {
      this.kv.put(this.slot("lastSent", host), now);
      this.noteSent(host, now);
      this.spend(guildId, cls, name, now);
      if (guildId !== "*")
        this.sql.exec(
          "INSERT INTO servers(guild_id,served_at) VALUES (?,?) ON CONFLICT(guild_id) DO UPDATE SET served_at=excluded.served_at",
          guildId,
          now,
        );
    });
  }

  /** The queued request with its url opened; null when it does not open. A request that was never sealed is as it is. */
  private async unseal(request: QueuedRequest): Promise<QueuedRequest | null> {
    if (!request.sealed) return request;
    try {
      const raw = Uint8Array.from(atob(request.sealed), (c) => c.charCodeAt(0));
      const url = await openLink(
        linkKeys(this.env)?.keys.get(request.keyId ?? LEGACY_LINK_KEY),
        { iv: raw.slice(0, 12), secret: raw.slice(12) },
        queueAad(request.key),
      );
      if (!url) return null;
      const { sealed: _sealed, ...rest } = request;
      return { ...rest, url };
    } catch {
      return null;
    }
  }

  /** One request and its body, within 30 s. `bytes` is null when the body passes `limit`; `failure` says why a link a person supplies could not be read, `network` that nothing answered. */
  private async get(
    url: string,
    accept: FeedRequest["accept"],
    limit: number,
    conditional: { etag?: string; lastModified?: string } | undefined,
    payer: { guildId: string; cls: FeedClass; robots?: boolean },
  ): Promise<Got> {
    // A link a person supplies is never read without a server to charge: the guard and the budget go together.
    if (this.perLink && !payer?.guildId)
      throw new Error(
        "a calendar link is read only for a server that pays for it",
      );
    const headers = new Headers({
      "User-Agent": USER_AGENT,
      Accept: ACCEPT[accept],
    });
    if (conditional?.etag) headers.set("If-None-Match", conditional.etag);
    if (conditional?.lastModified)
      headers.set("If-Modified-Since", conditional.lastModified);
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 30 * SECOND);
    const unread = (failure: LinkFailure | null, network = false): Got => ({
      response: null,
      bytes: null,
      failure,
      network,
    });
    try {
      const guard = this.perLink ? this.source?.guard : undefined;
      if (!guard || !payer) {
        const response = await fetch(url, {
          headers,
          redirect: "manual",
          signal: abort.signal,
        });
        return {
          response,
          bytes: await readBody(response, limit),
          failure: null,
          network: false,
        };
      }
      // A link a person supplies: lookups, redirects by hand, the size cap and the content check all happen in the guard.
      const host = this.hostOf(url);
      const rules = payer.robots ? null : this.rules(host, Date.now());
      const name = this.nameOf(url);
      const response = await guard.fetch(
        url,
        { headers, signal: abort.signal },
        {
          ...(rules ? { allowPath: (path) => allowed(rules, path) } : {}),
          ...(payer.robots ? { robots: true } : {}),
          hop: () => this.spendHop(payer.guildId, payer.cls, name),
          deny: denyHosts(this.env),
        },
      );
      const bytes = await readBody(response, limit);
      if (!payer.robots && response.status === 200) {
        if (!bytes) return { ...unread("large"), response };
        if (!guard.content(response.headers.get("Content-Type"), bytes))
          return { ...unread("type"), response };
      }
      return { response, bytes, failure: null, network: false };
    } catch (error) {
      // A refusal of the guard is this link's own failure; anything else is the network.
      if (error instanceof Error && error.name === "GuardError")
        return unread(failureOf(String((error as { code?: unknown }).code)));
      return unread(this.perLink ? "unreachable" : null, true);
    } finally {
      clearTimeout(timer);
    }
  }

  /** The redirect target when it is /robots.txt on one of the source's own hosts (the host itself for a per-link source), else null. */
  private robotsRedirect(
    location: string | null,
    from: string,
    hosts: readonly string[],
  ): string | null {
    if (!location) return null;
    try {
      const target = new URL(location, from);
      if (
        target.protocol !== "https:" ||
        target.username ||
        target.password ||
        target.port ||
        target.search ||
        target.pathname !== "/robots.txt" ||
        !hosts.includes(target.hostname.toLowerCase())
      )
        return null;
      return target.href;
    } catch {
      return null;
    }
  }

  /** A server's waiting requests to one host cannot be read: each is told why. */
  private refuseHost(
    guildId: string,
    host: string,
    reason: LinkFailure,
    now: number,
  ) {
    this.ctx.storage.transactionSync(() => {
      for (const row of this.sql
        .exec<QueueRow>("SELECT * FROM queue WHERE guild_id=?", guildId)
        .toArray()) {
        const queued = JSON.parse(row.request) as QueuedRequest;
        if (this.hostOf(queued.url) !== host) continue;
        this.refuse(guildId, row.job_id, queued, "disallowed", now, reason);
        this.dequeue(row);
      }
    });
  }

  private async fetchRobots(
    host: string,
    now: number,
    payer: string,
  ): Promise<void> {
    const source = this.source;
    const url = this.robotsUrl(host);
    if (!source || !url) return;
    this.claimSlot(payer, 5, host, this.nameOf(url), now);
    const previous = this.robotsState(host);
    const hosts = "fixed" in source.hosts ? source.hosts.fixed : [host];
    // A redirect from the bare origin to the league's other host is followed once, a request later, after the spacing.
    const followed = this.kv.get<{ target: string }>(
      this.slot("robotsRedirect", host),
    )?.target;
    this.kv.delete(this.slot("robotsRedirect", host));
    const got = await this.get(followed ?? url, "text", 500_000, undefined, {
      guildId: payer,
      cls: 5,
      robots: true,
    });
    if (got.failure && !got.network) {
      // The guard refused the host (a private answer, a redirect off the host): that server's link cannot be read.
      this.refuseHost(payer, host, got.failure, now);
      return;
    }
    const response = got.response ?? undefined;
    if (
      response &&
      !followed &&
      [301, 302, 303, 307, 308].includes(response.status)
    ) {
      const target = this.robotsRedirect(
        response.headers.get("Location"),
        url,
        hosts,
      );
      if (target) {
        this.kv.put(this.slot("robotsRedirect", host), { target, at: now });
        return;
      }
    }
    const bytes = got.bytes;
    const status = response?.status ?? 0;
    const keep = (failed: boolean): RobotsState => ({
      text: previous?.text ?? null,
      readAt: previous?.readAt ?? 0,
      checkedAt: now,
      failed,
    });
    let state: RobotsState;
    let outcome: string;
    if (response && status === 200 && bytes && !isChallenge(response, bytes)) {
      state = {
        text: new TextDecoder().decode(bytes),
        readAt: now,
        checkedAt: now,
        failed: false,
      };
      outcome = "read";
      this.kv.delete(this.slot("hold", host));
    } else if (
      response &&
      (status === 401 ||
        status === 403 ||
        (status === 200 && isChallenge(response, bytes)))
    ) {
      state = keep(true);
      outcome = "refused";
      this.setHold(host, "refused", DAY, 0);
    } else if (status === 429 || status === 503) {
      state = keep(true);
      outcome = "retry-after";
      this.setHold(
        host,
        "retry-after",
        retryAfter(response?.headers.get("Retry-After") ?? null, now),
        this.hold(host)?.step ?? 0,
      );
    } else if (status >= 400 && status < 500) {
      state = { text: "", readAt: now, checkedAt: now, failed: false };
      outcome = "missing";
      this.kv.delete(this.slot("hold", host));
    } else {
      state = keep(true);
      outcome = "failed";
      this.holdForError(host);
    }
    this.kv.put(this.slot("robots", host), state);
    if (outcome !== "read" && outcome !== "missing")
      log("league_robots", {
        outcome,
        status,
        challenge: !!response && isChallenge(response, bytes),
        lastMinute: this.recent(host, now).length,
      });
  }

  private async send(
    row: QueueRow,
    request: QueuedRequest,
    leagueWide: boolean,
    host: string,
    name: string,
    now: number,
  ): Promise<void> {
    this.claimSlot(leagueWide ? "*" : row.guild_id, row.cls, host, name, now);
    const stored = this.cachedRow(request.key);
    const conditional =
      stored && stored.body !== null
        ? {
            ...(stored.etag ? { etag: stored.etag } : {}),
            ...(stored.last_modified
              ? { lastModified: stored.last_modified }
              : {}),
          }
        : request.conditional;
    const got = await this.get(
      request.url,
      request.accept,
      Math.min(request.maxBytes, BODY_CAP),
      conditional,
      { guildId: row.guild_id, cls: row.cls },
    );
    const response = got.response ?? undefined;
    const bytes = got.bytes;
    const failure = got.failure;
    let status = failure ? 0 : (response?.status ?? 0);
    const answered = status;
    const etag = response?.headers.get("ETag") ?? undefined;
    const lastModified = response?.headers.get("Last-Modified") ?? undefined;
    const challenge = response ? isChallenge(response, bytes) : false;
    const refused = !failure && (challenge || status === 401 || status === 403);
    // A source with fixed hosts stops the kind of page refused. Otherwise background reading stops at a refusal or a
    // request to slow down.
    const stopped =
      refused && !this.perLink
        ? `kind:${request.page}`
        : request.background && (refused || status === 429)
          ? this.slot("background", host)
          : undefined;
    const asked =
      refused && !this.perLink
        ? readRetryAfter(response?.headers.get("Retry-After") ?? null, now)
        : undefined;
    const pauseDays = stopped ? this.stop(stopped, asked) : undefined;
    const said = () => ({
      page: request.page,
      status: answered,
      challenge,
      background: !!request.background,
      lastMinute: this.recent(host, now).length,
      ...(pauseDays ? { pauseDays } : {}),
    });
    if (failure) {
      // A link's own failure (a refusal of the guard, a body that is too large or no calendar) holds nothing for the host.
      // Only a network error does: the host itself did not answer.
      if (got.network) this.holdPage(host, row, "error");
    } else if (refused) {
      status = 403;
      // A refusal of one link is that link's. One kind of page refused is that kind's; a second kind, with nothing
      // served in between, turns away this client and holds the host.
      if (!this.perLink) {
        const other = this.kv.get<string>("refused");
        this.kv.put("refused", request.page);
        if (other && other !== request.page)
          this.setHold(host, "refused", Math.max(DAY, asked ?? 0), 0);
      }
      log("league_refused", said());
    } else if (status === 429 || status === 503) {
      this.holdPage(
        host,
        row,
        "retry-after",
        retryAfter(response?.headers.get("Retry-After") ?? null, now),
      );
    } else if (status === 0 || status >= 500) {
      this.holdPage(host, row, "error");
    } else {
      this.kv.delete(this.slot("hold", host));
      this.kv.delete(`linkhold:${row.key}`);
    }
    if (!refused) {
      if (answered === 429 || (answered === 503 && !request.background))
        log("league_refused", said());
      else if (request.background) log("league_background", said());
    }
    if (status === 200 || status === 304) {
      // Only a page that was read ends what a refusal began.
      this.kv.delete("refused");
      this.kv.delete(`kind:${request.page}`);
      if (request.background) this.kv.delete(this.slot("background", host));
    }
    if (!failure && status === 200 && bytes === null) status = 413;
    this.ctx.storage.transactionSync(() => {
      // A link let go while it was being read leaves nothing behind. A server switched off keeps the row, to be refused.
      if (
        this.perLink &&
        (this.serverScope(row.guild_id) === "off" ||
          !this.sql
            .exec(
              "SELECT 1 FROM queue WHERE guild_id=? AND key=?",
              row.guild_id,
              row.key,
            )
            .toArray().length)
      )
        return;
      this.dequeue(row);
      if (status === 200 && bytes) {
        this.sql.exec(
          "INSERT INTO responses(key,url,status,etag,last_modified,body,body_hash,fetched_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET url=excluded.url,status=excluded.status,etag=excluded.etag,last_modified=excluded.last_modified,body=excluded.body,body_hash=excluded.body_hash,fetched_at=excluded.fetched_at,expires_at=excluded.expires_at",
          request.key,
          this.perLink ? null : request.url,
          200,
          etag ?? null,
          lastModified ?? null,
          bytes.slice().buffer,
          sha256Hex(bytes),
          now,
          now + request.ttlMs,
        );
        if (request.page === "logo") {
          const file = decodeURIComponent(
            new URL(request.url).pathname.split("/").pop() ?? "",
          );
          storeImage(this.sql, this.providerId, file, bytes, etag, now);
        }
      } else if (this.cacheMissing(request.page, status)) {
        this.sql.exec(
          "INSERT INTO responses(key,url,status,etag,last_modified,body,body_hash,fetched_at,expires_at) VALUES (?,?,?,NULL,NULL,NULL,NULL,?,?) ON CONFLICT(key) DO UPDATE SET url=excluded.url,status=excluded.status,etag=NULL,last_modified=NULL,body=NULL,body_hash=NULL,fetched_at=excluded.fetched_at,expires_at=excluded.expires_at",
          request.key,
          this.perLink ? null : request.url,
          status,
          now,
          now + request.ttlMs,
        );
      } else if (status === 304 && stored && stored.body !== null) {
        this.sql.exec(
          "UPDATE responses SET fetched_at=?, expires_at=? WHERE key=?",
          now,
          now + request.ttlMs,
          request.key,
        );
      }
      const servedFromStore =
        (status === 200 && bytes !== null) ||
        (status === 304 && stored !== undefined && stored.body !== null);
      if (servedFromStore && !leagueWide)
        this.sql.exec(
          "UPDATE servers SET synced_at=? WHERE guild_id=? AND synced_at=0",
          now,
          row.guild_id,
        );
      if (servedFromStore) {
        const fresh = this.cachedRow(request.key);
        this.deliveries.enqueue(row.guild_id, row.job_id, {
          key: request.key,
          status: 200,
          fetchedAt: now,
          fromCache: false,
          accept: request.accept,
          cached: true,
          ...(fresh?.etag ? { etag: fresh.etag } : {}),
          ...(fresh?.last_modified
            ? { lastModified: fresh.last_modified }
            : {}),
        });
      } else {
        this.deliveries.enqueue(row.guild_id, row.job_id, {
          key: request.key,
          status,
          fetchedAt: now,
          fromCache: false,
          accept: request.accept,
          ...(failure ? { reason: failure } : {}),
          ...(etag ? { etag } : {}),
          ...(lastModified ? { lastModified } : {}),
        });
      }
      // Reuse the same cached outcome for every server waiting on this page.
      if (servedFromStore || this.cacheMissing(request.page, status)) {
        for (const other of this.sql
          .exec<QueueRow>(
            "SELECT * FROM queue WHERE key=? AND guild_id<>?",
            request.key,
            row.guild_id,
          )
          .toArray()) {
          const otherRequest = JSON.parse(other.request) as QueuedRequest;
          if (this.serveCached(other.guild_id, other.job_id, otherRequest, now))
            this.dequeue(other);
        }
      }
    });
  }

  private prune() {
    const now = Date.now();
    const old = leagueDay(now - 30 * DAY).day;
    this.sql.exec("DELETE FROM responses WHERE fetched_at<?", now - 30 * DAY);
    this.sql.exec("DELETE FROM budget WHERE day<?", old);
    this.sql.exec("DELETE FROM reserves WHERE day<?", old);
    this.clearHold("");
    // A per-link host's state goes when it has gone stale: its rules are ignored after 2 days, its spacing after one.
    for (const [key, state] of this.kv.list<RobotsState>({
      prefix: "robots:",
    }))
      if (now - state.checkedAt >= 2 * DAY) this.kv.delete(key);
    for (const [key, redirect] of this.kv.list<{ at: number }>({
      prefix: "robotsRedirect:",
    }))
      if (now - redirect.at >= 2 * DAY) this.kv.delete(key);
    for (const [key, sentAt] of this.kv.list<number>({ prefix: "lastSent:" }))
      if (now - sentAt >= DAY) this.kv.delete(key);
    for (const [key, sent] of this.kv.list<number[]>({ prefix: "recent:" }))
      if (now - (sent.at(-1) ?? 0) >= MINUTE) this.kv.delete(key);
    for (const prefix of ["hold:", "linkhold:"])
      for (const [key, hold] of this.kv.list<Hold>({ prefix }))
        if (hold.until <= now) this.kv.delete(key);
    this.sql.exec("DELETE FROM host_budget WHERE day<?", old);
  }

  private async arm(): Promise<void> {
    const now = Date.now();
    let next = this.deliveries.nextAttempt() ?? Number.POSITIVE_INFINITY;
    if (this.perLink) {
      // Each host waits for its own spacing and hold, so a request is due when its host is.
      for (const row of this.sql
        .exec<{ key: string; due_at: number; request: string }>(
          "SELECT key, due_at, request FROM queue",
        )
        .toArray()) {
        const host = this.hostOf((JSON.parse(row.request) as FeedRequest).url);
        next = Math.min(
          next,
          Math.max(row.due_at, this.readyAt(host, now, row.key)),
        );
      }
    } else {
      const queued = this.sql
        .exec<{ next: number | null }>("SELECT MIN(due_at) AS next FROM queue")
        .one().next;
      if (queued !== null)
        next = Math.min(next, Math.max(queued, this.readyAt("", now, "")));
    }
    if (next === Number.POSITIVE_INFINITY) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.max(now, next));
  }
}
