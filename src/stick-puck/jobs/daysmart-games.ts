import {
  type FoundTeam,
  type FoundTeams,
  gamesRequest,
  parseGames,
  parseTeams,
  teamsRequest,
} from "../adapters/daysmart";
import { rinkSource } from "../packs/index";
import { addDays, dayStart } from "../time";
import {
  type DateRange,
  type GamesLookup,
  type Pack,
  type RinkEvent,
  SESSION_KINDS,
  type SourceRequest,
  type TeamCandidate,
} from "../types";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** League games and team searches wait at least an hour, as a source with spots does. */
const SPOTS_REFRESH_MS = HOUR;
/** Team searches a day for a pack, inside the daily limit. */
const LOOKUP_DAILY = 20;
/** One server's searches a day: a failing search's 5 tries and one more. */
const LOOKUP_DAILY_PER_SERVER = 6;
/** The last 4 of the pack's day go only to servers that have searched under 3 times, so four busy servers leave room. */
const LOOKUP_DAILY_SPARE = 4;
const LOOKUP_DAILY_LIGHT = 3;
const LOOKUP_MAX_FAILURES = 5;
const LOOKUP_ABANDON_MS = 7 * DAY;
const LOOKUPS_PER_SERVER = 3;
const LOOKUPS_PER_PACK = 10;
const LOOKUP_TTL_MS = DAY;
const LOOKUP_PRUNE_MS = 7 * DAY;
const PRUNE_MS = 14 * DAY;

/** What a job gets from the feed that runs it. */
export type JobHost = {
  sql: SqlStorage;
  kv: SyncKvStorage;
  transaction<T>(fn: () => T): T;
  pack(): Pack | undefined;
  wake(pack: Pack): Promise<void>;
  /** When the host may be sent to again. */
  hostReady(host: string): number;
  /** The pack-local date of the feed's request budget. */
  day(pack: Pack, now: number): string;
  range(pack: Pack, now: number): DateRange;
  dropCursor(key: string): void;
  log(event: string, fields: Record<string, unknown>): void;
};

