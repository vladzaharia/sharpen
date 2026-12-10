import { DurableObject } from "cloudflare:workers";
import { Temporal } from "@js-temporal/polyfill";
import pkg from "../../../package.json";
import type { Env } from "../../env";
import { CANONICAL_ORIGIN } from "../../origin";
import {
  binaryString,
  IMAGES_SCHEMA,
  type ImageMime,
  readImage,
  storeImage,
} from "./images.ts";
import type { FeedRequest, FeedResponse, PageKind, Scope } from "./provider.ts";
import {
  allowed,
  normalizePath,
  parseRobots,
  type RobotsRules,
} from "./robots.ts";
import { neverFetched } from "./sources/khl/khl.ts";
import { sourceOff } from "./sources.ts";
import { sha256Hex } from "./util.ts";

/** Every outbound league request goes through this object, one per provider host (5.1, 5.4). */

export type FeedClass = 0 | 1 | 2 | 3 | 4 | 5;
export type QueuedRequest = FeedRequest & { cls: FeedClass };
export type FeedStatus = {
  day: string;
  fetch: Scope;
  server: { sent: number; reserve: number; budget: number };
  all: { sent: number; reserve: number; budget: number };
  hold: { until: number; reason: HoldReason } | null;
  /** Protected requests waiting for 00:00 league time. */
  paused: boolean;
  /** Page kinds robots.txt disallows. */
  disallowed: PageKind[];
  robotsReadAt: number | null;
};
type HoldReason = "refused" | "retry-after" | "error";
type Hold = { until: number; reason: HoldReason; step: number };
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
type Stored = Omit<FeedResponse, "body"> & {
  accept: FeedRequest["accept"];
  cached?: boolean;
};
type Provider = {
  origin: string;
  hosts: string[];
  neverFetched(url: string): boolean;
  /** Full-scope pages by URL, so a request cannot claim schedule scope for them. */
  fullPage(path: string): PageKind | null;
  /** One path per page kind, to report what robots.txt disallows. */
  samples: Partial<Record<PageKind, string>>;
};

export const LEAGUE_ZONE = "America/Los_Angeles";
export const USER_AGENT = `SharpenBot/${pkg.version} (+${CANONICAL_ORIGIN}/bot)`;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
export const MIN_GAP_MS = 10 * SECOND;
const BODY_CAP = 1_000_000;
/** Class ceilings for classes 0 to 4, as a share of the budget (5.1 rule 8). */
export const CLASS_CEILING = [0.6, 0.7, 0.8, 0.85, 0.9] as const;
export const DEFAULT_DAILY_BUDGET = 150;
export const DEFAULT_GLOBAL_BUDGET = 2000;
const BACKFILL_PER_DAY = 40;
const SYNC_NOW_CACHE_MS = 10 * MINUTE;
/** Game sheet pages: a 404 or 410 means "not published yet", and is shared across servers like a page for its TTL. */
const SHEET_PAGES = new Set<PageKind>(["summary", "scoresheet", "team-stats"]);
const NOT_PUBLISHED = new Set([404, 410]);
const SUSPENSIONS_EVERY_MS = HOUR;
const DELIVERY_ATTEMPTS = 12;
const LEAGUE_WIDE = new Set<PageKind>([
  "robots",
  "ticker",
  "suspensions",
  "rules-file",
  "restricted",
]);
const SCHEDULE_PAGES = new Set<PageKind>([
  "robots",
  "schedule",
  "ticker",
  "logo",
  "rules-file",
]);
const SCOPES: Scope[] = ["off", "schedule", "full"];
const BINARY = new Set<FeedRequest["accept"]>(["image", "pdf"]);
const ACCEPT: Record<FeedRequest["accept"], string> = {
  csv: "text/csv, text/plain;q=0.9, */*;q=0.1",
  json: "application/json, */*;q=0.1",
  html: "text/html, */*;q=0.1",
  text: "text/plain, */*;q=0.1",
  image: "image/png, image/jpeg, image/gif, */*;q=0.1",
  pdf: "application/pdf, */*;q=0.1",
};

