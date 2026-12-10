import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import type { LeagueSource, Need, SourceJob } from "../src/team/league/source";
import { SOURCE_RUNTIMES } from "../src/team/league/sources/runtimes";
import { type PlanGate as Gate, planJobs } from "../src/team/league/sync";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";

const s = (ms: number) => Math.floor(ms / 1000);
const HOUR = 3600;
const DAY = 24 * HOUR;
/** Tuesday 1 January 2030, 12:00 league time. */
const NOW = s(Date.UTC(2030, 0, 1, 20));
const FULL: Gate = { scope: "full", disallowed: [] };
const at = (y: number, m: number, d: number, h: number) =>
  s(Date.UTC(y, m - 1, d, h));

/** What the fake source is asked and how it answers, set per test. */
const asked: Need[] = [];
const answers: { skip: Set<string>; failAt: number } = {
  skip: new Set(),
  failAt: 0,
};
const fake = {
  id: "planfake",
  name: "Plan fake",
  jobsFor(need: Need) {
    asked.push(need);
    if (answers.failAt && asked.length === answers.failAt)
      throw new Error("Stopped mid-plan.");
    if (answers.skip.has(need.kind)) return [];
    const key = `${need.link.teamId}:${need.link.seasonRef}`;
    switch (need.kind) {
      case "season":
        return [
          need.probe === undefined
            ? { kind: "season-import", key, cls: 5 }
            : {
                kind: "season-probe",
                key: `${key}:+${need.probe}`,
                cls: 1,
                payload: { probe: need.probe },
              },
        ];
      case "schedule":
        return [{ kind: "schedule-check", key, cls: need.upcoming ? 5 : 2 }];
      case "results":
        return [
          {
            kind: "results",
            key: need.game.id,
            part: need.step === "poll" ? `t${need.poll}` : need.step,
            cls: 5,
          },
        ];
      case "roster":
        return [{ kind: "roster", key, cls: 3 }];
      case "logo":
        return [{ kind: "logo", key: `${need.teamRef}:${need.file}`, cls: 1 }];
      case "preview":
        return [{ kind: "preview", key: need.game.id, cls: 1 }];
      default:
        return [];
    }
  },
  pageOf: ({ kind }: Pick<SourceJob, "kind">) => ({
    page: kind === "roster" ? "roster" : "schedule",
    leagueWide: false,
  }),
} as unknown as LeagueSource;

let unregister = () => {};
beforeAll(() => {
  const runtimes = SOURCE_RUNTIMES as Record<string, LeagueSource>;
  runtimes[fake.id] = fake;
  unregister = () => delete runtimes[fake.id];
});
afterAll(() => unregister());

let sequence = 0;
const stubOf = (name = `league-plan-${sequence++}`) =>
  namespace().getByName(name);
async function inStub<T>(
  stub: ReturnType<typeof stubOf>,
  run: (core: Core, sql: SqlStorage) => T,
): Promise<T> {
  asked.length = 0;
  answers.skip.clear();
  answers.failAt = 0;
  games = 0;
  return runInDurableObject(stub, (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    return run({ storage: state.storage } as Core, state.storage.sql);
  });
}
const inServer = <T>(run: (core: Core, sql: SqlStorage) => T) =>
  inStub(stubOf(), run);

