import { DurableObject } from "cloudflare:workers";
import { Temporal } from "@js-temporal/polyfill";
import type { Env } from "../env";
import { sha256Hex } from "../sha256";
import { MIN_GAP_MS } from "../team/league/feed";
import { allowed, parseRobots, ROBOTS_AGENT } from "../team/league/robots";
import { adapterOf, packHosts, planPack, refreshOf } from "./adapters";
import type { Credential, Handshake } from "./adapters/types";
import { COOKIE_MAX, cookieJar, type Fetched, fetchSource } from "./fetch";
import { createGamesJob, type FeedJob } from "./jobs/daysmart-games";
import {
  hostCap,
  packBudget,
  packOf,
  rinkKinds,
  rinkSource,
} from "./packs/index";
import {
  addDays,
  dayStart,
  FEED_HORIZON_DAYS,
  localDate,
  mondayOf,
  weekBounds,
} from "./time";
import {
  type Interest,
  type Pack,
  type RinkStatus,
  SESSION_KINDS,
  type Session,
  type SessionGroup,
  type SessionKind,
  type SourceRequest,
  type WeekSnapshot,
} from "./types";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const PRUNE_MS = 14 * DAY;
/** A server's interest counts for this long after its last read. */
const INTEREST_TTL_MS = 14 * DAY;
const REFRESH_MS = 6 * HOUR;
const STALE_MS = 24 * HOUR;
const ROBOTS_TTL_MS = 24 * HOUR;
const BACKOFF_FIRST_MS = 15 * MINUTE;
/** Requests a day for a pack: worst case 70 percent of it, rounded up to a multiple of 50. */
export const RINK_DEFAULT_BUDGET = 450;
const CURSOR_TTL_MS = HOUR;
/** Why a source was not read: its host has no requests left today, or is held for longer than a paged read lasts. */
const HOST_LIMIT = "host limit";
const WINDOW_WEEKS = 8;
/** Redirects a robots.txt read follows, across hosts (RFC 9309). */
const ROBOTS_HOPS = 5;
/** Redirects a handshake follows, on its own host. */
const HANDSHAKE_HOPS = 2;
const HANDSHAKE_HOP_TTL_MS = 10 * MINUTE;
/** Statuses of a data response that mean the session is gone. */
const AUTH_STATUSES = new Set([401, 403, 419, 440]);

/** The adapter a stored or planned id names; throws on an id no system has. */
const adapterFor = (id: string) => {
  const adapter = adapterOf(id);
  if (!adapter) throw new Error(`unknown adapter ${id}`);
  return adapter;
};

type Robots = { text: string; readAt: number };
/** The robots.txt redirect to read next, and the redirects followed so far. */
type RobotsHop = { url: string; hops: number };
/** A session credential with its expiry, under kv `cred:<scope>`. */
type StoredCredential = Credential & { expiresAt: number };
/** The handshake page to read next after a redirect, with the cookies so far; kv `hsNext:<scope>`. */
type HandshakeHop = {
  url: string;
  cookie: string;
  hops: number;
  expiresAt: number;
};
/** What a data request is sent with when its adapter opens a session. */
type Opened = {
  handshake: Handshake;
  scope: string;
  credential: StoredCredential;
};
type Budget = { day: string; sent: number; logged?: boolean };
/** Requests sent to one host on a pack-local day; kv `hostDay:<host>`. */
type HostDay = { day: string; sent: number; logged?: boolean };
type Cursor = {
  request: SourceRequest;
  /** The first page's request, kept once paging moves `request` on: it is the one that defines the range. */
  first?: SourceRequest;
  rinkIds: string[];
  /** Pages already read; their bodies are held under `cpage:` keys. */
  pages?: number;
  from: string;
  to: string;
  startedAt?: number;
  /** The session was refused once and re-opened; a second refusal fails the request. Kept for the cursor's whole life. */
  reauthed?: boolean;
  /** A handshake just succeeded and no page has been sent since; a second one before a page goes out fails the request. */
  shook?: boolean;
};
type Pair = { rinkId: string; kind: SessionKind };
type RinkRow = {
  rink_id: string;
  kind: SessionKind;
  last_success: number | null;
  next_attempt: number;
  failures: number;
  listed_to: string | null;
};
type SessionRow = {
  rink_id: string;
  ref: string;
  starts_at: number;
  ends_at: number;
  surface: string | null;
  locker_rooms: string | null;
  posting: string | null;
  spots_left: number | null;
  spots_capacity: number | null;
  kind: SessionKind;
  name: string | null;
  session_group: SessionGroup | null;
  goalies_left: number | null;
  goalies_capacity: number | null;
};

const BODY_HEADERS = new Set([
  "content-type",
  "content-length",
  "content-encoding",
  "content-language",
  "content-location",
  "transfer-encoding",
]);
/** The headers a request keeps once it has no body. */
const withoutBodyHeaders = (headers: Record<string, string> | undefined) =>
  Object.fromEntries(
    Object.entries(headers ?? {}).filter(
      ([name]) => !BODY_HEADERS.has(name.toLowerCase()),
    ),
  );

const log = (event: string, fields: Record<string, unknown>) =>
  console.warn(JSON.stringify({ event, ...fields }));

