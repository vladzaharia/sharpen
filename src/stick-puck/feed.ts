import { DurableObject } from "cloudflare:workers";
import { Temporal } from "@js-temporal/polyfill";
import type { Env } from "../env";
import { budgetValue, MIN_GAP_MS } from "../team/league/feed";
import { allowed, parseRobots, ROBOTS_AGENT } from "../team/league/robots";
import { sha256Hex } from "../team/league/util";
import { ADAPTERS, planPack } from "./adapters";
import {
  type FoundTeam,
  type FoundTeams,
  gamesRequest,
  parseGames,
  parseTeams,
  teamsRequest,
} from "./adapters/daysmart";
import { fetchSource } from "./fetch";
import { packOf, rinkKinds, rinkSource } from "./packs/index";
import {
  addDays,
  FEED_HORIZON_DAYS,
  localDate,
  mondayOf,
  weekBounds,
} from "./time";
import {
  type GamesLookup,
  type Pack,
  type RinkEvent,
  type RinkStatus,
  SESSION_KINDS,
  type Session,
  type SessionGroup,
  type SessionKind,
  type SourceConfig,
  type SourceRequest,
  type TeamCandidate,
  type WeekSnapshot,
} from "./types";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const PRUNE_MS = 14 * DAY;
const REFRESH_MS = 6 * HOUR;
/** League games and team searches wait at least an hour, as a source with spots does. */
const SPOTS_REFRESH_MS = HOUR;
const STALE_MS = 24 * HOUR;
const ROBOTS_TTL_MS = 24 * HOUR;
const BACKOFF_FIRST_MS = 15 * MINUTE;
/** Requests a day for a pack: worst case 70 percent of it, rounded up to a multiple of 50. */
export const RINK_DEFAULT_BUDGET = 450;
const DEFAULT_BUDGET = RINK_DEFAULT_BUDGET;
/** Team searches a day for a pack, inside the daily limit. */
const LOOKUP_DAILY = 20;
const LOOKUP_MAX_FAILURES = 5;
const LOOKUP_ABANDON_MS = 7 * DAY;
const LOOKUPS_PER_SERVER = 3;
const LOOKUPS_PER_PACK = 10;
const CURSOR_TTL_MS = HOUR;
const WINDOW_WEEKS = 8;
const LOOKUP_TTL_MS = DAY;
const LOOKUP_PRUNE_MS = 7 * DAY;

/** How long a source waits before it is asked again, from its adapter. */
const refreshOf = (source: SourceConfig) => {
  const adapter = ADAPTERS[source.adapter];
  return adapter.reportsSpots
    ? adapter.refreshMs.spots
    : adapter.refreshMs.plain;
};

type Robots = { text: string; readAt: number };
type Budget = { day: string; sent: number; logged?: boolean };
type Cursor = {
  request: SourceRequest;
  rinkIds: string[];
  /** Pages already read; their bodies are held under `cpage:` keys. */
  pages?: number;
  from: string;
  to: string;
  startedAt?: number;
};
type Pair = { rinkId: string; kind: SessionKind };
type RinkRow = {
  rink_id: string;
  kind: SessionKind;
  last_success: number | null;
  next_attempt: number;
  failures: number;
};
type GameRow = {
  id: string;
  starts_at: number;
  ends_at: number;
  rink: string;
  rink_id: string | null;
  sheet: string;
  home_id: number | null;
  home_name: string | null;
  home_locker: string | null;
  away_id: number | null;
  away_name: string | null;
  away_locker: string | null;
  changed_at: number;
  fetched_at: number;
};
type LookupRow = {
  company: string;
  key: string;
  name: string;
  result: string | null;
  fetched_at: number;
  next_attempt: number;
  failures: number;
  server_id: string;
  want: number;
  asked_at: number;
};
type SessionRow = {
  rink_id: string;
  ref: string;
  starts_at: number;
  ends_at: number;
  surface: string | null;
  spots_left: number | null;
  spots_capacity: number | null;
  kind: SessionKind;
  name: string | null;
  session_group: SessionGroup | null;
  goalies_left: number | null;
  goalies_capacity: number | null;
};

const log = (event: string, fields: Record<string, unknown>) =>
  console.warn(JSON.stringify({ event, ...fields }));