/** A team linked to `provider`, with its season row. The fake is not in the registry the source trigger reads, so the server sets its row. */
function seed(
  sql: SqlStorage,
  {
    provider = "planfake",
    league = "L1",
    season = "77",
    last = NOW + 30 * DAY,
  } = {},
) {
  sql.exec("INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Ice Owls')");
  sql.exec(
    "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES ('t1', ?, ?, ?, 'T1', 'm', ?, 'auto')",
    provider,
    league,
    season,
    NOW - 100,
  );
  sql.exec(
    "INSERT INTO team_league_sources (team_id, source, set_by, set_at) VALUES ('t1', ?, 'm', 0) ON CONFLICT(team_id) DO UPDATE SET source = excluded.source",
    provider,
  );
  sql.exec(
    "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at, last_game_at) VALUES (?, ?, ?, 0, ?)",
    provider,
    league,
    season,
    last,
  );
}
let games = 0;
function addGame(
  sql: SqlStorage,
  startsAt: number,
  opponentRef: string | null = null,
  {
    provider = "planfake",
    league = "L1",
    season = "77",
    status = "scheduled",
  } = {},
) {
  const id = `g${++games}`;
  sql.exec(
    `INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time, opponent, opponent_ref, source, status, created_at, updated_at)
     VALUES (?, 't1', ?, ?, ?, ?, ?, ?, 'America/Los_Angeles', '2030-01-02', '12:00', 'Wolves', ?, 'league', ?, 0, 0)`,
    id,
    provider,
    league,
    season,
    `${880000 + games}`,
    startsAt,
    startsAt + HOUR,
    opponentRef,
    status,
  );
  return { id, ends: startsAt + HOUR };
}
type Row = {
  id: string;
  kind: string;
  cls: number;
  due_at: number;
  state: string;
  payload: string;
};
const allRows = (sql: SqlStorage) =>
  sql
    .exec<Row>(
      "SELECT id, kind, cls, due_at, state, payload FROM league_jobs ORDER BY id",
    )
    .toArray();
/** The jobs planned from the link's needs; sheets and suspensions are planned from the games and the league, not from a need. */
const rows = (sql: SqlStorage) =>
  allRows(sql).filter(
    (row) =>
      !["suspensions", "sheet-backfill", "game-sheet"].includes(row.kind),
  );
const dues = (sql: SqlStorage) =>
  Object.fromEntries(rows(sql).map((row) => [row.id, row.due_at]));
const plan = (core: Core, now = NOW, gate = FULL) => planJobs(core, now, gate);