/** One per pack, named by pack id: fetches the rinks politely and serves week snapshots. */
export class RinkFeed extends DurableObject<Env> {
  private running: Promise<void> | undefined;
  private readonly games_ = createGamesJob({
    sql: this.ctx.storage.sql,
    kv: this.ctx.storage.kv,
    transaction: (fn) => this.ctx.storage.transactionSync(fn),
    pack: () => this.pack(),
    wake: (pack) => this.wake(pack),
    hostReady: (host) => this.hostReady(host),
    day: (pack, now) => this.budget(pack, now).day,
    range: (pack, now) => this.range(pack, now),
    dropCursor: (key) => this.dropCursor(key),
    log,
  });
  /** Work besides session sources that the feed schedules. */
  private readonly jobs: FeedJob[] = [this.games_];

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS sessions (rink_id TEXT NOT NULL, ref TEXT NOT NULL, starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, surface TEXT, spots_left INTEGER, spots_capacity INTEGER, PRIMARY KEY(rink_id, ref));
      CREATE TABLE IF NOT EXISTS rink_kinds (rink_id TEXT NOT NULL, kind TEXT NOT NULL, last_success INTEGER, last_attempt INTEGER, last_error TEXT, failures INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (rink_id, kind));
      CREATE TABLE IF NOT EXISTS interest (server_id TEXT NOT NULL, rink_id TEXT NOT NULL, seen_at INTEGER NOT NULL, PRIMARY KEY (server_id, rink_id));
      CREATE TABLE IF NOT EXISTS interest_servers (server_id TEXT PRIMARY KEY, seen_at INTEGER NOT NULL, digest TEXT NOT NULL);
    `);
    if (
      !ctx.storage.sql
        .exec<{ name: string }>("PRAGMA table_info(interest_servers)")
        .toArray()
        .some(({ name }) => name === "revision")
    )
      ctx.storage.sql.exec(
        "ALTER TABLE interest_servers ADD COLUMN revision INTEGER NOT NULL DEFAULT 0",
      );
    // Older feeds can lack availability, drop-in or room information.
    const columns = ctx.storage.sql
      .exec<{ name: string }>("PRAGMA table_info(sessions)")
      .toArray()
      .map((c) => c.name);
    for (const [column, type] of [
      ["spots_left", "INTEGER"],
      ["spots_capacity", "INTEGER"],
      ["kind", "TEXT NOT NULL DEFAULT 'stick-puck'"],
      ["name", "TEXT"],
      ["session_group", "TEXT"],
      ["goalies_left", "INTEGER"],
      ["goalies_capacity", "INTEGER"],
      ["locker_rooms", "TEXT"],
      ["posting", "TEXT"],
    ] as const)
      if (!columns.includes(column))
        ctx.storage.sql.exec(
          `ALTER TABLE sessions ADD COLUMN ${column} ${type}`,
        );
    // Tables made before listing horizons lack `listed_to`.
    const kindColumns = ctx.storage.sql
      .exec<{ name: string }>("PRAGMA table_info(rink_kinds)")
      .toArray()
      .map((c) => c.name);
    if (!kindColumns.includes("listed_to"))
      ctx.storage.sql.exec("ALTER TABLE rink_kinds ADD COLUMN listed_to TEXT");
    for (const job of this.jobs) job.migrate();
    // Record each source at the point where its attempt commits, even when
    // the sessions are unchanged or a later failure keeps the old data.
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS fetch_history(id INTEGER PRIMARY KEY, source TEXT, kind TEXT, at INTEGER, failed INTEGER);
      CREATE INDEX IF NOT EXISTS fetch_history_source ON fetch_history(source,kind,id);
    `);
    for (const [table, source, kind] of [
      ["rink_kinds", "rink_id", "NEW.kind"],
      ["game_fetch", "company", "'games'"],
    ]) {
      ctx.storage.sql.exec(`CREATE TRIGGER IF NOT EXISTS log_${table} AFTER UPDATE OF last_attempt ON ${table}
        WHEN NEW.last_attempt IS NOT NULL BEGIN
          INSERT INTO fetch_history(source,kind,at,failed) VALUES(NEW.${source},${kind},NEW.last_attempt,NEW.last_error IS NOT NULL);
          DELETE FROM fetch_history WHERE source=NEW.${source} AND kind=${kind} AND id <=
            (SELECT id FROM fetch_history WHERE source=NEW.${source} AND kind=${kind} ORDER BY id DESC LIMIT 1 OFFSET 20);
        END;`);
    }
    // The per-rink table of earlier versions moves to per (rink, kind); next_attempt 0 makes every group refresh at once.
    ctx.storage.transactionSync(() => {
      const legacy = ctx.storage.sql
        .exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rinks'")
        .toArray();
      if (legacy.length === 0) return;
      ctx.storage.sql.exec(
        "INSERT OR IGNORE INTO rink_kinds (rink_id, kind, last_success, last_attempt, last_error, failures, next_attempt) SELECT id, 'stick-puck', last_success, last_attempt, last_error, failures, 0 FROM rinks",
      );
      ctx.storage.sql.exec("DROP TABLE rinks");
    });
  }

  async fetchHistory() {
    return this.sql
      .exec<{
        id: number;
        source: string;
        kind: string;
        at: number;
        failed: number;
      }>("SELECT id,source,kind,at,failed FROM fetch_history ORDER BY id DESC")
      .toArray();
  }

  private get sql() {
    return this.ctx.storage.sql;
  }
  private get kv() {
    return this.ctx.storage.kv;
  }
  private get on() {
    return this.env.RINK_FETCH === "on";
  }
  private get gap() {
    return MIN_GAP_MS;
  }

  /** The spacing after a request to the host: the constant, or its robots.txt Crawl-delay when longer. */
  private hostGap(host: string) {
    const robots = this.kv.get<Robots>(`robots:${host}`);
    const delay = robots
      ? (parseRobots(robots.text, ROBOTS_AGENT).crawlDelayMs ?? 0)
      : 0;
    return Math.max(this.gap, delay);
  }

  /** When the host may be sent to again: after its spacing and after any Retry-After hold (kv `hold:<host>`). */
  private hostReady(host: string) {
    const hold = this.kv.get<number>(`hold:${host}`);
    if (hold !== undefined && hold <= Date.now())
      this.kv.delete(`hold:${host}`);
    return Math.max(
      (this.kv.get<number>(`sentAt:${host}`) ?? 0) + this.hostGap(host),
      hold ?? 0,
    );
  }

  /** Holds the host after a response with a usable Retry-After; one without keeps only the source's own backoff. */
  private holdHost(url: string, result: Fetched, now: number) {
    if (result.ok || result.holdMs === undefined) return;
    const host = new URL(url).host;
    this.kv.put(
      `hold:${host}`,
      Math.max(this.kv.get<number>(`hold:${host}`) ?? 0, now + result.holdMs),
    );
  }

  /** When the host's daily cap lets it be sent to again: 0 while under the cap, else the next local midnight. Logs a capped host once a day. */
  private hostOpens(pack: Pack, host: string, now: number): number {
    const cap = hostCap(pack, host);
    if (cap === undefined) return 0;
    const day = this.budget(pack, now).day;
    const stored = this.kv.get<HostDay>(`hostDay:${host}`);
    if (stored && stored.day !== day) this.kv.delete(`hostDay:${host}`);
    if (stored?.day !== day || stored.sent < cap) return 0;
    if (!stored.logged) {
      this.kv.put<HostDay>(`hostDay:${host}`, { ...stored, logged: true });
      log("rink_host_capped", { pack: pack.id, host });
    }
    return dayStart(addDays(day, 1), pack.timeZone) * 1000;
  }

  /** Every (rink, kind) the pack lists, in pack order then SESSION_KINDS order. */
  private pairs(pack: Pack): Pair[] {
    return pack.rinks.flatMap((rink) =>
      rinkKinds(rink).map((kind) => ({ rinkId: rink.id, kind })),
    );
  }

  /** Loads the pack; pairs that left it lose their rows and sessions. */
  private pack(): Pack | undefined {
    const pack = packOf(this.ctx.id.name);
    if (pack) {
      const pairs = this.pairs(pack);
      const wanted = new Set(pairs.map((p) => `${p.rinkId}:${p.kind}`));
      for (const p of pairs)
        this.sql.exec(
          "INSERT OR IGNORE INTO rink_kinds (rink_id, kind) VALUES (?, ?)",
          p.rinkId,
          p.kind,
        );
      for (const table of ["rink_kinds", "sessions"])
        for (const row of this.sql
          .exec<{ rink_id: string; kind: string }>(
            `SELECT DISTINCT rink_id, kind FROM ${table}`,
          )
          .toArray())
          if (!wanted.has(`${row.rink_id}:${row.kind}`))
            this.sql.exec(
              `DELETE FROM ${table} WHERE rink_id=? AND kind=?`,
              row.rink_id,
              row.kind,
            );
    }
    return pack;
  }

  /** Records a server's follows: nothing is written while its digest is unchanged and its row is under a day old; a changed digest replaces its rows, and a day-old one only refreshes them. True when the rinks changed. */
  private record(pack: Pack, interest: Interest, now: number): boolean {
    const known = new Set(pack.rinks.map((r) => r.id));
    const rinks = [...new Set(interest.rinks)].filter((id) => known.has(id));
    rinks.sort();
    const digest = sha256Hex(new TextEncoder().encode(JSON.stringify(rinks)));
    const stored = this.sql
      .exec<{ seen_at: number; digest: string; revision: number }>(
        "SELECT seen_at, digest, revision FROM interest_servers WHERE server_id = ?",
        interest.serverId,
      )
      .toArray()[0];
    const revision = interest.revision ?? 0;
    if (stored && revision < stored.revision) return false;
    const changed = stored?.digest !== digest;
    if (!changed && revision === stored?.revision && now - stored.seen_at < DAY)
      return false;
    this.ctx.storage.transactionSync(() => {
      if (changed) {
        this.sql.exec(
          "DELETE FROM interest WHERE server_id = ?",
          interest.serverId,
        );
        for (const id of rinks)
          this.sql.exec(
            "INSERT INTO interest (server_id, rink_id, seen_at) VALUES (?, ?, ?)",
            interest.serverId,
            id,
            now,
          );
      } else
        this.sql.exec(
          "UPDATE interest SET seen_at = ? WHERE server_id = ?",
          now,
          interest.serverId,
        );
      this.sql.exec(
        "INSERT INTO interest_servers (server_id, seen_at, digest, revision) VALUES (?, ?, ?, ?) ON CONFLICT(server_id) DO UPDATE SET seen_at = excluded.seen_at, digest = excluded.digest, revision = excluded.revision",
        interest.serverId,
        now,
        digest,
        revision,
      );
      this.kv.put("registered", true);
    });
    return changed;
  }

  /** The rinks a server follows that have not expired; undefined until any server has told this feed, which fetches everything. A feed whose servers all left or expired wants nothing. */
  private wanted(now: number): ((rinkId: string) => boolean) | undefined {
    if (!this.kv.get("registered")) return undefined;
    const fresh = new Set(
      this.sql
        .exec<{ rink_id: string }>(
          "SELECT DISTINCT rink_id FROM interest WHERE seen_at >= ?",
          now - INTEREST_TTL_MS,
        )
        .toArray()
        .map((row) => row.rink_id),
    );
    return (rinkId) => fresh.has(rinkId);
  }

  /** Deletes expired interest; at most once a day. */
  private pruneInterest(now: number) {
    const prunedAt = this.kv.get<number>("interestPrunedAt");
    if (prunedAt !== undefined && now - prunedAt < DAY) return;
    this.kv.put("interestPrunedAt", now);
    for (const table of ["interest", "interest_servers"])
      this.sql.exec(
        `DELETE FROM ${table} WHERE seen_at < ?`,
        now - INTEREST_TTL_MS,
      );
  }

  async week(from: string, interest?: Interest): Promise<WeekSnapshot> {
    const pack = this.pack();
    if (!pack) throw new Error("unknown pack");
    const { start, end } = weekBounds(from, pack.timeZone);
    const now = Date.now();
    const today = localDate(Math.floor(now / 1000), pack.timeZone);
    const away = Temporal.PlainDate.from(from).since(mondayOf(today)).days;
    if (Math.abs(away) > WINDOW_WEEKS * 7)
      throw new Error(`too far from today: ${from}`);
    const followed = interest ? new Set(interest.rinks) : undefined;
    // Newly wanted rinks are fetched without waiting for the alarm that was set before they were; the wake honours the spacing, the caps and the budget like any other.
    const widened = interest ? this.record(pack, interest, now) : false;
    const fetched =
      from <= this.range(pack, now).to &&
      end > Math.floor((now - PRUNE_MS) / 1000);
    const sessions: Session[] = this.sql
      .exec<SessionRow>(
        "SELECT * FROM sessions WHERE starts_at>=? AND starts_at<? ORDER BY starts_at, rink_id, ref",
        start,
        end,
      )
      .toArray()
      .filter((row) => !followed || followed.has(row.rink_id))
      .map((row) => ({
        rinkId: row.rink_id,
        ref: row.ref,
        kind: row.kind,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
        ...(row.surface === null ? {} : { surface: row.surface }),
        ...(row.locker_rooms && { lockerRooms: row.locker_rooms }),
        ...(row.posting && {
          posting: JSON.parse(row.posting) as Session["posting"],
        }),
        ...(row.spots_left === null
          ? {}
          : {
              spots: {
                left: row.spots_left,
                ...(row.spots_capacity === null
                  ? {}
                  : { capacity: row.spots_capacity }),
              },
            }),
        ...(row.goalies_left === null
          ? {}
          : {
              goalies: {
                left: row.goalies_left,
                ...(row.goalies_capacity === null
                  ? {}
                  : { capacity: row.goalies_capacity }),
              },
            }),
        ...(row.name === null ? {} : { name: row.name }),
        ...(row.session_group === null ? {} : { group: row.session_group }),
      }));
    const rows = new Map(
      this.sql
        .exec<RinkRow>(
          "SELECT rink_id, kind, last_success, next_attempt, listed_to FROM rink_kinds",
        )
        .toArray()
        .map((row) => [`${row.rink_id}:${row.kind}`, row]),
    );
    const rinks: RinkStatus[] = this.pairs(pack)
      .filter(({ rinkId }) => !followed || followed.has(rinkId))
      .map(({ rinkId, kind }) => {
        const row = rows.get(`${rinkId}:${kind}`);
        const fetchedAt = fetched ? (row?.last_success ?? null) : null;
        // A rink followed again after a while holds old sessions: it reads as stale until its refetch lands, once its pair is overdue by more than its own refresh period.
        const rink = pack.rinks.find((r) => r.id === rinkId);
        const source = rink && rinkSource(rink, kind);
        const overdue =
          row !== undefined &&
          row.next_attempt > 0 &&
          now - row.next_attempt >
            (source ? refreshOf(pack, source) : REFRESH_MS);
        return {
          id: rinkId,
          kind,
          fetchedAt,
          stale: fetchedAt !== null && (now - fetchedAt > STALE_MS || overdue),
          ...(row?.listed_to ? { listedTo: row.listed_to } : {}),
        };
      });
    const version = sha256Hex(
      new TextEncoder().encode(
        JSON.stringify([
          sessions.map((s) => [
            s.rinkId,
            s.ref,
            s.startsAt,
            s.endsAt,
            s.surface ?? null,
            s.spots ? [s.spots.left, s.spots.capacity ?? null] : null,
            s.kind,
            s.name ?? null,
            s.group ?? null,
            s.goalies ? [s.goalies.left, s.goalies.capacity ?? null] : null,
            ...(s.lockerRooms ? [s.lockerRooms] : []),
            ...(s.posting ? [s.posting] : []),
          ]),
          rinks.map((r) => [
            r.id,
            r.kind,
            r.fetchedAt !== null,
            r.stale,
            ...(r.listedTo === undefined ? [] : [r.listedTo]),
          ]),
        ]),
      ),
    );
    if (this.on && (widened || (await this.ctx.storage.getAlarm()) === null))
      await this.arm(pack);
    return { from, sessions, rinks, version };
  }

  private async wake(pack: Pack) {
    if (this.on) await this.arm(pack);
  }

  games(query: Parameters<typeof this.games_.games>[0]) {
    return this.games_.games(query);
  }

  gamesStatus(query: Parameters<typeof this.games_.gamesStatus>[0]) {
    return this.games_.gamesStatus(query);
  }

  registerTeam(query: Parameters<typeof this.games_.registerTeam>[0]) {
    return this.games_.registerTeam(query);
  }

  /** A server's records are deleted: nothing about it stays here. */
  forgetServer(serverId: string) {
    if (!serverId) throw new Error("Invalid server.");
    this.ctx.storage.transactionSync(() => {
      for (const table of ["interest", "interest_servers", "game_teams"])
        this.sql.exec(`DELETE FROM ${table} WHERE server_id=?`, serverId);
      // A name looked up for it is shared by everybody who asked.
      this.sql.exec(
        "UPDATE team_lookups SET server_id='' WHERE server_id=?",
        serverId,
      );
    });
  }

  unregisterTeam(query: Parameters<typeof this.games_.unregisterTeam>[0]) {
    return this.games_.unregisterTeam(query);
  }

  rinkEvents(query: Parameters<typeof this.games_.rinkEvents>[0]) {
    return this.games_.rinkEvents(query);
  }

  async alarm(): Promise<void> {
    if (!this.running)
      this.running = this.pass().finally(() => {
        this.running = undefined;
      });
    await this.running;
  }

  private async pass(): Promise<void> {
    if (!this.on) return;
    const pack = this.pack();
    if (!pack) return;
    const now = Date.now();
    const before = this.lastSent();
    try {
      this.pruneSession(pack, now);
      this.pruneInterest(now);
      if (!this.spent(pack, now) && before + this.gap <= now)
        await this.step(pack, now);
      this.sql.exec(
        "DELETE FROM sessions WHERE ends_at<?",
        Math.floor((now - PRUNE_MS) / 1000),
      );
      for (const job of this.jobs) job.prune(now);
    } finally {
      await this.arm(pack, this.lastSent() === before ? now + this.gap : 0);
    }
  }

  /** Deletes credentials of scopes, and robots.txt redirects, holds, spacing and daily counts of hosts, no source of the pack uses; at most once an hour. */
  private pruneSession(pack: Pack, now: number) {
    const prunedAt = this.kv.get<number>("prunedAt");
    if (prunedAt !== undefined && now - prunedAt < HOUR) return;
    this.kv.put("prunedAt", now);
    const scopes = new Set<string>();
    try {
      for (const request of planPack(pack, this.range(pack, now))) {
        const scope = adapterOf(request.adapter)?.handshake?.scope(request);
        if (scope !== undefined) scopes.add(scope);
      }
    } catch {
      // A plan that cannot be read fails on its own turn; nothing is pruned from a partial list.
      return;
    }
    const hosts = new Set(
      [...packHosts(pack).values()].flatMap((set) => [...set]),
    );
    for (const [key] of [...this.kv.list({ prefix: "cred:" })])
      if (!scopes.has(key.slice("cred:".length))) this.kv.delete(key);
    for (const prefix of ["robotsRedirect:", "hold:", "hostDay:", "sentAt:"])
      for (const [key] of [...this.kv.list({ prefix })])
        if (!hosts.has(key.slice(prefix.length))) this.kv.delete(key);
  }

  private lastSent() {
    return this.kv.get<number>("lastSent") ?? 0;
  }

  private range(pack: Pack, now: number) {
    const from = localDate(Math.floor(now / 1000), pack.timeZone);
    return { from, to: addDays(from, FEED_HORIZON_DAYS) };
  }

  private budget(pack: Pack, now: number): Budget {
    const day = localDate(Math.floor(now / 1000), pack.timeZone);
    const stored = this.kv.get<Budget>("budget");
    return stored?.day === day ? stored : { day, sent: 0 };
  }

  private spent(pack: Pack, now: number): boolean {
    const budget = this.budget(pack, now);
    const limit = packBudget(pack, this.env.RINK_DAILY_BUDGET);
    if (budget.sent < limit) return false;
    if (!budget.logged) {
      this.kv.put("budget", { ...budget, logged: true });
      log("rink_budget_exhausted", { pack: pack.id });
    }
    return true;
  }

  /** Counts a request against the day and the spacing before it is sent. */
  private count(pack: Pack, now: number, host: string) {
    const budget = this.budget(pack, now);
    this.kv.put("budget", { ...budget, sent: budget.sent + 1 });
    this.kv.put("lastSent", now);
    this.kv.put(`sentAt:${host}`, now);
    const stored = this.kv.get<HostDay>(`hostDay:${host}`);
    this.kv.put<HostDay>(
      `hostDay:${host}`,
      stored?.day === budget.day
        ? { ...stored, sent: stored.sent + 1 }
        : { day: budget.day, sent: 1 },
    );
  }

  /** The (rink, kind) pairs a request covers. */
  private covered(pack: Pack, request: SourceRequest): Pair[] {
    const kinds = request.kinds ?? ["stick-puck"];
    return request.rinkIds.flatMap((rinkId) => {
      const rink = pack.rinks.find((r) => r.id === rinkId);
      return SESSION_KINDS.filter(
        (kind) => kinds.includes(kind) && rink && rinkSource(rink, kind),
      ).map((kind) => ({ rinkId, kind }));
    });
  }

  private dropCursor(key: string) {
    this.kv.delete(`cursor:${key}`);
    for (const page of [...this.kv.list({ prefix: `cpage:${key}:` })].map(
      ([name]) => name,
    ))
      this.kv.delete(page);
  }

  /** The pending paging cursor; one older than an hour, for a rink that left the pack, or missing its held pages is dropped so its request restarts at page 1. */
  private cursor(pack: Pack, now: number): Cursor | undefined {
    for (const [key, cursor] of [
      ...this.kv.list<Cursor>({ prefix: "cursor:" }),
    ]) {
      const pages = cursor.pages ?? 0;
      if (
        now - (cursor.startedAt ?? 0) <= CURSOR_TTL_MS &&
        adapterOf(cursor.request.adapter) !== undefined &&
        cursor.rinkIds.every((id) => pack.rinks.some((r) => r.id === id)) &&
        (pages === 0 ||
          this.kv.get(`cpage:${cursor.request.key}:${pages - 1}`) !== undefined)
      )
        return cursor;
      this.dropCursor(key.slice("cursor:".length));
    }
    return undefined;
  }

  /** Each request group with `due`, when its earliest wanted (rink, kind) came due, and `at`, the earliest time it can be sent: also after its host's spacing and hold, and not before the day its host's cap is spent. */
  private groups(pack: Pack, now: number) {
    const wanted = this.wanted(now);
    const sessions = planPack(
      pack,
      this.range(pack, now),
      wanted && ((rinkId) => wanted(rinkId)),
    ).map((group) => {
      const due = Math.min(
        ...this.covered(pack, group).map((p) => this.row(p).next_attempt),
      );
      const host = new URL(group.url).host;
      return {
        group,
        due,
        at: Math.max(
          due,
          this.hostReady(host),
          this.hostOpens(pack, host, now),
        ),
      };
    });
    const jobs = this.jobs
      .flatMap((job) => job.due(pack, now))
      .map(({ group, at }) => ({
        group,
        due: at,
        at: Math.max(at, this.hostOpens(pack, new URL(group.url).host, now)),
      }));
    return [...sessions, ...jobs];
  }

  /** Whether a request may go out now (a failure lands on `owner`, the data request a handshake page belongs to): its host is one of its rinks' hosts and ends with the adapter's domain, and robots.txt for it is read and allows it. "stop" after a robots.txt read; "skip" after a refusal. */
  private async gate(
    pack: Pack,
    request: SourceRequest,
    due: SourceRequest[],
    now: number,
    owner: SourceRequest = request,
  ): Promise<"go" | "skip" | "stop"> {
    const url = new URL(request.url);
    const adapter = adapterFor(request.adapter);
    const known = packHosts(pack).get(adapter.id)?.has(url.host);
    const domain = adapter.domains.some(
      (d) => url.host === d || url.host.endsWith(`.${d}`),
    );
    if (!known || !domain) {
      this.failRequest(pack, owner, "host", undefined, now);
      return "skip";
    }
    const robots = this.kv.get<Robots>(`robots:${url.host}`);
    if (!robots || now - robots.readAt > ROBOTS_TTL_MS) {
      await this.readRobots(pack, url, due, now);
      return "stop";
    }
    if (
      !allowed(
        parseRobots(robots.text, ROBOTS_AGENT),
        url.pathname + url.search,
      )
    ) {
      this.failRequest(pack, owner, "robots", undefined, now);
      return "skip";
    }
    return "go";
  }

  /** A pending cursor that cannot continue: its host is capped for the day, or on a hold that outlasts the cursor. */
  private stalled(pack: Pack, cursor: Cursor, now: number): boolean {
    const host = new URL(cursor.request.url).host;
    return (
      this.hostOpens(pack, host, now) > 0 ||
      this.hostReady(host) > (cursor.startedAt ?? now) + CURSOR_TTL_MS
    );
  }

  /** Whether a source that pages cannot get its first page, with the handshake and robots read it needs first, inside what is left of its host's cap today. */
  private noRoom(pack: Pack, group: SourceRequest, now: number): boolean {
    const adapter = adapterOf(group.adapter);
    if (!adapter?.next || this.jobs.some((job) => job.owns(group)))
      return false;
    const host = new URL(group.url).host;
    const cap = hostCap(pack, host);
    if (cap === undefined) return false;
    const stored = this.kv.get<HostDay>(`hostDay:${host}`);
    const left =
      cap - (stored?.day === this.budget(pack, now).day ? stored.sent : 0);
    const robots = this.kv.get<Robots>(`robots:${host}`);
    let needed = 1;
    if (!robots || now - robots.readAt > ROBOTS_TTL_MS) needed += 1;
    try {
      const scope = adapter.handshake?.scope(group);
      if (scope !== undefined && !this.credential(scope, now)) needed += 1;
    } catch {
      // An unreadable request fails on its own turn.
    }
    return left < needed;
  }

  /** Fails a source that cannot be started today, and keeps it from being tried again before its host opens. */
  private deferToOpening(pack: Pack, group: SourceRequest, now: number) {
    this.failRequest(pack, group, HOST_LIMIT, undefined, now);
    const opens =
      dayStart(addDays(this.budget(pack, now).day, 1), pack.timeZone) * 1000;
    for (const { rinkId, kind } of this.covered(pack, group))
      this.sql.exec(
        "UPDATE rink_kinds SET next_attempt=MAX(next_attempt, ?) WHERE rink_id=? AND kind=?",
        opens,
        rinkId,
        kind,
      );
  }

  /** At most one request: a pending cursor, else the first due group. */
  private async step(pack: Pack, now: number): Promise<void> {
    const pending = this.cursor(pack, now);
    if (pending && this.stalled(pack, pending, now)) {
      // A cursor that cannot continue never holds up the other hosts: it fails like any source and the due groups carry on.
      this.dropCursor(pending.request.key);
      this.failRequest(pack, pending.request, HOST_LIMIT, undefined, now);
    } else if (pending) {
      const verdict = await this.gate(
        pack,
        pending.request,
        [pending.request],
        now,
      );
      // A robots.txt read that left no fresh copy drops the cursor, so it restarts at page 1 instead of asking again.
      if (
        verdict === "skip" ||
        (verdict === "stop" &&
          this.kv.get<Robots>(`robots:${new URL(pending.request.url).host}`)
            ?.readAt !== now)
      )
        this.dropCursor(pending.request.key);
      if (verdict !== "go") return;
      return this.proceed(pack, pending, [pending.request], now);
    }
    const range = this.range(pack, now);
    // Oldest due first; Array.sort is stable, so ties keep plan order.
    const due = this.groups(pack, now)
      .filter(({ at }) => at <= now)
      .sort((a, b) => a.due - b.due)
      .map(({ group }) => group);
    for (const group of due) {
      if (this.noRoom(pack, group, now)) {
        this.deferToOpening(pack, group, now);
        continue;
      }
      const verdict = await this.gate(pack, group, due, now);
      if (verdict === "stop") return;
      if (verdict === "skip") continue;
      return this.proceed(
        pack,
        {
          request: group,
          rinkIds: group.rinkIds,
          startedAt: now,
          ...range,
        },
        due,
        now,
      );
    }
  }

  /** The stored credential of a scope while it is fresh; an expired one is deleted. */
  private credential(scope: string, now: number): StoredCredential | undefined {
    const stored = this.kv.get<StoredCredential>(`cred:${scope}`);
    if (stored && stored.expiresAt > now) return stored;
    if (stored) this.kv.delete(`cred:${scope}`);
    return undefined;
  }

  /** The request's data step, or the handshake step that comes first when its adapter opens a session and no fresh credential is stored. */
  private async proceed(
    pack: Pack,
    cursor: Cursor,
    due: SourceRequest[],
    now: number,
  ): Promise<void> {
    const handshake = adapterFor(cursor.request.adapter).handshake;
    if (!handshake) return this.send(pack, cursor, now);
    let scope: string;
    try {
      scope = handshake.scope(cursor.request);
    } catch {
      this.dropCursor(cursor.request.key);
      return this.failRequest(
        pack,
        cursor.request,
        "unreadable",
        undefined,
        now,
      );
    }
    const credential = this.credential(scope, now);
    if (!credential) {
      if (cursor.shook) {
        this.dropCursor(cursor.request.key);
        return this.failRequest(
          pack,
          cursor.request,
          "session expired",
          undefined,
          now,
        );
      }
      return this.shake(pack, cursor, handshake, scope, due, now);
    }
    return this.send(pack, cursor, now, { handshake, scope, credential });
  }

  /** One handshake request: the page that opens the session, or the next hop of its redirects. Stores the credential; a failure fails the data request with "session <reason>". */
  private async shake(
    pack: Pack,
    cursor: Cursor,
    handshake: Handshake,
    scope: string,
    due: SourceRequest[],
    now: number,
  ): Promise<void> {
    const fail = (reason: string, retryAfterMs?: number) => {
      this.kv.delete(`hsNext:${scope}`);
      this.dropCursor(cursor.request.key);
      this.failRequest(pack, cursor.request, reason, retryAfterMs, now);
    };
    const failed = (reason: string, retryAfterMs?: number) =>
      fail(`session ${reason}`, retryAfterMs);
    const hop = this.kv.get<HandshakeHop>(`hsNext:${scope}`);
    if (hop && hop.expiresAt <= now) return failed("redirect");
    let page: SourceRequest;
    try {
      page = handshake.request(cursor.request);
    } catch {
      return failed("unreadable");
    }
    // A hop is a plain GET of the redirect target: no body, the first request's headers and the cookies so far.
    const { body: _body, ...plain } = page;
    const request: SourceRequest = hop
      ? {
          ...plain,
          method: "GET",
          url: hop.url,
          headers: { ...withoutBodyHeaders(page.headers), cookie: hop.cookie },
        }
      : page;
    if (new URL(request.url).host !== new URL(cursor.request.url).host)
      return fail("host");
    const verdict = await this.gate(pack, request, due, now, cursor.request);
    if (
      verdict === "skip" ||
      (verdict === "stop" &&
        this.kv.get<Robots>(`robots:${new URL(request.url).host}`)?.readAt !==
          now)
    )
      this.dropCursor(cursor.request.key);
    if (verdict !== "go") return;
    const url = new URL(request.url);
    this.count(pack, now, url.host);
    const result = await fetchSource({
      ...request,
      credentialed: hop !== undefined,
    });
    this.holdHost(request.url, result, now);
    const cookie = cookieJar(hop?.cookie ?? "", result.setCookie ?? [], now);
    if (!result.ok) {
      if (result.location && (result.status ?? 0) < 400) {
        const target = this.redirectTarget(url, result.location);
        const hops = (hop?.hops ?? 0) + 1;
        if (!target || hops > HANDSHAKE_HOPS || cookie.length > COOKIE_MAX)
          return failed("redirect");
        this.kv.put<HandshakeHop>(`hsNext:${scope}`, {
          url: target,
          cookie,
          hops,
          expiresAt: now + HANDSHAKE_HOP_TTL_MS,
        });
        return;
      }
      return failed(result.reason, result.retryAfterMs);
    }
    let token: string | null;
    try {
      token = handshake.read({
        status: 200,
        setCookie: result.setCookie ?? [],
        body: result.body,
      }).token;
    } catch {
      return failed("unreadable");
    }
    if (cookie.length > COOKIE_MAX) return failed("unreadable");
    this.kv.delete(`hsNext:${scope}`);
    this.kv.put<StoredCredential>(`cred:${scope}`, {
      cookie,
      token,
      at: now,
      expiresAt: now + handshake.ttlMs,
    });
    this.kv.put<Cursor>(`cursor:${cursor.request.key}`, {
      ...cursor,
      shook: true,
    });
  }

  private row({ rinkId, kind }: Pair): RinkRow {
    return this.sql
      .exec<RinkRow>(
        "SELECT * FROM rink_kinds WHERE rink_id=? AND kind=?",
        rinkId,
        kind,
      )
      .one();
  }

  private async readRobots(
    pack: Pack,
    url: URL,
    due: SourceRequest[],
    now: number,
  ): Promise<void> {
    const stored = this.kv.get<RobotsHop>(`robotsRedirect:${url.host}`);
    const followed = typeof stored === "object" ? stored : undefined;
    this.kv.delete(`robotsRedirect:${url.host}`);
    const block = () =>
      this.kv.put<Robots>(`robots:${url.host}`, {
        text: "User-agent: *\nDisallow: /\n",
        readAt: now,
      });
    // Pending redirects may predate the current pack and its approved hosts.
    const from = followed
      ? this.redirectTarget(url, followed.url, pack)
      : `${url.origin}/robots.txt`;
    if (!from) return block();
    // Each hop counts and spaces against the host it asks, whichever host the gated request is for.
    this.count(pack, now, new URL(from).host);
    const result = await fetchSource({
      method: "GET",
      url: from,
      maxBytes: 500_000,
    });
    this.holdHost(from, result, now);
    if (result.ok) {
      this.kv.put<Robots>(`robots:${url.host}`, {
        text: result.body,
        readAt: now,
      });
      return;
    }
    if (result.location) {
      // A redirect to anything but a robots.txt (a front page) means the host has no file: unavailable, allowed (RFC 9309).
      if (this.leavesRobots(new URL(from), result.location)) {
        this.kv.put<Robots>(`robots:${url.host}`, { text: "", readAt: now });
        return;
      }
      const target = this.redirectTarget(new URL(from), result.location, pack);
      const hops = (followed?.hops ?? 0) + 1;
      if (target && hops <= ROBOTS_HOPS) {
        this.kv.put<RobotsHop>(`robotsRedirect:${url.host}`, {
          url: target,
          hops,
        });
        return;
      }
      // A non-https redirect, a loop or more than five hops blocks the host until the next robots check.
      return block();
    }
    const status = Number(/^status (\d+)$/.exec(result.reason)?.[1]);
    if (status >= 400 && status < 500 && status !== 429) {
      this.kv.put<Robots>(`robots:${url.host}`, { text: "", readAt: now });
      return;
    }
    for (const group of due)
      if (new URL(group.url).host === url.host)
        this.failRequest(
          pack,
          group,
          "robots unavailable",
          result.retryAfterMs,
          now,
        );
  }

  /** Whether a redirect leads to a parseable URL that does not name a robots.txt, wherever the host keeps it. */
  private leavesRobots(url: URL, location: string): boolean {
    try {
      return !/(^|\/)robots\.txt\/?$/i.test(new URL(location, url).pathname);
    } catch {
      return false;
    }
  }

  /** Data stays on its origin. A robots file can also live on another host declared by this pack. */
  private redirectTarget(
    url: URL,
    location: string,
    pack?: Pack,
  ): string | null {
    try {
      const target = new URL(location, url);
      return target.protocol === "https:" &&
        !target.port &&
        (target.host === url.host ||
          (pack &&
            [...packHosts(pack).values()].some((hosts) =>
              hosts.has(target.host),
            ))) &&
        !target.username &&
        !target.password
        ? target.href
        : null;
    } catch {
      return null;
    }
  }

  private async send(
    pack: Pack,
    cursor: Cursor,
    now: number,
    opened?: Opened,
  ): Promise<void> {
    const key = cursor.request.key;
    const unreadable = () => {
      this.dropCursor(key);
      this.failRequest(pack, cursor.request, "unreadable", undefined, now);
    };
    const pairs = this.covered(pack, cursor.request);
    let outgoing: Parameters<typeof fetchSource>[0];
    try {
      outgoing = opened
        ? {
            ...opened.handshake.apply(cursor.request, opened.credential),
            credentialed: true,
          }
        : cursor.request;
    } catch {
      return unreadable();
    }
    this.count(pack, now, new URL(cursor.request.url).host);
    const job = this.jobs.find((j) => j.owns(cursor.request));
    job?.sent(pack, cursor.request, now);
    const held = cursor.pages ?? 0;
    const result = await fetchSource(outgoing);
    this.holdHost(cursor.request.url, result, now);
    if (opened) {
      let refused: boolean;
      try {
        refused = result.ok
          ? opened.handshake.expired?.(result.body) === true
          : result.status !== undefined &&
            (AUTH_STATUSES.has(result.status) ||
              (result.status >= 300 && result.status < 400));
      } catch {
        return unreadable();
      }
      if (refused) {
        this.kv.delete(`cred:${opened.scope}`);
        // The first refusal re-opens the session and retries this page; the second is the normal failure.
        if (!cursor.reauthed) {
          const { shook: _shook, ...rest } = cursor;
          this.kv.put<Cursor>(`cursor:${key}`, { ...rest, reauthed: true });
          return;
        }
        this.dropCursor(key);
        return this.failRequest(
          pack,
          cursor.request,
          "session expired",
          undefined,
          now,
        );
      }
      const cookie = cookieJar(
        opened.credential.cookie,
        result.setCookie ?? [],
        now,
      );
      if (cookie.length > COOKIE_MAX) {
        this.kv.delete(`cred:${opened.scope}`);
        return unreadable();
      }
      if (cookie !== opened.credential.cookie)
        this.kv.put<StoredCredential>(`cred:${opened.scope}`, {
          ...opened.credential,
          cookie,
        });
    }
    if (!result.ok) {
      this.dropCursor(key);
      return this.failRequest(
        pack,
        cursor.request,
        result.reason,
        result.retryAfterMs,
        now,
      );
    }
    try {
      if (job && !job.paged(cursor.request)) {
        job.done(pack, cursor.request, cursor, result.body, now);
        return;
      }
      const rinks = pack.rinks.filter((r) => cursor.rinkIds.includes(r.id));
      const adapter = adapterFor(cursor.request.adapter);
      const next = adapter.next?.(cursor.request, result.body) ?? null;
      if (next) {
        if (held + 1 >= (adapter.maxPages ?? 1))
          throw new Error("too many pages");
        // UTF-8 bytes, so the stored value is bounded by the request's byte cap.
        const bytes = new TextEncoder().encode(result.body);
        if (bytes.byteLength > cursor.request.maxBytes)
          throw new Error("page too large");
        this.kv.put(`cpage:${key}:${held}`, bytes);
        const { shook: _shook, ...rest } = cursor;
        this.kv.put<Cursor>(`cursor:${key}`, {
          ...rest,
          request: next,
          first: cursor.first ?? cursor.request,
          pages: held + 1,
        });
        return;
      }
      const bodies = Array.from({ length: held }, (_, page) =>
        new TextDecoder().decode(
          this.kv.get<Uint8Array>(`cpage:${key}:${page}`),
        ),
      );
      bodies.push(result.body);
      const body =
        bodies.length > 1 && adapter.merge
          ? adapter.merge(bodies)
          : result.body;
      if (job) {
        job.done(pack, cursor.request, cursor, body, now);
        return;
      }
      const sessions = adapter.parse(
        rinks,
        body,
        pack,
        cursor.request.kinds ?? ["stick-puck"],
      );
      this.store(
        pack,
        cursor,
        pairs,
        sessions,
        adapter,
        body,
        result.headers,
        now,
      );
    } catch {
      this.dropCursor(key);
      this.failRequest(pack, cursor.request, "unreadable", undefined, now);
    }
  }

  private failRequest(
    pack: Pack,
    request: SourceRequest,
    reason: string,
    retryAfterMs: number | undefined,
    now: number,
  ) {
    const wait = (failures: number) =>
      Math.max(
        retryAfterMs ?? 0,
        Math.min(REFRESH_MS, BACKOFF_FIRST_MS * 2 ** (failures - 1)),
      );
    const job = this.jobs.find((j) => j.owns(request));
    if (job) return job.failed(pack, request, reason, wait, now);
    this.fail(pack, this.covered(pack, request), reason, retryAfterMs, now);
  }

  private store(
    pack: Pack,
    cursor: Cursor,
    pairs: Pair[],
    sessions: Session[],
    adapter: ReturnType<typeof adapterFor>,
    body: string,
    headers: Headers,
    now: number,
  ) {
    const lo = dayStart(cursor.from, pack.timeZone);
    const hi = dayStart(addDays(cursor.to, 1), pack.timeZone);
    const today = localDate(Math.floor(now / 1000), pack.timeZone);
    const declared =
      adapter.listsDays !== undefined || adapter.listedThrough !== undefined;
    const through =
      adapter.listedThrough?.(body, cursor.first ?? cursor.request, headers) ??
      null;
    this.ctx.storage.transactionSync(() => {
      for (const { rinkId, kind } of pairs) {
        // A rolling window can shrink without withdrawing rows beyond its new horizon.
        const reach = [
          cursor.to,
          adapter.listsDays === undefined
            ? cursor.to
            : addDays(today, adapter.listsDays - 1),
          through ?? cursor.to,
        ].sort()[0] as string;
        const returned = sessions
          .filter((s) => s.rinkId === rinkId && s.kind === kind)
          .map((s) => localDate(s.startsAt, pack.timeZone))
          .filter((d) => d <= cursor.to)
          .sort()
          .at(-1);
        // A session it returned is listed.
        const listedTo = returned && returned > reach ? returned : reach;
        const listedHi =
          declared && !adapter.replacesRange
            ? dayStart(addDays(listedTo, 1), pack.timeZone)
            : hi;
        this.sql.exec(
          "DELETE FROM sessions WHERE rink_id=? AND kind=? AND starts_at>=? AND starts_at<?",
          rinkId,
          kind,
          lo,
          listedHi,
        );
        const rink = pack.rinks.find((r) => r.id === rinkId);
        const source = rink && rinkSource(rink, kind);
        const refresh = source ? refreshOf(pack, source) : REFRESH_MS;
        this.sql.exec(
          "UPDATE rink_kinds SET last_success=?, last_attempt=?, failures=0, next_attempt=?, last_error=NULL, listed_to=? WHERE rink_id=? AND kind=?",
          now,
          now,
          now + refresh,
          declared ? listedTo : null,
          rinkId,
          kind,
        );
      }
      for (const s of sessions)
        if (s.startsAt >= lo && s.startsAt < hi)
          this.sql.exec(
            "INSERT OR REPLACE INTO sessions (rink_id, ref, starts_at, ends_at, surface, spots_left, spots_capacity, kind, name, session_group, goalies_left, goalies_capacity, locker_rooms, posting) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            s.rinkId,
            s.ref,
            s.startsAt,
            s.endsAt,
            s.surface ?? null,
            s.spots?.left ?? null,
            s.spots?.capacity ?? null,
            s.kind,
            s.name ?? null,
            s.group ?? null,
            s.goalies?.left ?? null,
            s.goalies?.capacity ?? null,
            s.lockerRooms ?? null,
            s.posting ? JSON.stringify(s.posting) : null,
          );
      this.dropCursor(cursor.request.key);
    });
  }

  /** Keeps the rows; the next try waits 15 min, doubling to 6 h, or the source's Retry-After. A spots source waits at least its 1 hour, so failures never make it busier than success. */
  private fail(
    pack: Pack,
    pairs: Pair[],
    reason: string,
    retryAfterMs: number | undefined,
    now: number,
  ) {
    for (const pair of pairs) {
      const failures = this.row(pair).failures + 1;
      const rink = pack.rinks.find((r) => r.id === pair.rinkId);
      const source = rink && rinkSource(rink, pair.kind);
      const floor =
        source && adapterFor(source.adapter).reportsSpots
          ? adapterFor(source.adapter).refreshMs.spots
          : 0;
      const wait = Math.max(
        retryAfterMs ?? 0,
        floor,
        Math.min(REFRESH_MS, BACKOFF_FIRST_MS * 2 ** (failures - 1)),
      );
      this.sql.exec(
        "UPDATE rink_kinds SET last_attempt=?, last_error=?, failures=?, next_attempt=? WHERE rink_id=? AND kind=?",
        now,
        reason,
        failures,
        now + wait,
        pair.rinkId,
        pair.kind,
      );
    }
    log("rink_source_failed", {
      pack: pack.id,
      rinks: [...new Set(pairs.map((p) => p.rinkId))],
      reason,
    });
  }

  /** Wakes at the earliest request that can be sent. `floor` is the soonest it may wake when the pass sent nothing. */
  private async arm(pack: Pack, floor = 0): Promise<void> {
    const now = Date.now();
    const turn = this.lastSent() + this.gap;
    let at = turn;
    try {
      const pending = this.cursor(pack, now);
      if (pending && !this.stalled(pack, pending, now)) {
        const host = new URL(pending.request.url).host;
        at = Math.max(
          turn,
          this.hostReady(host),
          this.hostOpens(pack, host, now),
        );
      } else
        at = Math.max(
          turn,
          Math.min(...this.groups(pack, now).map((entry) => entry.at)),
        );
    } catch {
      // A planning failure must not leave the object without an alarm.
      at = Math.max(turn, now + BACKOFF_FIRST_MS);
    }
    if (!Number.isFinite(at)) at = now + REFRESH_MS;
    if (this.spent(pack, now))
      at = Math.max(
        at,
        dayStart(addDays(this.budget(pack, now).day, 1), pack.timeZone) * 1000,
      );
    const when = Math.max(now, at, floor);
    this.kv.put("alarmAt", when);
    await this.ctx.storage.setAlarm(when);
  }
}