/** Epoch seconds of 00:00 on a pack-local date. */
const dayStart = (date: string, timeZone: string) =>
  Math.floor(
    Temporal.PlainDate.from(date).toZonedDateTime(timeZone).epochMilliseconds /
      1000,
  );

/** One per pack, named by pack id: fetches the rinks politely and serves week snapshots. */
export class RinkFeed extends DurableObject<Env> {
  private running: Promise<void> | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS sessions (rink_id TEXT NOT NULL, ref TEXT NOT NULL, starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, surface TEXT, spots_left INTEGER, spots_capacity INTEGER, PRIMARY KEY(rink_id, ref));
      CREATE TABLE IF NOT EXISTS rink_kinds (rink_id TEXT NOT NULL, kind TEXT NOT NULL, last_success INTEGER, last_attempt INTEGER, last_error TEXT, failures INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (rink_id, kind));
      CREATE TABLE IF NOT EXISTS games (company TEXT NOT NULL, id TEXT NOT NULL, starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, rink TEXT NOT NULL, rink_id TEXT, sheet TEXT NOT NULL, home_id INTEGER, home_name TEXT, home_locker TEXT, away_id INTEGER, away_name TEXT, away_locker TEXT, changed_at INTEGER NOT NULL, fetched_at INTEGER NOT NULL, PRIMARY KEY(company, id));
      CREATE TABLE IF NOT EXISTS game_teams (company TEXT NOT NULL, team_id INTEGER NOT NULL, server_id TEXT NOT NULL, PRIMARY KEY(company, team_id, server_id));
      CREATE TABLE IF NOT EXISTS game_fetch (company TEXT PRIMARY KEY, last_success INTEGER, last_attempt INTEGER, last_error TEXT, failures INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS team_lookups (company TEXT NOT NULL, key TEXT NOT NULL, name TEXT NOT NULL, result TEXT, fetched_at INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0, server_id TEXT NOT NULL DEFAULT '', want INTEGER NOT NULL DEFAULT 1, asked_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(company, key));
    `);
    // Tables made before spots or drop-ins lack the columns.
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
    ] as const)
      if (!columns.includes(column))
        ctx.storage.sql.exec(
          `ALTER TABLE sessions ADD COLUMN ${column} ${type}`,
        );
    for (const [table, column, type] of [
      ["games", "rink_id", "TEXT"],
      ["team_lookups", "server_id", "TEXT NOT NULL DEFAULT ''"],
      ["team_lookups", "want", "INTEGER NOT NULL DEFAULT 1"],
      ["team_lookups", "asked_at", "INTEGER NOT NULL DEFAULT 0"],
    ] as const)
      if (
        !ctx.storage.sql
          .exec<{ name: string }>(`PRAGMA table_info(${table})`)
          .toArray()
          .some((c) => c.name === column)
      )
        ctx.storage.sql.exec(
          `ALTER TABLE ${table} ADD COLUMN ${column} ${type}`,
        );
    // The per-rink table of earlier versions moves to per (rink, kind); next_attempt 0 makes every group refresh at once.
    ctx.storage.transactionSync(() => {
      const legacy = ctx.storage.sql
        .exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rinks'")
        .toArray();
      if (legacy.length === 0) return;
      ctx.storage.sql.exec(
        "INSERT OR IGNORE INTO rink_kinds SELECT id, 'stick-puck', last_success, last_attempt, last_error, failures, 0 FROM rinks",
      );
      ctx.storage.sql.exec("DROP TABLE rinks");
    });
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

  /** When the host may be sent to again. */
  private hostReady(host: string) {
    return (this.kv.get<number>(`sentAt:${host}`) ?? 0) + this.hostGap(host);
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

  async week(from: string): Promise<WeekSnapshot> {
    const pack = this.pack();
    if (!pack) throw new Error("unknown pack");
    const { start, end } = weekBounds(from, pack.timeZone);
    const now = Date.now();
    const today = localDate(Math.floor(now / 1000), pack.timeZone);
    const away = Temporal.PlainDate.from(from).since(mondayOf(today)).days;
    if (Math.abs(away) > WINDOW_WEEKS * 7)
      throw new Error(`too far from today: ${from}`);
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
      .map((row) => ({
        rinkId: row.rink_id,
        ref: row.ref,
        kind: row.kind,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
        ...(row.surface === null ? {} : { surface: row.surface }),
        ...(row.spots_left === null || row.spots_capacity === null
          ? {}
          : { spots: { left: row.spots_left, capacity: row.spots_capacity } }),
        ...(row.goalies_left === null || row.goalies_capacity === null
          ? {}
          : {
              goalies: {
                left: row.goalies_left,
                capacity: row.goalies_capacity,
              },
            }),
        ...(row.name === null ? {} : { name: row.name }),
        ...(row.session_group === null ? {} : { group: row.session_group }),
      }));
    const rows = new Map(
      this.sql
        .exec<RinkRow>("SELECT rink_id, kind, last_success FROM rink_kinds")
        .toArray()
        .map((row) => [`${row.rink_id}:${row.kind}`, row.last_success]),
    );
    const rinks: RinkStatus[] = this.pairs(pack).map(({ rinkId, kind }) => {
      const fetchedAt = fetched
        ? (rows.get(`${rinkId}:${kind}`) ?? null)
        : null;
      return {
        id: rinkId,
        kind,
        fetchedAt,
        stale: fetchedAt !== null && now - fetchedAt > STALE_MS,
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
            s.spots ? [s.spots.left, s.spots.capacity] : null,
            s.kind,
            s.name ?? null,
            s.group ?? null,
            s.goalies ? [s.goalies.left, s.goalies.capacity] : null,
          ]),
          rinks.map((r) => [r.id, r.kind, r.fetchedAt !== null, r.stale]),
        ]),
      ),
    );
    if (this.on && (await this.ctx.storage.getAlarm()) === null)
      await this.arm(pack);
    return { from, sessions, rinks, version };
  }

  private companyOf(company: string): Pack {
    const pack = this.pack();
    if (!pack || !this.companies(pack).includes(company))
      throw new Error(`unknown company: ${company}`);
    return pack;
  }

  private async wake(pack: Pack) {
    if (this.on) await this.arm(pack);
  }

  async games(query: {
    serverId: string;
    company: string;
    teamName: string;
    seasonHint?: string;
  }): Promise<GamesLookup> {
    const pack = this.companyOf(query.company);
    const name = query.teamName.trim();
    if (!name) throw new Error("team name is empty");
    const key = name.toLowerCase();
    const now = Date.now();
    const row = this.sql
      .exec<LookupRow>(
        "SELECT * FROM team_lookups WHERE company=? AND key=?",
        query.company,
        key,
      )
      .toArray()[0];
    if (row) {
      this.sql.exec(
        "UPDATE team_lookups SET asked_at=? WHERE company=? AND key=?",
        now,
        query.company,
        key,
      );
      if (row.result !== null) {
        // A stale answer is served while it refreshes.
        if (row.want === 0 && now - row.fetched_at > LOOKUP_TTL_MS)
          this.sql.exec(
            "UPDATE team_lookups SET want=1, failures=0, next_attempt=0 WHERE company=? AND key=?",
            query.company,
            key,
          );
        const answer = this.decide(
          JSON.parse(row.result) as FoundTeams,
          key,
          query.seasonHint,
        );
        if (answer.status === "matched")
          this.sql.exec(
            "INSERT OR IGNORE INTO game_teams (company, team_id, server_id) VALUES (?,?,?)",
            query.company,
            answer.team.id,
            query.serverId,
          );
        await this.wake(pack);
        return answer;
      }
      await this.wake(pack);
      return { status: "pending" };
    }
    const open = (where: string, ...args: string[]) =>
      this.sql
        .exec<{ n: number }>(
          `SELECT COUNT(*) AS n FROM team_lookups WHERE want=1 AND result IS NULL${where}`,
          ...args,
        )
        .one().n;
    if (
      open(" AND server_id=?", query.serverId) >= LOOKUPS_PER_SERVER ||
      open("") >= LOOKUPS_PER_PACK
    )
      return { status: "busy" };
    this.sql.exec(
      "INSERT INTO team_lookups (company, key, name, server_id, asked_at) VALUES (?,?,?,?,?)",
      query.company,
      key,
      name,
      query.serverId,
      now,
    );
    await this.wake(pack);
    return { status: "pending" };
  }

  /** The one team a name means, or the teams it might mean; never a guess. */
  private decide(
    found: FoundTeams,
    key: string,
    seasonHint: string | undefined,
  ): GamesLookup {
    const strip = (t: FoundTeam): TeamCandidate => ({
      id: t.id,
      name: t.name,
      season: t.season,
    });
    const hint = seasonHint?.trim().toLowerCase();
    const { teams, more } = found;
    let pool = teams.filter((t) => t.name.toLowerCase() === key);
    const exact = pool;
    if (hint)
      pool = pool.filter(
        (t) => t.season.toLowerCase().includes(hint) || t.seasonId === hint,
      );
    if (pool.length > 1) {
      const active = pool.filter((t) => t.status === "active");
      if (active.length === 1) pool = active;
    }
    const [only] = pool;
    if (pool.length === 1 && only && only.status === "active" && !more)
      return { status: "matched", team: strip(only) };
    return {
      status: "candidates",
      candidates: (exact.length > 1 ? exact : teams).map(strip),
    };
  }

  async gamesStatus(query: {
    company: string;
  }): Promise<{ fetchedAt: number | null; failing: boolean }> {
    this.companyOf(query.company);
    this.gameFetch(query.company);
    const row = this.sql
      .exec<{ last_success: number | null; last_error: string | null }>(
        "SELECT last_success, last_error FROM game_fetch WHERE company=?",
        query.company,
      )
      .one();
    return { fetchedAt: row.last_success, failing: row.last_error !== null };
  }

  async registerTeam(query: {
    serverId: string;
    company: string;
    teamId: number;
  }): Promise<void> {
    const pack = this.companyOf(query.company);
    this.sql.exec(
      "INSERT OR IGNORE INTO game_teams (company, team_id, server_id) VALUES (?,?,?)",
      query.company,
      query.teamId,
      query.serverId,
    );
    await this.wake(pack);
  }

  async unregisterTeam(query: {
    serverId: string;
    company: string;
    teamId: number;
  }): Promise<void> {
    this.sql.exec(
      "DELETE FROM game_teams WHERE company=? AND team_id=? AND server_id=?",
      query.company,
      query.teamId,
      query.serverId,
    );
  }

  async rinkEvents(query: {
    teams: { company: string; id: number }[];
    from: number;
    to: number;
  }): Promise<RinkEvent[]> {
    if (query.teams.length === 0) return [];
    const match = query.teams
      .map(() => "(company=? AND (home_id=? OR away_id=?))")
      .join(" OR ");
    return this.sql
      .exec<GameRow>(
        `SELECT * FROM games WHERE (${match}) AND starts_at>=? AND starts_at<? ORDER BY starts_at, id`,
        ...query.teams.flatMap((t) => [t.company, t.id, t.id]),
        query.from,
        query.to,
      )
      .toArray()
      .map((row) => ({
        id: row.id,
        rinkId: row.rink_id,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
        rink: row.rink,
        sheet: row.sheet,
        home: {
          id: row.home_id,
          name: row.home_name,
          lockerRoom: row.home_locker,
        },
        away: {
          id: row.away_id,
          name: row.away_name,
          lockerRoom: row.away_locker,
        },
        changedAt: row.changed_at,
        fetchedAt: row.fetched_at,
      }));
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
      if (!this.spent(pack, now) && before + this.gap <= now)
        await this.step(pack, now);
      this.sql.exec(
        "DELETE FROM sessions WHERE ends_at<?",
        Math.floor((now - PRUNE_MS) / 1000),
      );
      this.sql.exec(
        "DELETE FROM games WHERE ends_at<?",
        Math.floor((now - PRUNE_MS) / 1000),
      );
      this.sql.exec(
        "DELETE FROM team_lookups WHERE want=0 AND fetched_at<?",
        now - LOOKUP_PRUNE_MS,
      );
      for (const row of this.sql
        .exec<LookupRow>(
          "SELECT * FROM team_lookups WHERE want=1 AND asked_at<?",
          now - LOOKUP_ABANDON_MS,
        )
        .toArray())
        this.dropLookup(row.company, row.key);
    } finally {
      await this.arm(pack, this.lastSent() === before ? now + this.gap : 0);
    }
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
    const limit = budgetValue(this.env.RINK_DAILY_BUDGET, DEFAULT_BUDGET);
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
        Object.hasOwn(ADAPTERS, cursor.request.adapter) &&
        cursor.rinkIds.every((id) => pack.rinks.some((r) => r.id === id)) &&
        (pages === 0 ||
          this.kv.get(`cpage:${cursor.request.key}:${pages - 1}`) !== undefined)
      )
        return cursor;
      this.dropCursor(key.slice("cursor:".length));
    }
    return undefined;
  }

  /** Each request group with the earliest time it can be sent: when its latest (rink, kind) is due and its host has had its spacing. */
  private groups(pack: Pack, now: number) {
    const sessions = planPack(pack, this.range(pack, now)).map((group) => ({
      group,
      at: Math.max(
        ...this.covered(pack, group).map((p) => this.row(p).next_attempt),
        this.hostReady(new URL(group.url).host),
      ),
    }));
    const lookupsOpen =
      this.lookupsSent(pack, now) < LOOKUP_DAILY
        ? 0
        : dayStart(addDays(this.budget(pack, now).day, 1), pack.timeZone) *
          1000;
    const lookups = this.sql
      .exec<LookupRow>("SELECT * FROM team_lookups WHERE want=1")
      .toArray()
      .map((row) => {
        const group = teamsRequest(row.company, row.name);
        return {
          group,
          at: Math.max(
            row.next_attempt,
            lookupsOpen,
            this.hostReady(new URL(group.url).host),
          ),
        };
      });
    const games = this.companies(pack)
      .filter((company) => this.tracked(company))
      .map((company) => {
        const group = gamesRequest(company, this.range(pack, now));
        return {
          group,
          at: Math.max(
            this.gameFetch(company).next_attempt,
            this.hostReady(new URL(group.url).host),
          ),
        };
      });
    return [...sessions, ...games, ...lookups];
  }

  private lookupsSent(pack: Pack, now: number): number {
    const day = this.budget(pack, now).day;
    const stored = this.kv.get<{ day: string; sent: number }>("lookups");
    return stored?.day === day ? stored.sent : 0;
  }

  /** The DaySmart companies the pack lists. */
  private companies(pack: Pack): string[] {
    const found = new Set<string>();
    for (const rink of pack.rinks)
      for (const kind of SESSION_KINDS) {
        const source = rinkSource(rink, kind);
        if (source?.adapter === "daysmart") found.add(source.company);
      }
    return [...found];
  }

  /** True while any server has a team registered for the company. */
  private tracked(company: string): boolean {
    return (
      this.sql
        .exec("SELECT 1 FROM game_teams WHERE company=? LIMIT 1", company)
        .toArray().length > 0
    );
  }

  private gameFetch(company: string) {
    this.sql.exec(
      "INSERT OR IGNORE INTO game_fetch (company) VALUES (?)",
      company,
    );
    return this.sql
      .exec<{ failures: number; next_attempt: number }>(
        "SELECT failures, next_attempt FROM game_fetch WHERE company=?",
        company,
      )
      .one();
  }

  /** Whether a request may go out now: its host is the adapter's, and robots.txt for it is read and allows it. "stop" after a robots.txt read; "skip" after a refusal. */
  private async gate(
    pack: Pack,
    request: SourceRequest,
    due: SourceRequest[],
    now: number,
  ): Promise<"go" | "skip" | "stop"> {
    const url = new URL(request.url);
    if (!ADAPTERS[request.adapter].hosts.includes(url.host)) {
      this.failRequest(pack, request, "host", undefined, now);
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
      this.failRequest(pack, request, "robots", undefined, now);
      return "skip";
    }
    return "go";
  }

  /** At most one request: a pending cursor, else the first due group. */
  private async step(pack: Pack, now: number): Promise<void> {
    const pending = this.cursor(pack, now);
    if (pending) {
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
      return this.send(pack, pending, now);
    }
    const range = this.range(pack, now);
    const due = this.groups(pack, now)
      .filter(({ at }) => at <= now)
      .map(({ group }) => group);
    for (const group of due) {
      const verdict = await this.gate(pack, group, due, now);
      if (verdict === "stop") return;
      if (verdict === "skip") continue;
      return this.send(
        pack,
        {
          request: group,
          rinkIds: group.rinkIds,
          startedAt: now,
          ...range,
        },
        now,
      );
    }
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
    this.count(pack, now, url.host);
    const followed = this.kv.get<string>(`robotsRedirect:${url.host}`);
    this.kv.delete(`robotsRedirect:${url.host}`);
    const result = await fetchSource({
      method: "GET",
      url: followed ?? `${url.origin}/robots.txt`,
      maxBytes: 500_000,
    });
    if (result.ok) {
      this.kv.put<Robots>(`robots:${url.host}`, {
        text: result.body,
        readAt: now,
      });
      return;
    }
    if (result.location) {
      const target = this.sameHost(url, result.location);
      if (target && !followed) {
        this.kv.put(`robotsRedirect:${url.host}`, target);
        return;
      }
      // Any other redirect blocks the host until the next robots check.
      this.kv.put<Robots>(`robots:${url.host}`, {
        text: "User-agent: *\nDisallow: /\n",
        readAt: now,
      });
      return;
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

  /** The redirect target when it is https on the same host, else null. */
  private sameHost(url: URL, location: string): string | null {
    try {
      const target = new URL(location, url);
      return target.protocol === "https:" &&
        target.host === url.host &&
        !target.username &&
        !target.password
        ? target.href
        : null;
    } catch {
      return null;
    }
  }

  private async send(pack: Pack, cursor: Cursor, now: number): Promise<void> {
    const key = cursor.request.key;
    const pairs = this.covered(pack, cursor.request);
    this.count(pack, now, new URL(cursor.request.url).host);
    if (cursor.request.lookup)
      this.kv.put("lookups", {
        day: this.budget(pack, now).day,
        sent: this.lookupsSent(pack, now) + 1,
      });
    const held = cursor.pages ?? 0;
    const result = await fetchSource(cursor.request);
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
      if (cursor.request.lookup) {
        this.storeLookup(cursor.request.lookup, parseTeams(result.body), now);
        return;
      }
      const rinks = pack.rinks.filter((r) => cursor.rinkIds.includes(r.id));
      const adapter = ADAPTERS[cursor.request.adapter];
      const next = adapter.next?.(cursor.request, result.body) ?? null;
      if (next) {
        if (held + 1 >= (adapter.maxPages ?? 1))
          throw new Error("too many pages");
        // UTF-8 bytes, so the stored value is bounded by the request's byte cap.
        const bytes = new TextEncoder().encode(result.body);
        if (bytes.byteLength > cursor.request.maxBytes)
          throw new Error("page too large");
        this.kv.put(`cpage:${key}:${held}`, bytes);
        this.kv.put<Cursor>(`cursor:${key}`, {
          ...cursor,
          request: next,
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
      if (cursor.request.games) {
        const { company } = cursor.request.games;
        this.storeGames(
          pack,
          cursor,
          company,
          parseGames(pack, company, body, now),
          now,
        );
        return;
      }
      const sessions = adapter.parse(
        rinks,
        body,
        pack,
        cursor.request.kinds ?? ["stick-puck"],
      );
      this.store(pack, cursor, pairs, sessions, now);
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
    if (request.games) {
      const { company } = request.games;
      const failures = this.gameFetch(company).failures + 1;
      this.sql.exec(
        "UPDATE game_fetch SET last_attempt=?, last_error=?, failures=?, next_attempt=? WHERE company=?",
        now,
        reason,
        failures,
        now + Math.max(SPOTS_REFRESH_MS, wait(failures)),
        company,
      );
      log("rink_source_failed", { pack: pack.id, games: company, reason });
      return;
    }
    if (request.lookup) {
      const { company, name } = request.lookup;
      const key = name.toLowerCase();
      const row = this.sql
        .exec<LookupRow>(
          "SELECT * FROM team_lookups WHERE company=? AND key=?",
          company,
          key,
        )
        .toArray()[0];
      const failures = (row?.failures ?? 0) + 1;
      if (failures >= LOOKUP_MAX_FAILURES) this.dropLookup(company, key);
      else
        this.sql.exec(
          "UPDATE team_lookups SET failures=?, next_attempt=? WHERE company=? AND key=?",
          failures,
          now + Math.max(SPOTS_REFRESH_MS, wait(failures)),
          company,
          key,
        );
      log("rink_source_failed", { pack: pack.id, teams: company, reason });
      return;
    }
    this.fail(pack, this.covered(pack, request), reason, retryAfterMs, now);
  }

  /** A search that gives up: its row goes, or keeps its old answer without asking again. */
  private dropLookup(company: string, key: string) {
    this.sql.exec(
      "DELETE FROM team_lookups WHERE company=? AND key=? AND result IS NULL",
      company,
      key,
    );
    this.sql.exec(
      "UPDATE team_lookups SET want=0, failures=0 WHERE company=? AND key=?",
      company,
      key,
    );
  }

  private storeLookup(
    lookup: { company: string; name: string },
    found: FoundTeams,
    now: number,
  ) {
    this.sql.exec(
      "UPDATE team_lookups SET result=?, fetched_at=?, failures=0, next_attempt=0, want=0 WHERE company=? AND key=?",
      JSON.stringify(found),
      now,
      lookup.company,
      lookup.name.toLowerCase(),
    );
  }

  /** Replaces the company's games in the window. */
  private storeGames(
    pack: Pack,
    cursor: Cursor,
    company: string,
    events: RinkEvent[],
    now: number,
  ) {
    const lo = dayStart(cursor.from, pack.timeZone);
    const hi = dayStart(addDays(cursor.to, 1), pack.timeZone);
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        "DELETE FROM games WHERE company=? AND starts_at>=? AND starts_at<?",
        company,
        lo,
        hi,
      );
      for (const e of events)
        if (e.startsAt >= lo && e.startsAt < hi)
          this.sql.exec(
            "INSERT OR REPLACE INTO games (company, id, starts_at, ends_at, rink, rink_id, sheet, home_id, home_name, home_locker, away_id, away_name, away_locker, changed_at, fetched_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            company,
            e.id,
            e.startsAt,
            e.endsAt,
            e.rink,
            e.rinkId,
            e.sheet,
            e.home.id,
            e.home.name,
            e.home.lockerRoom,
            e.away.id,
            e.away.name,
            e.away.lockerRoom,
            e.changedAt,
            e.fetchedAt,
          );
      this.gameFetch(company);
      this.sql.exec(
        "UPDATE game_fetch SET last_success=?, last_attempt=?, failures=0, next_attempt=?, last_error=NULL WHERE company=?",
        now,
        now,
        now + SPOTS_REFRESH_MS,
        company,
      );
      this.dropCursor(cursor.request.key);
    });
  }

  private store(
    pack: Pack,
    cursor: Cursor,
    pairs: Pair[],
    sessions: Session[],
    now: number,
  ) {
    const lo = dayStart(cursor.from, pack.timeZone);
    const hi = dayStart(addDays(cursor.to, 1), pack.timeZone);
    this.ctx.storage.transactionSync(() => {
      for (const { rinkId, kind } of pairs) {
        this.sql.exec(
          "DELETE FROM sessions WHERE rink_id=? AND kind=? AND starts_at>=? AND starts_at<?",
          rinkId,
          kind,
          lo,
          hi,
        );
        const rink = pack.rinks.find((r) => r.id === rinkId);
        const source = rink && rinkSource(rink, kind);
        const refresh = source ? refreshOf(source) : REFRESH_MS;
        this.sql.exec(
          "UPDATE rink_kinds SET last_success=?, last_attempt=?, failures=0, next_attempt=?, last_error=NULL WHERE rink_id=? AND kind=?",
          now,
          now,
          now + refresh,
          rinkId,
          kind,
        );
      }
      for (const s of sessions)
        if (s.startsAt >= lo && s.startsAt < hi)
          this.sql.exec(
            "INSERT OR REPLACE INTO sessions (rink_id, ref, starts_at, ends_at, surface, spots_left, spots_capacity, kind, name, session_group, goalies_left, goalies_capacity) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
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
        source && ADAPTERS[source.adapter].reportsSpots
          ? ADAPTERS[source.adapter].refreshMs.spots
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
      if (pending)
        at = Math.max(turn, this.hostReady(new URL(pending.request.url).host));
      else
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