describe("league planning cadence", () => {
  it("plans the confirmation's jobs at once and the schedule check at the next 06:00 in the link's zone", () =>
    inServer((core, sql) => {
      seed(sql);
      addGame(sql, NOW + 3 * DAY);
      plan(core);
      expect(dues(sql)).toEqual({
        [`season-import:t1:77:${NOW - 100}`]: NOW,
        [`roster:t1:77:${NOW - 100}`]: NOW,
        "schedule-check:t1:77:d2030-01-02": at(2030, 1, 2, 14),
        "preview:g1": NOW,
        "roster:t1:77:w2030-01-07": at(2030, 1, 7, 14),
      });
    }));

  it("plans a game's pre-game check six hours ahead, only inside two days, and not inside the six hours", () =>
    inServer((core, sql) => {
      seed(sql);
      const far = addGame(sql, NOW + 3 * DAY);
      const day = addGame(sql, NOW + DAY);
      const soon = addGame(sql, NOW + 3 * HOUR);
      plan(core);
      const ids = Object.keys(dues(sql));
      expect(dues(sql)[`schedule-check:t1:77:pre:${day.id}:${NOW + DAY}`]).toBe(
        NOW + DAY - 6 * HOUR,
      );
      expect(ids.some((id) => id.includes(`pre:${far.id}`))).toBe(false);
      expect(ids.some((id) => id.includes(`pre:${soon.id}`))).toBe(false);
    }));

  it("polls a finished game 30 minutes, 90 minutes and 3 hours after it ends, each only once the one before is settled", () =>
    inServer((core, sql) => {
      seed(sql);
      const game = addGame(sql, NOW - 2 * HOUR);
      const id = (part: string) => `results:${game.id}:${game.ends}:${part}`;
      const results = () =>
        Object.fromEntries(
          Object.entries(dues(sql)).filter(([key]) =>
            key.startsWith("results:"),
          ),
        );
      plan(core);
      expect(results()).toEqual({ [id("t1")]: game.ends + 30 * 60 });
      // Not before: the next poll waits for the first.
      plan(core, NOW + 60);
      expect(Object.keys(results())).toEqual([id("t1")]);
      sql.exec("UPDATE league_jobs SET state = 'done' WHERE id = ?", id("t1"));
      plan(core, NOW + HOUR);
      expect(results()).toEqual({
        [id("t1")]: game.ends + 30 * 60,
        [id("t2")]: game.ends + 90 * 60,
      });
      sql.exec("UPDATE league_jobs SET state = 'done' WHERE id = ?", id("t2"));
      plan(core, NOW + 2 * HOUR);
      sql.exec("UPDATE league_jobs SET state = 'done' WHERE id = ?", id("t3"));
      // After the last poll the settled pull is due at once, then the correction 48 hours after the end.
      plan(core, NOW + 4 * HOUR);
      expect(results()[id("settle")]).toBe(NOW + 4 * HOUR);
      expect(results()[id("correct")]).toBeUndefined();
      sql.exec(
        "UPDATE league_jobs SET state = 'done' WHERE id = ?",
        id("settle"),
      );
      plan(core, NOW + 5 * HOUR);
      expect(results()[id("correct")]).toBe(game.ends + 48 * HOUR);
    }));

  it("probes for the next season from 14 days before the last game, each Monday at 06:00", () =>
    inServer((core, sql) => {
      seed(sql, { last: NOW + 15 * DAY });
      plan(core);
      expect(
        Object.keys(dues(sql)).filter((id) => id.startsWith("season-probe")),
      ).toEqual([]);
      plan(core, NOW + 2 * DAY);
      expect(
        Object.fromEntries(
          Object.entries(dues(sql)).filter(([id]) =>
            id.startsWith("season-probe"),
          ),
        ),
      ).toEqual({
        "season-probe:t1:77:+1:2030-01-07": at(2030, 1, 7, 14),
        "season-probe:t1:77:+2:2030-01-07": at(2030, 1, 7, 14),
        "season-probe:t1:77:+3:2030-01-07": at(2030, 1, 7, 14),
      });
    }));

  it("plans nothing for a need the source has no job for, and the rest as usual", () =>
    inServer((core, sql) => {
      seed(sql);
      addGame(sql, NOW + 3 * DAY);
      answers.skip.add("roster");
      plan(core);
      expect(Object.keys(dues(sql)).sort()).toEqual([
        "preview:g1",
        "schedule-check:t1:77:d2030-01-02",
        `season-import:t1:77:${NOW - 100}`,
      ]);
      expect(asked.some((need) => need.kind === "roster")).toBe(true);
    }));

  it("plans nothing from a source with no job for any need", () =>
    inServer((core, sql) => {
      seed(sql);
      addGame(sql, NOW + 3 * DAY);
      for (const kind of [
        "season",
        "schedule",
        "results",
        "roster",
        "logo",
        "preview",
      ])
        answers.skip.add(kind);
      plan(core);
      expect(rows(sql)).toEqual([]);
      expect(asked.length).toBeGreaterThan(0);
    }));

  it("plans nothing for a team with no league source, and asks no source", () =>
    inServer((core, sql) => {
      seed(sql);
      addGame(sql, NOW + 3 * DAY);
      sql.exec(
        "UPDATE team_league_sources SET source = 'none' WHERE team_id = 't1'",
      );
      plan(core);
      sql.exec("DELETE FROM team_league_sources WHERE team_id = 't1'");
      plan(core);
      expect(rows(sql)).toEqual([]);
      expect(asked).toEqual([]);
    }));

  it("plans only the confirmation's jobs for a link whose planning is off", () =>
    inServer((core, sql) => {
      seed(sql);
      addGame(sql, NOW + 3 * DAY);
      sql.exec("UPDATE team_league_links SET sync = 'manual'");
      plan(core);
      expect(Object.keys(dues(sql)).sort()).toEqual([
        `roster:t1:77:${NOW - 100}`,
        `season-import:t1:77:${NOW - 100}`,
      ]);
    }));

  it("reads the cadence in the link's zone across a clock change", async () => {
    // Saturday 30 March 2030, 12:00 UTC: London's clocks go forward on Sunday at 01:00.
    const now = at(2030, 3, 30, 12);
    const due = (zone: string | null) =>
      inServer((core, sql) => {
        seed(sql);
        if (zone)
          sql.exec(
            "UPDATE team_league_sources SET zone = ? WHERE team_id = 't1'",
            zone,
          );
        addGame(sql, now + 3 * DAY);
        plan(core, now);
        return Object.fromEntries(
          Object.entries(dues(sql)).filter(([id]) => /:[dw]20/.test(id)),
        );
      });
    // 06:00 on Sunday is after the change (summer time); the Monday check too.
    expect(await due("Europe/London")).toEqual({
      "schedule-check:t1:77:d2030-03-31": at(2030, 3, 31, 5),
      "roster:t1:77:w2030-04-01": at(2030, 4, 1, 5),
    });
    // The default zone is Los Angeles, in summer time from 10 March.
    expect(await due(null)).toEqual({
      "schedule-check:t1:77:d2030-03-30": at(2030, 3, 30, 13),
      "roster:t1:77:w2030-04-01": at(2030, 4, 1, 13),
    });
  });

  it("names the day in the link's zone, not in UTC", () =>
    inServer((core, sql) => {
      seed(sql);
      sql.exec(
        "UPDATE team_league_sources SET zone = 'Pacific/Auckland' WHERE team_id = 't1'",
      );
      // 20:00 UTC on 1 January is 09:00 on 2 January in Auckland: the next 06:00 is on 3 January.
      addGame(sql, NOW + 3 * DAY);
      plan(core);
      expect(dues(sql)["schedule-check:t1:77:d2030-01-03"]).toBe(
        at(2030, 1, 2, 17),
      );
    }));

  it("plans nothing twice for a duplicate tick, or a tick before anything is due", () =>
    inServer((core, sql) => {
      seed(sql);
      addGame(sql, NOW + 3 * DAY);
      const gone = addGame(sql, NOW + DAY);
      plan(core);
      const first = rows(sql);
      expect(first.length).toBeGreaterThan(3);
      plan(core);
      expect(rows(sql)).toEqual(first);
      plan(core, NOW + 10);
      expect(rows(sql)).toEqual(first);
      expect(first.some((row) => row.id.includes(gone.id))).toBe(true);
    }));

  it("does not plan a job again once it has run", () =>
    inServer((core, sql) => {
      seed(sql);
      addGame(sql, NOW + 3 * DAY);
      plan(core);
      sql.exec("UPDATE league_jobs SET state = 'done'");
      const done = rows(sql);
      plan(core, NOW + 10);
      expect(rows(sql)).toEqual(done);
    }));

  it("leaves nothing half planned when a pass stops, and a later pass plans the same as a clean one", async () => {
    const clean = await inServer((core, sql) => {
      seed(sql);
      addGame(sql, NOW + 3 * DAY);
      addGame(sql, NOW + DAY);
      plan(core);
      return rows(sql);
    });
    const stub = stubOf();
    await inStub(stub, (core, sql) => {
      seed(sql);
      addGame(sql, NOW + 3 * DAY);
      addGame(sql, NOW + DAY);
      answers.failAt = 6;
      expect(() => core.storage.transactionSync(() => plan(core))).toThrow(
        "Stopped mid-plan.",
      );
      expect(rows(sql)).toEqual([]);
    });
    await evictDurableObject(stub);
    await inStub(stub, (core, sql) => {
      plan(core);
      expect(rows(sql)).toEqual(clean);
    });
  });

  it("goes on from the stored jobs after a restart", async () => {
    const stub = stubOf();
    const before = await inStub(stub, (core, sql) => {
      seed(sql);
      addGame(sql, NOW + 3 * DAY);
      plan(core);
      sql.exec(
        "UPDATE league_jobs SET state = 'done' WHERE id LIKE 'season-import:%'",
      );
      return rows(sql);
    });
    await evictDurableObject(stub);
    await inStub(stub, (core, sql) => {
      plan(core, NOW + 10);
      expect(rows(sql)).toEqual(before);
    });
  });
});