export const PROVIDERS: Record<string, Provider> = {
  khl: {
    origin: "https://krakenhockeyleague.com",
    hosts: ["krakenhockeyleague.com", "www.krakenhockeyleague.com"],
    neverFetched,
    fullPage(path) {
      if (/^\/team\/\d+\/roster/.test(path)) return "roster";
      if (/^\/game\/\d+\/preview/.test(path)) return "preview";
      if (/^\/game\/\d+\/team-stats/.test(path)) return "team-stats";
      if (/^\/game\/\d+/.test(path)) return "summary";
      if (/^\/scoresheet/.test(path)) return "scoresheet";
      if (/^\/suspensions/.test(path)) return "suspensions";
      if (/^\/player-restricted-list/.test(path)) return "restricted";
      if (/^\/player\//.test(path)) return "player-home";
      if (/^\/team\//.test(path)) return "roster";
      return null;
    },
    samples: {
      schedule: "/hlm/schedule_export.asp?season=1&team=1",
      ticker: "/hlm/ticker_api.php",
      logo: "/hockey/images/teamlogos100/logo.png",
      roster: "/team/1/roster/?season=1",
      preview: "/game/1/preview",
      summary: "/game/1/summary",
      scoresheet: "/scoresheet-complete/1",
      "team-stats": "/game/1/team-stats",
      suspensions: "/suspensions/?page=1",
      "player-home": "/player/1/home/?team=1&season=1",
      restricted: "/player-restricted-list",
    },
  },
};

const PAGE_KINDS = new Set<PageKind>([
  "robots",
  "schedule",
  "ticker",
  "logo",
  "rules-file",
  "roster",
  "preview",
  "summary",
  "scoresheet",
  "team-stats",
  "suspensions",
  "player-home",
  "restricted",
]);

/** The league-time day (America/Los_Angeles) of an instant, and when it ends. */
export function leagueDay(now: number): { day: string; endsAt: number } {
  const date = Temporal.Instant.fromEpochMilliseconds(now)
    .toZonedDateTimeISO(LEAGUE_ZONE)
    .toPlainDate();
  return {
    day: date.toString(),
    endsAt: date.add({ days: 1 }).toZonedDateTime({ timeZone: LEAGUE_ZONE })
      .epochMilliseconds,
  };
}

export const budgetValue = (value: unknown, fallback: number) => {
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 ? number : fallback;
};

/** Seconds or an HTTP date; 15 minutes when absent or unreadable. */
export function retryAfter(value: string | null, now: number): number {
  if (value !== null && value.trim() !== "") {
    const seconds = Number(value);
    if (Number.isFinite(seconds) && seconds >= 0)
      return Math.min(seconds * SECOND, 7 * DAY);
    const date = Date.parse(value);
    if (Number.isFinite(date))
      return Math.min(Math.max(0, date - now), 7 * DAY);
  }
  return 15 * MINUTE;
}

export async function readBody(
  response: Response,
  limit: number,
): Promise<Uint8Array | null> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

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

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS queue (guild_id TEXT NOT NULL, key TEXT NOT NULL, job_id TEXT NOT NULL, request TEXT NOT NULL, cls INTEGER NOT NULL, due_at INTEGER NOT NULL, enqueued_at INTEGER NOT NULL, held INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(guild_id, key));
      CREATE TABLE IF NOT EXISTS responses (key TEXT PRIMARY KEY, url TEXT NOT NULL, status INTEGER NOT NULL, etag TEXT, last_modified TEXT, body BLOB, body_hash TEXT, fetched_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS deliveries (guild_id TEXT NOT NULL, job_id TEXT NOT NULL, key TEXT NOT NULL, response TEXT NOT NULL, next_attempt INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(guild_id, job_id, key));
      CREATE TABLE IF NOT EXISTS budget (day TEXT NOT NULL, guild_id TEXT NOT NULL, cls INTEGER NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(day, guild_id, cls));
      CREATE TABLE IF NOT EXISTS reserves (day TEXT NOT NULL, guild_id TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(day, guild_id));
      CREATE TABLE IF NOT EXISTS servers (guild_id TEXT PRIMARY KEY, scope TEXT NOT NULL DEFAULT 'full', served_at INTEGER NOT NULL DEFAULT 0);
      ${IMAGES_SCHEMA};
    `);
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
  private get provider(): Provider | undefined {
    return PROVIDERS[this.providerId];
  }
  /** The global kill switch, `LEAGUE_FETCH`. */
  private get fetchScope(): Scope {
    if (sourceOff(this.env, this.providerId)) return "off";
    const value = String(this.env.LEAGUE_FETCH ?? "full");
    return (SCOPES as string[]).includes(value) ? (value as Scope) : "off";
  }
  private get dailyBudget() {
    return budgetValue(this.env.LEAGUE_DAILY_BUDGET, DEFAULT_DAILY_BUDGET);
  }
  private get globalBudget() {
    return budgetValue(this.env.LEAGUE_GLOBAL_BUDGET, DEFAULT_GLOBAL_BUDGET);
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
      !PAGE_KINDS.has(request.page) ||
      !Object.hasOwn(ACCEPT, request.accept) ||
      ![0, 1, 2, 3, 4, 5].includes(request.cls)
    )
      throw new Error("Invalid league request.");
    const now = Date.now();
    this.ctx.storage.transactionSync(() => {
      if (scope && SCOPES.includes(scope)) this.setScope(guildId, scope);
      const refusal = this.refusal(guildId, request, now);
      if (refusal) {
        this.refuse(guildId, jobId, request, refusal, now);
        return;
      }
      if (this.serveCached(guildId, jobId, request, now)) return;
      this.sql.exec(
        "INSERT INTO queue(guild_id,key,job_id,request,cls,due_at,enqueued_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(guild_id,key) DO UPDATE SET job_id=excluded.job_id,request=excluded.request,cls=MAX(queue.cls,excluded.cls)",
        guildId,
        request.key,
        jobId,
        JSON.stringify(request),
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
      count,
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
        this.sql.exec(
          "DELETE FROM deliveries WHERE guild_id=? AND key=?",
          guildId,
          key,
        );
      }
    });
    await this.arm();
  }

  /** A server's fetch scope changed; its queued requests are checked against it before sending. */
  async scope(guildId: string, scope: Scope): Promise<void> {
    if (!SCOPES.includes(scope)) throw new Error("Invalid scope.");
    this.setScope(guildId, scope);
    await this.arm();
  }

  /** The day's counts, any host hold and the page kinds robots.txt disallows, for the League page. */
  async status(guildId: string): Promise<FeedStatus> {
    const now = Date.now();
    const { day } = leagueDay(now);
    const hold = this.hold();
    const robots = this.rules(now);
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
        ? (Object.entries(this.provider?.samples ?? {}) as [PageKind, string][])
            .filter(([, path]) => !allowed(robots, path))
            .map(([kind]) => kind)
        : [],
      robotsReadAt: this.robotsState()?.readAt || null,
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
    await this.deliver();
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

  /** The path and query when the URL is on this provider's host and may ever be fetched; null otherwise. */
  private target(url: string): string | null {
    const provider = this.provider;
    if (!provider) return null;
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (
      parsed.protocol !== "https:" ||
      parsed.username ||
      parsed.password ||
      parsed.port ||
      !provider.hosts.includes(parsed.hostname.toLowerCase()) ||
      parsed.pathname.includes("\\") ||
      url.includes("\\")
    )
      return null;
    const path = normalizePath(parsed.pathname).replace(/\/{2,}/g, "/");
    if (
      /(^|\/)\.\.?(\/|$)/.test(path) ||
      provider.neverFetched(`${provider.origin}${path}`) ||
      provider.neverFetched(parsed.href) ||
      path === "/sites/print"
    )
      return null;
    return `${parsed.pathname}${parsed.search}`;
  }

  private pageOf(request: FeedRequest, path: string): PageKind {
    return (
      this.provider?.fullPage(normalizePath(path.split("?")[0] ?? "")) ??
      request.page
    );
  }

  /** Why a request may not be sent now, or null. Never-fetched paths, other hosts, the effective scope and robots.txt. */
  private refusal(
    guildId: string,
    request: FeedRequest,
    now: number,
  ): FeedResponse["refused"] | null {
    const path = this.target(request.url);
    if (path === null) return "disallowed";
    const global = this.fetchScope;
    const server = this.serverScope(guildId);
    const effective =
      SCOPES[Math.min(SCOPES.indexOf(global), SCOPES.indexOf(server))] ?? "off";
    const page = this.pageOf(request, path);
    if (
      effective === "off" ||
      (effective === "schedule" && !SCHEDULE_PAGES.has(page))
    )
      return "scope";
    const robots = this.rules(now);
    if (robots && !allowed(robots, path)) return "disallowed";
    return null;
  }

  private refuse(
    guildId: string,
    jobId: string,
    request: FeedRequest,
    refused: NonNullable<FeedResponse["refused"]>,
    now: number,
  ) {
    this.enqueueDelivery(guildId, jobId, {
      key: request.key,
      status: 0,
      fetchedAt: now,
      fromCache: false,
      refused,
      accept: request.accept,
    });
  }

  private cachedRow(key: string): ResponseRow | undefined {
    return this.sql
      .exec<ResponseRow>(
        "SELECT key,status,etag,last_modified,body,fetched_at FROM responses WHERE key=?",
        key,
      )
      .toArray()[0];
  }

  /** Serves a fresh copy: within the request's TTL, a Sync Now only from a copy under 10 minutes old, and the suspensions page at most once an hour whatever asks. */
  private serveCached(
    guildId: string,
    jobId: string,
    request: FeedRequest,
    now: number,
  ): boolean {
    const row = this.cachedRow(request.key);
    const missing =
      row && SHEET_PAGES.has(request.page) && NOT_PUBLISHED.has(row.status);
    if (!row || (!missing && (row.status !== 200 || row.body === null)))
      return false;
    const age = now - row.fetched_at;
    const fresh =
      (request.page === "suspensions" && age < SUSPENSIONS_EVERY_MS) ||
      (request.bypassTtl ? age < SYNC_NOW_CACHE_MS : age < request.ttlMs);
    if (!fresh) return false;
    // A game sheet not published yet is shared like a page: the next server for the hour is told so, not sent.
    if (missing) {
      this.enqueueDelivery(guildId, jobId, {
        key: request.key,
        status: row.status,
        fetchedAt: row.fetched_at,
        fromCache: true,
        accept: request.accept,
      });
      return true;
    }
    this.enqueueDelivery(guildId, jobId, {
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

  private enqueueDelivery(guildId: string, jobId: string, response: Stored) {
    this.sql.exec(
      "INSERT OR REPLACE INTO deliveries(guild_id,job_id,key,response,next_attempt,attempts) VALUES (?,?,?,?,?,0)",
      guildId,
      jobId,
      response.key,
      JSON.stringify(response),
      Date.now(),
    );
  }

  private hold(): Hold | undefined {
    return this.kv.get<Hold>("hold");
  }
  private setHold(reason: HoldReason, ms: number, step: number) {
    this.kv.put("hold", { until: Date.now() + ms, reason, step });
  }
  /** Other 5xx and network errors: 1 minute, doubling to 1 hour. */
  private holdForError() {
    const step = (this.hold()?.step ?? 0) + 1;
    this.setHold("error", Math.min(HOUR, MINUTE * 2 ** (step - 1)), step);
  }
  private clearHold() {
    const hold = this.hold();
    if (hold && hold.until <= Date.now()) this.kv.delete("hold");
  }

  private robotsState(): RobotsState | undefined {
    return this.kv.get<RobotsState>("robots");
  }
  /** The rules in force: the last copy, kept for 24 h past its re-read time when re-reads fail; null when there is none. */
  private rules(now: number): RobotsRules | null {
    const state = this.robotsState();
    if (!state || state.text === null) return null;
    if (now - state.readAt >= 2 * DAY) return null;
    return parseRobots(state.text);
  }
  /** Read before the first request and every 24 h; after a failed re-read, retried at most hourly while the old copy still serves. */
  private robotsDue(now: number): boolean {
    const state = this.robotsState();
    if (!state || state.text === null) return true;
    if (now - state.readAt < DAY) return false;
    if (!state.failed || this.rules(now) === null) return true;
    return now - state.checkedAt >= HOUR;
  }
  private gap(now: number): number {
    return Math.max(MIN_GAP_MS, this.rules(now)?.crawlDelayMs ?? 0);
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
  private reserved(day: string, guildId?: string): number {
    return this.sql
      .exec<{ n: number }>(
        `SELECT COALESCE(SUM(count),0) AS n FROM reserves WHERE day=?${guildId ? " AND guild_id=?" : ""}`,
        day,
        ...(guildId ? [guildId] : []),
      )
      .one().n;
  }

  /** Classes 0 to 4 are sent while sent + reserve stays below their ceiling, for the server and globally; class 5 is sent to 100 % and then held to 00:00 (5.1 rule 8). */
  private decide(
    guildId: string,
    cls: FeedClass,
    leagueWide: boolean,
    now: number,
  ): "send" | "drop" | "hold" {
    const { day } = leagueDay(now);
    const all = this.sent(day);
    const server = leagueWide ? 0 : this.sent(day, guildId);
    if (cls === 5) {
      if (all >= this.globalBudget) return "hold";
      if (!leagueWide && server >= this.dailyBudget) return "hold";
      return "send";
    }
    const ceiling = CLASS_CEILING[cls];
    if (all + this.reserved(day) >= this.globalBudget * ceiling) return "drop";
    if (leagueWide) return "send";
    if (server + this.reserved(day, guildId) >= this.dailyBudget * ceiling)
      return "drop";
    if (cls === 0 && this.sent(day, guildId, 0) >= BACKFILL_PER_DAY)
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

  /** Sends at most one request: robots.txt when it is due, else the highest class, the least recently served server, the oldest. */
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
    const hold = this.hold();
    if (hold && hold.until > now) return;
    if (now < (this.kv.get<number>("lastSent") ?? 0) + this.gap(now)) return;
    for (let i = 0; i < 500; i++) {
      const row = this.sql
        .exec<QueueRow>(
          "SELECT q.* FROM queue q LEFT JOIN servers s ON s.guild_id=q.guild_id WHERE q.due_at<=? ORDER BY q.cls DESC, COALESCE(s.served_at,0) ASC, q.enqueued_at ASC LIMIT 1",
          now,
        )
        .toArray()[0];
      if (!row) return;
      if (this.robotsDue(now)) {
        if (this.decide("*", 5, true, now) !== "send") {
          this.holdAll(now);
          return;
        }
        await this.fetchRobots(now);
        return;
      }
      if (this.rules(now) === null) return;
      const request = JSON.parse(row.request) as QueuedRequest;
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
      const leagueWide = LEAGUE_WIDE.has(request.page);
      const decision = this.decide(row.guild_id, row.cls, leagueWide, now);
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
      await this.send(row, request, leagueWide, now);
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

  private dequeue(row: QueueRow) {
    this.sql.exec(
      "DELETE FROM queue WHERE guild_id=? AND key=? AND job_id=?",
      row.guild_id,
      row.key,
      row.job_id,
    );
  }

  /** Marks the slot taken and charges the budget before the request leaves, so a restart mid-request keeps the spacing and the count. */
  private claimSlot(guildId: string, cls: FeedClass, now: number) {
    this.ctx.storage.transactionSync(() => {
      this.kv.put("lastSent", now);
      this.charge(guildId, cls, now);
      if (guildId !== "*")
        this.sql.exec(
          "INSERT INTO servers(guild_id,served_at) VALUES (?,?) ON CONFLICT(guild_id) DO UPDATE SET served_at=excluded.served_at",
          guildId,
          now,
        );
    });
  }

  /** One request and its body, within 30 s; null on a network error or a timeout. `bytes` is null when the body passes `limit`. */
  private async get(
    url: string,
    accept: FeedRequest["accept"],
    limit: number,
    conditional?: { etag?: string; lastModified?: string },
  ): Promise<{ response: Response; bytes: Uint8Array | null } | null> {
    const headers = new Headers({
      "User-Agent": USER_AGENT,
      Accept: ACCEPT[accept],
    });
    if (conditional?.etag) headers.set("If-None-Match", conditional.etag);
    if (conditional?.lastModified)
      headers.set("If-Modified-Since", conditional.lastModified);
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 30 * SECOND);
    try {
      const response = await fetch(url, {
        headers,
        redirect: "manual",
        signal: abort.signal,
      });
      return { response, bytes: await readBody(response, limit) };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** The redirect target when it is /robots.txt on one of the league's own hosts, else null. */
  private robotsRedirect(
    location: string | null,
    provider: { origin: string; hosts: string[] },
  ): string | null {
    if (!location) return null;
    try {
      const target = new URL(location, provider.origin);
      if (
        target.protocol !== "https:" ||
        target.username ||
        target.password ||
        target.port ||
        target.search ||
        target.pathname !== "/robots.txt" ||
        !provider.hosts.includes(target.hostname.toLowerCase())
      )
        return null;
      return target.href;
    } catch {
      return null;
    }
  }

  private async fetchRobots(now: number): Promise<void> {
    const provider = this.provider;
    if (!provider) return;
    this.claimSlot("*", 5, now);
    const previous = this.robotsState();
    // A redirect from the bare origin to the league's other host is followed once, a request later, after the spacing.
    const followed = this.kv.get<string>("robotsRedirect");
    this.kv.delete("robotsRedirect");
    const got = await this.get(
      followed ?? `${provider.origin}/robots.txt`,
      "text",
      500_000,
    );
    const response = got?.response;
    if (
      response &&
      !followed &&
      [301, 302, 303, 307, 308].includes(response.status)
    ) {
      const target = this.robotsRedirect(
        response.headers.get("Location"),
        provider,
      );
      if (target) {
        this.kv.put("robotsRedirect", target);
        return;
      }
    }
    const bytes = got?.bytes ?? null;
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
      this.kv.delete("hold");
    } else if (
      response &&
      (status === 401 ||
        status === 403 ||
        (status === 200 && isChallenge(response, bytes)))
    ) {
      state = keep(true);
      outcome = "refused";
      this.setHold("refused", DAY, 0);
    } else if (status === 429 || status === 503) {
      state = keep(true);
      outcome = "retry-after";
      this.setHold(
        "retry-after",
        retryAfter(response?.headers.get("Retry-After") ?? null, now),
        this.hold()?.step ?? 0,
      );
    } else if (status >= 400 && status < 500) {
      state = { text: "", readAt: now, checkedAt: now, failed: false };
      outcome = "missing";
      this.kv.delete("hold");
    } else {
      state = keep(true);
      outcome = "failed";
      this.holdForError();
    }
    this.kv.put("robots", state);
    if (outcome !== "read" && outcome !== "missing")
      log("league_robots", { outcome, status });
  }

  private async send(
    row: QueueRow,
    request: QueuedRequest,
    leagueWide: boolean,
    now: number,
  ): Promise<void> {
    this.claimSlot(leagueWide ? "*" : row.guild_id, row.cls, now);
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
    );
    const response = got?.response;
    const bytes = got?.bytes ?? null;
    let status = response?.status ?? 0;
    const etag = response?.headers.get("ETag") ?? undefined;
    const lastModified = response?.headers.get("Last-Modified") ?? undefined;
    const challenge = response ? isChallenge(response, bytes) : false;
    if (challenge || status === 401 || status === 403) {
      status = 403;
      this.setHold("refused", DAY, 0);
      log("league_refused", { page: request.page });
    } else if (status === 429 || status === 503) {
      this.setHold(
        "retry-after",
        retryAfter(response?.headers.get("Retry-After") ?? null, now),
        this.hold()?.step ?? 0,
      );
    } else if (status === 0 || status >= 500) {
      this.holdForError();
    } else {
      this.kv.delete("hold");
    }
    if (status === 200 && bytes === null) status = 413;
    this.ctx.storage.transactionSync(() => {
      this.dequeue(row);
      if (status === 200 && bytes) {
        this.sql.exec(
          "INSERT INTO responses(key,url,status,etag,last_modified,body,body_hash,fetched_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET url=excluded.url,status=excluded.status,etag=excluded.etag,last_modified=excluded.last_modified,body=excluded.body,body_hash=excluded.body_hash,fetched_at=excluded.fetched_at,expires_at=excluded.expires_at",
          request.key,
          request.url,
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
      } else if (SHEET_PAGES.has(request.page) && NOT_PUBLISHED.has(status)) {
        this.sql.exec(
          "INSERT INTO responses(key,url,status,etag,last_modified,body,body_hash,fetched_at,expires_at) VALUES (?,?,?,NULL,NULL,NULL,NULL,?,?) ON CONFLICT(key) DO UPDATE SET url=excluded.url,status=excluded.status,etag=NULL,last_modified=NULL,body=NULL,body_hash=NULL,fetched_at=excluded.fetched_at,expires_at=excluded.expires_at",
          request.key,
          request.url,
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
      if (servedFromStore) {
        const fresh = this.cachedRow(request.key);
        this.enqueueDelivery(row.guild_id, row.job_id, {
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
        // Every other server waiting for the same page is served by this copy.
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
      } else {
        this.enqueueDelivery(row.guild_id, row.job_id, {
          key: request.key,
          status,
          fetchedAt: now,
          fromCache: false,
          accept: request.accept,
          ...(etag ? { etag } : {}),
          ...(lastModified ? { lastModified } : {}),
        });
        // Every other server waiting for the same missing page is told so from the stored answer.
        if (SHEET_PAGES.has(request.page) && NOT_PUBLISHED.has(status))
          for (const other of this.sql
            .exec<QueueRow>(
              "SELECT * FROM queue WHERE key=? AND guild_id<>?",
              request.key,
              row.guild_id,
            )
            .toArray()) {
            const otherRequest = JSON.parse(other.request) as QueuedRequest;
            if (
              this.serveCached(other.guild_id, other.job_id, otherRequest, now)
            )
              this.dequeue(other);
          }
      }
    });
  }

  private response(stored: Stored): FeedResponse {
    const { accept, cached, ...meta } = stored;
    let body = "";
    if (cached) {
      const row = this.cachedRow(stored.key);
      if (row?.body) {
        const bytes = new Uint8Array(row.body);
        body = BINARY.has(accept)
          ? binaryString(bytes)
          : new TextDecoder().decode(bytes);
      }
    }
    return { ...meta, body };
  }

  /** Hands responses to each server's Workshop, with backoff; a Workshop that keeps failing loses the response after 12 attempts. */
  private async deliver(): Promise<void> {
    const due = this.sql
      .exec<{
        rowid: number;
        guild_id: string;
        job_id: string;
        response: string;
        attempts: number;
      }>(
        "SELECT rowid, guild_id, job_id, response, attempts FROM deliveries WHERE next_attempt<=? ORDER BY next_attempt LIMIT 25",
        Date.now(),
      )
      .toArray();
    for (const row of due) {
      try {
        const applied = await this.env.WORKSHOPS.getByName(
          row.guild_id,
        ).leagueResponse(
          row.job_id,
          this.response(JSON.parse(row.response) as Stored),
        );
        if (!applied) throw new Error("Not applied");
        this.sql.exec("DELETE FROM deliveries WHERE rowid=?", row.rowid);
      } catch {
        const attempts = row.attempts + 1;
        if (attempts >= DELIVERY_ATTEMPTS) {
          console.error(
            JSON.stringify({ event: "league_delivery_dropped", attempts }),
          );
          this.sql.exec("DELETE FROM deliveries WHERE rowid=?", row.rowid);
          continue;
        }
        console.warn(
          JSON.stringify({ event: "league_delivery_retry", attempt: attempts }),
        );
        this.sql.exec(
          "UPDATE deliveries SET attempts=?, next_attempt=? WHERE rowid=?",
          attempts,
          Date.now() + Math.min(HOUR, MINUTE * 2 ** (attempts - 1)),
          row.rowid,
        );
      }
    }
  }

  private prune() {
    const now = Date.now();
    const old = leagueDay(now - 30 * DAY).day;
    this.sql.exec("DELETE FROM responses WHERE fetched_at<?", now - 30 * DAY);
    this.sql.exec("DELETE FROM budget WHERE day<?", old);
    this.sql.exec("DELETE FROM reserves WHERE day<?", old);
    this.clearHold();
  }

  private async arm(): Promise<void> {
    const now = Date.now();
    const delivery = this.sql
      .exec<{ next: number | null }>(
        "SELECT MIN(next_attempt) AS next FROM deliveries",
      )
      .one().next;
    const queued = this.sql
      .exec<{ next: number | null }>("SELECT MIN(due_at) AS next FROM queue")
      .one().next;
    let next = delivery ?? Number.POSITIVE_INFINITY;
    if (queued !== null) {
      const hold = this.hold();
      next = Math.min(
        next,
        Math.max(
          queued,
          (this.kv.get<number>("lastSent") ?? 0) + this.gap(now),
          hold?.until ?? 0,
        ),
      );
    }
    if (next === Number.POSITIVE_INFINITY) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.max(now, next));
  }
}