/** Work the feed schedules besides session sources: it asks what is due, sends it, and hands back the result. */
export type FeedJob = {
  /** Creates the job's tables and adds columns that older tables lack. */
  migrate(): void;
  /** The requests the job wants sent, each with the earliest time it may go. */
  due(pack: Pack, now: number): { group: SourceRequest; at: number }[];
  /** Whether a request is the job's. */
  owns(request: SourceRequest): boolean;
  /** Whether the adapter reads the response's pages before `done`; else `done` gets the first body. */
  paged(request: SourceRequest): boolean;
  /** A request of the job is about to be sent. */
  sent(pack: Pack, request: SourceRequest, now: number): void;
  /** A request of the job came back with `body`; throws when the body is unreadable. */
  done(
    pack: Pack,
    request: SourceRequest,
    range: DateRange,
    body: string,
    now: number,
  ): void;
  /** A request of the job failed; `wait` is the feed's backoff for a failure count. */
  failed(
    pack: Pack,
    request: SourceRequest,
    reason: string,
    wait: (failures: number) => number,
    now: number,
  ): void;
  /** Drops what has aged out. */
  prune(now: number): void;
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

/** League games, team registrations and team searches of one pack; the feed's port methods call into it. */
export function createGamesJob(host: JobHost): FeedJob & {
  games(query: {
    serverId: string;
    company: string;
    teamName: string;
    seasonHint?: string;
  }): Promise<GamesLookup>;
  gamesStatus(query: {
    company: string;
  }): Promise<{ fetchedAt: number | null; failing: boolean }>;
  registerTeam(query: {
    serverId: string;
    company: string;
    teamId: number;
  }): Promise<void>;
  unregisterTeam(query: {
    serverId: string;
    company: string;
    teamId: number;
  }): Promise<void>;
  rinkEvents(query: {
    teams: { company: string; id: number }[];
    from: number;
    to: number;
  }): Promise<RinkEvent[]>;
} {
  const { sql } = host;

  /** The league companies the pack lists. */
  const companies = (pack: Pack): string[] => {
    const found = new Set<string>();
    for (const rink of pack.rinks)
      for (const kind of SESSION_KINDS) {
        const source = rinkSource(rink, kind);
        if (source?.adapter === "daysmart") found.add(source.company);
      }
    return [...found];
  };

  const companyOf = (company: string): Pack => {
    const pack = host.pack();
    if (!pack || !companies(pack).includes(company))
      throw new Error(`unknown company: ${company}`);
    return pack;
  };

  /** True while any server has a team registered for the company. */
  const tracked = (company: string): boolean =>
    sql
      .exec("SELECT 1 FROM game_teams WHERE company=? LIMIT 1", company)
      .toArray().length > 0;

  const gameFetch = (company: string) => {
    sql.exec("INSERT OR IGNORE INTO game_fetch (company) VALUES (?)", company);
    return sql
      .exec<{ failures: number; next_attempt: number }>(
        "SELECT failures, next_attempt FROM game_fetch WHERE company=?",
        company,
      )
      .one();
  };

  /** The day's searches sent: all of them, and each server's. */
  const lookupsSent = (pack: Pack, now: number) => {
    const day = host.day(pack, now);
    const stored = host.kv.get<{
      day: string;
      sent: number;
      servers?: Record<string, number>;
    }>("lookups");
    return stored?.day === day
      ? { day, sent: stored.sent, servers: stored.servers ?? {} }
      : { day, sent: 0, servers: {} as Record<string, number> };
  };
  const shareSpent = (pack: Pack, serverId: string, now: number) =>
    (lookupsSent(pack, now).servers[serverId] ?? 0) >= LOOKUP_DAILY_PER_SERVER;
  /** Whether a search of this server may still be sent today. */
  const maySearch = (pack: Pack, serverId: string, now: number) => {
    const { sent, servers } = lookupsSent(pack, now);
    const mine = servers[serverId] ?? 0;
    return (
      mine < LOOKUP_DAILY_PER_SERVER &&
      sent <
        (mine < LOOKUP_DAILY_LIGHT
          ? LOOKUP_DAILY
          : LOOKUP_DAILY - LOOKUP_DAILY_SPARE)
    );
  };

  /** A search that gives up: its row goes, or keeps its old answer without asking again. */
  const dropLookup = (company: string, key: string) => {
    sql.exec(
      "DELETE FROM team_lookups WHERE company=? AND key=? AND result IS NULL",
      company,
      key,
    );
    sql.exec(
      "UPDATE team_lookups SET want=0, failures=0 WHERE company=? AND key=?",
      company,
      key,
    );
  };

  /** The one team a name means, or the teams it might mean; never a guess. */
  const decide = (
    found: FoundTeams,
    key: string,
    seasonHint: string | undefined,
  ): GamesLookup => {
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
  };

  return {
    migrate() {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS games (company TEXT NOT NULL, id TEXT NOT NULL, starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, rink TEXT NOT NULL, rink_id TEXT, sheet TEXT NOT NULL, home_id INTEGER, home_name TEXT, home_locker TEXT, away_id INTEGER, away_name TEXT, away_locker TEXT, changed_at INTEGER NOT NULL, fetched_at INTEGER NOT NULL, PRIMARY KEY(company, id));
        CREATE TABLE IF NOT EXISTS game_teams (company TEXT NOT NULL, team_id INTEGER NOT NULL, server_id TEXT NOT NULL, PRIMARY KEY(company, team_id, server_id));
        CREATE TABLE IF NOT EXISTS game_fetch (company TEXT PRIMARY KEY, last_success INTEGER, last_attempt INTEGER, last_error TEXT, failures INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS team_lookups (company TEXT NOT NULL, key TEXT NOT NULL, name TEXT NOT NULL, result TEXT, fetched_at INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0, server_id TEXT NOT NULL DEFAULT '', want INTEGER NOT NULL DEFAULT 1, asked_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(company, key));
      `);
      for (const [table, column, type] of [
        ["games", "rink_id", "TEXT"],
        ["team_lookups", "server_id", "TEXT NOT NULL DEFAULT ''"],
        ["team_lookups", "want", "INTEGER NOT NULL DEFAULT 1"],
        ["team_lookups", "asked_at", "INTEGER NOT NULL DEFAULT 0"],
      ] as const)
        if (
          !sql
            .exec<{ name: string }>(`PRAGMA table_info(${table})`)
            .toArray()
            .some((c) => c.name === column)
        )
          sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    },

    due(pack, now) {
      const tomorrow =
        dayStart(addDays(host.day(pack, now), 1), pack.timeZone) * 1000;
      const lookups = sql
        .exec<LookupRow>("SELECT * FROM team_lookups WHERE want=1")
        .toArray()
        .map((row) => {
          const group = teamsRequest(row.company, row.name);
          return {
            group,
            at: Math.max(
              row.next_attempt,
              maySearch(pack, row.server_id, now) ? 0 : tomorrow,
              host.hostReady(new URL(group.url).host),
            ),
          };
        });
      const games = companies(pack)
        .filter((company) => tracked(company))
        .map((company) => {
          const group = gamesRequest(company, host.range(pack, now));
          return {
            group,
            at: Math.max(
              gameFetch(company).next_attempt,
              host.hostReady(new URL(group.url).host),
            ),
          };
        });
      return [...games, ...lookups];
    },

    owns: (request) => Boolean(request.games || request.lookup),

    paged: (request) => !request.lookup,

    sent(pack, request, now) {
      if (!request.lookup) return;
      const { company, name } = request.lookup;
      const server =
        sql
          .exec<{ server_id: string }>(
            "SELECT server_id FROM team_lookups WHERE company=? AND key=?",
            company,
            name.toLowerCase(),
          )
          .toArray()[0]?.server_id ?? "";
      const { day, sent, servers } = lookupsSent(pack, now);
      host.kv.put("lookups", {
        day,
        sent: sent + 1,
        servers: { ...servers, [server]: (servers[server] ?? 0) + 1 },
      });
    },

    done(pack, request, range, body, now) {
      if (request.lookup) {
        const { company, name } = request.lookup;
        sql.exec(
          "UPDATE team_lookups SET result=?, fetched_at=?, failures=0, next_attempt=0, want=0 WHERE company=? AND key=?",
          JSON.stringify(parseTeams(body)),
          now,
          company,
          name.toLowerCase(),
        );
        return;
      }
      if (!request.games) return;
      const { company } = request.games;
      const events = parseGames(pack, company, body, now);
      const lo = dayStart(range.from, pack.timeZone);
      const hi = dayStart(addDays(range.to, 1), pack.timeZone);
      host.transaction(() => {
        sql.exec(
          "DELETE FROM games WHERE company=? AND starts_at>=? AND starts_at<?",
          company,
          lo,
          hi,
        );
        for (const e of events)
          if (e.startsAt >= lo && e.startsAt < hi)
            sql.exec(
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
        gameFetch(company);
        sql.exec(
          "UPDATE game_fetch SET last_success=?, last_attempt=?, failures=0, next_attempt=?, last_error=NULL WHERE company=?",
          now,
          now,
          now + SPOTS_REFRESH_MS,
          company,
        );
        host.dropCursor(request.key);
      });
    },

    failed(pack, request, reason, wait, now) {
      if (request.games) {
        const { company } = request.games;
        const failures = gameFetch(company).failures + 1;
        sql.exec(
          "UPDATE game_fetch SET last_attempt=?, last_error=?, failures=?, next_attempt=? WHERE company=?",
          now,
          reason,
          failures,
          now + Math.max(SPOTS_REFRESH_MS, wait(failures)),
          company,
        );
        host.log("rink_source_failed", {
          pack: pack.id,
          games: company,
          reason,
        });
        return;
      }
      if (request.lookup) {
        const { company, name } = request.lookup;
        const key = name.toLowerCase();
        const row = sql
          .exec<LookupRow>(
            "SELECT * FROM team_lookups WHERE company=? AND key=?",
            company,
            key,
          )
          .toArray()[0];
        const failures = (row?.failures ?? 0) + 1;
        if (failures >= LOOKUP_MAX_FAILURES) dropLookup(company, key);
        else
          sql.exec(
            "UPDATE team_lookups SET failures=?, next_attempt=? WHERE company=? AND key=?",
            failures,
            now + Math.max(SPOTS_REFRESH_MS, wait(failures)),
            company,
            key,
          );
        host.log("rink_source_failed", {
          pack: pack.id,
          teams: company,
          reason,
        });
      }
    },

    prune(now) {
      sql.exec(
        "DELETE FROM games WHERE ends_at<?",
        Math.floor((now - PRUNE_MS) / 1000),
      );
      sql.exec(
        "DELETE FROM team_lookups WHERE want=0 AND fetched_at<?",
        now - LOOKUP_PRUNE_MS,
      );
      for (const row of sql
        .exec<LookupRow>(
          "SELECT * FROM team_lookups WHERE want=1 AND asked_at<?",
          now - LOOKUP_ABANDON_MS,
        )
        .toArray())
        dropLookup(row.company, row.key);
    },

    async games(query) {
      const pack = companyOf(query.company);
      const name = query.teamName.trim();
      if (!name) throw new Error("team name is empty");
      const key = name.toLowerCase();
      const now = Date.now();
      const row = sql
        .exec<LookupRow>(
          "SELECT * FROM team_lookups WHERE company=? AND key=?",
          query.company,
          key,
        )
        .toArray()[0];
      if (row) {
        sql.exec(
          "UPDATE team_lookups SET asked_at=? WHERE company=? AND key=?",
          now,
          query.company,
          key,
        );
        // An open search whose server has no searches left today passes to an asking server that has.
        if (
          row.want === 1 &&
          !maySearch(pack, row.server_id, now) &&
          maySearch(pack, query.serverId, now)
        )
          sql.exec(
            "UPDATE team_lookups SET server_id=? WHERE company=? AND key=?",
            query.serverId,
            query.company,
            key,
          );
        if (row.result !== null) {
          // A stale answer is served while it refreshes, from the asking server's share.
          if (
            row.want === 0 &&
            now - row.fetched_at > LOOKUP_TTL_MS &&
            !shareSpent(pack, query.serverId, now)
          )
            sql.exec(
              "UPDATE team_lookups SET want=1, failures=0, next_attempt=0, server_id=? WHERE company=? AND key=?",
              query.serverId,
              query.company,
              key,
            );
          const answer = decide(
            JSON.parse(row.result) as FoundTeams,
            key,
            query.seasonHint,
          );
          if (answer.status === "matched")
            sql.exec(
              "INSERT OR IGNORE INTO game_teams (company, team_id, server_id) VALUES (?,?,?)",
              query.company,
              answer.team.id,
              query.serverId,
            );
          await host.wake(pack);
          return answer;
        }
        await host.wake(pack);
        return { status: "pending" };
      }
      const open = (where: string, ...args: string[]) =>
        sql
          .exec<{ n: number }>(
            `SELECT COUNT(*) AS n FROM team_lookups WHERE want=1 AND result IS NULL${where}`,
            ...args,
          )
          .one().n;
      if (
        shareSpent(pack, query.serverId, now) ||
        open(" AND server_id=?", query.serverId) >= LOOKUPS_PER_SERVER ||
        open("") >= LOOKUPS_PER_PACK
      )
        return { status: "busy" };
      sql.exec(
        "INSERT INTO team_lookups (company, key, name, server_id, asked_at) VALUES (?,?,?,?,?)",
        query.company,
        key,
        name,
        query.serverId,
        now,
      );
      await host.wake(pack);
      return { status: "pending" };
    },

    async gamesStatus(query) {
      companyOf(query.company);
      gameFetch(query.company);
      const row = sql
        .exec<{ last_success: number | null; last_error: string | null }>(
          "SELECT last_success, last_error FROM game_fetch WHERE company=?",
          query.company,
        )
        .one();
      return { fetchedAt: row.last_success, failing: row.last_error !== null };
    },

    async registerTeam(query) {
      const pack = companyOf(query.company);
      sql.exec(
        "INSERT OR IGNORE INTO game_teams (company, team_id, server_id) VALUES (?,?,?)",
        query.company,
        query.teamId,
        query.serverId,
      );
      await host.wake(pack);
    },

    async unregisterTeam(query) {
      sql.exec(
        "DELETE FROM game_teams WHERE company=? AND team_id=? AND server_id=?",
        query.company,
        query.teamId,
        query.serverId,
      );
    },

    async rinkEvents(query) {
      if (query.teams.length === 0) return [];
      const match = query.teams
        .map(() => "(company=? AND (home_id=? OR away_id=?))")
        .join(" OR ");
      return sql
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
    },
  };
}