/** What `planJobs` stored for the fixed timeline before planning was split, captured from the unsplit code. */
const OLD = {
  full: {
    first: [
      'logo:khl:9941:990001:owls.png | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","file":"owls.png"}',
      'logo:khl:9941:990002:wolves.png | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990002","file":"wolves.png"}',
      'preview:g4 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g4","gameRef":"880004"}',
      'preview:g5 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g5","gameRef":"880005"}',
      'results:g1:1893524400:t1 | 5 | 1893526200 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","step":"ticker","gameId":"g1"}',
      'results:g3:1893618000:t1 | 5 | 1893619800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","step":"ticker","gameId":"g3"}',
      'results:g4:1893542400:t1 | 5 | 1893544200 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","step":"ticker","gameId":"g4"}',
      'roster:t1:77:1893527900 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'roster:t1:77:w2030-01-07 | 3 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'schedule-check:t1:77:d2030-01-02 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'schedule-check:t1:77:pre:g3:1893614400 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'season-import:t1:77:1893527900 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'season-probe:t1:77:+1:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":1}',
      'season-probe:t1:77:+2:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":2}',
      'season-probe:t1:77:+3:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":3}',
      'sheet-backfill:g2:1893527900:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g2:1893527900:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"summary","round":"backfill"}',
      'sheet-backfill:g2:1893527900:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"team-stats","round":"backfill"}',
      'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"first"}',
    ],
    second: [
      'logo:khl:9941:990001:owls.png | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","file":"owls.png"}',
      'logo:khl:9941:990002:wolves.png | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990002","file":"wolves.png"}',
      'preview:g4 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g4","gameRef":"880004"}',
      'preview:g5 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g5","gameRef":"880005"}',
      'results:g1:1893524400:t1 | 5 | 1893526200 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","step":"ticker","gameId":"g1"}',
      'results:g1:1893524400:t2 | 5 | 1893529800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","step":"ticker","gameId":"g1"}',
      'results:g3:1893618000:t1 | 5 | 1893619800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","step":"ticker","gameId":"g3"}',
      'results:g4:1893542400:t1 | 5 | 1893544200 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","step":"ticker","gameId":"g4"}',
      'roster:t1:77:1893527900 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'roster:t1:77:w2030-01-07 | 3 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'schedule-check:t1:77:d2030-01-02 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'schedule-check:t1:77:pre:g3:1893614400 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'season-import:t1:77:1893527900 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'season-probe:t1:77:+1:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":1}',
      'season-probe:t1:77:+2:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":2}',
      'season-probe:t1:77:+3:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":3}',
      'sheet-backfill:g2:1893527900:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g2:1893527900:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"summary","round":"backfill"}',
      'sheet-backfill:g2:1893527900:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"team-stats","round":"backfill"}',
      'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"first"}',
    ],
  },
  schedule: [
    'logo:khl:9941:990001:owls.png | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","file":"owls.png"}',
    'logo:khl:9941:990002:wolves.png | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990002","file":"wolves.png"}',
    'results:g1:1893524400:t1 | 5 | 1893526200 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","step":"ticker","gameId":"g1"}',
    'results:g3:1893618000:t1 | 5 | 1893619800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","step":"ticker","gameId":"g3"}',
    'results:g4:1893542400:t1 | 5 | 1893544200 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","step":"ticker","gameId":"g4"}',
    'schedule-check:t1:77:d2030-01-02 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'schedule-check:t1:77:pre:g3:1893614400 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'season-import:t1:77:1893527900 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'season-probe:t1:77:+1:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":1}',
    'season-probe:t1:77:+2:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":2}',
    'season-probe:t1:77:+3:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":3}',
  ],
  robots: [
    'preview:g4 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g4","gameRef":"880004"}',
    'preview:g5 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g5","gameRef":"880005"}',
    'results:g1:1893524400:t1 | 5 | 1893526200 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","step":"ticker","gameId":"g1"}',
    'results:g3:1893618000:t1 | 5 | 1893619800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","step":"ticker","gameId":"g3"}',
    'results:g4:1893542400:t1 | 5 | 1893544200 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","step":"ticker","gameId":"g4"}',
    'schedule-check:t1:77:d2030-01-02 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'schedule-check:t1:77:pre:g3:1893614400 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'season-import:t1:77:1893527900 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'season-probe:t1:77:+1:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":1}',
    'season-probe:t1:77:+2:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":2}',
    'season-probe:t1:77:+3:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":3}',
    'sheet-backfill:g2:1893527900:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"scoresheet","round":"backfill"}',
    'sheet-backfill:g2:1893527900:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"summary","round":"backfill"}',
    'sheet-backfill:g2:1893527900:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"team-stats","round":"backfill"}',
    'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"first"}',
  ],
};

describe("the Kraken Hockey League's jobs", () => {
  const LEAGUE = "9941";
  const SEASON = "77";
  const OURS = "990001";
  const THEIRS = "990002";
  const khlGame = (
    sql: SqlStorage,
    startsAt: number,
    opponentRef: string | null,
    status = "scheduled",
  ) =>
    addGame(sql, startsAt, opponentRef, {
      provider: "khl",
      league: LEAGUE,
      season: SEASON,
      status,
    });
  function timeline(sql: SqlStorage) {
    seed(sql, {
      provider: "khl",
      league: LEAGUE,
      season: SEASON,
      last: NOW + 5 * DAY,
    });
    sql.exec("UPDATE team_league_links SET league_team_ref = ?", OURS);
    for (const [ref, file] of [
      [OURS, "owls.png"],
      [THEIRS, "wolves.png"],
    ] as const)
      sql.exec(
        "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, logo_file, seen_at) VALUES ('khl', ?, ?, ?, ?, ?, 0)",
        LEAGUE,
        SEASON,
        ref,
        ref,
        file,
      );
    const running = khlGame(sql, NOW - 2 * HOUR, THEIRS);
    const final = khlGame(sql, NOW - 5 * HOUR, THEIRS, "final");
    khlGame(sql, NOW + DAY, THEIRS);
    khlGame(sql, NOW + 3 * HOUR, null);
    khlGame(sql, NOW + 5 * DAY, "990003");
    khlGame(sql, NOW + 30 * DAY, THEIRS);
    return { running, final };
  }
  /** One line a job: id, class, due time, state and payload as stored. */
  const stored = (sql: SqlStorage) =>
    allRows(sql).map(
      (row) =>
        `${row.id} | ${row.cls} | ${row.due_at} | ${row.state} | ${row.payload}`,
    );

  it("plans each need as before: full scope, a later tick, schedule scope and robots", async () => {
    const full = await inServer((core, sql) => {
      const { running, final } = timeline(sql);
      plan(core);
      const first = stored(sql);
      sql.exec(
        "UPDATE league_jobs SET state = 'done' WHERE id IN (?, ?)",
        `results:${running.id}:${running.ends}:t1`,
        `results:${final.id}:${final.ends}:t1`,
      );
      plan(core, NOW + HOUR);
      return { first, second: stored(sql) };
    });
    const schedule = await inServer((core, sql) => {
      timeline(sql);
      plan(core, NOW, { scope: "schedule", disallowed: [] });
      return stored(sql);
    });
    const robots = await inServer((core, sql) => {
      timeline(sql);
      plan(core, NOW, { scope: "full", disallowed: ["roster", "logo"] });
      return stored(sql);
    });
    expect({ full, schedule, robots }).toEqual(OLD);
  });
});
