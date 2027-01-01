import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { Temporal } from "@js-temporal/polyfill";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import type { Who } from "../src/team/games";
import { checkAgain, leagueJobResponse } from "../src/team/league/jobs";
import type { FeedResponse } from "../src/team/league/provider";
import { retireLeagueJobs } from "../src/team/league/retire";
import type { LeagueSource, Need, SourceJob } from "../src/team/league/source";
import type { Cadence } from "../src/team/league/sources";
import { SOURCE_RUNTIMES } from "../src/team/league/sources/runtimes";
import { type PlanGate as Gate, planJobs } from "../src/team/league/sync";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";

const s = (ms: number) => Math.floor(ms / 1000);
const HOUR = 3600;
const DAY = 24 * HOUR;
/** Tuesday 1 January 2030, 12:00 league time. */
const NOW = s(Date.UTC(2030, 0, 1, 20));
/** When the seeded link was confirmed: links are kept in milliseconds. */
const LINKED = (NOW - 100) * 1000;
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
  seasons: { probes: 3, order: (ref: string) => Number.parseInt(ref, 10) || 0 },
  cadence: {
    refresh: { every: "week", weekday: 1, hour: 6 },
    preGame: { before: 6 * HOUR, when: "uncovered" },
    postGame: { after: [3, 12, 24, 48] },
  } satisfies Cadence,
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
      case "post":
        return need.missing.includes("score")
          ? [
              {
                kind: "results",
                key: `${need.game.id}:${need.game.endsAt}`,
                cls: 5,
              },
            ]
          : [];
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

describe("a linked season that has not started", () => {
  it("waits for the season start before planning backfill and post-game sheet pages", async () => {
    const sheets = (sql: SqlStorage) =>
      allRows(sql)
        .filter((row) => ["sheet-backfill", "game-sheet"].includes(row.kind))
        .map((row) => row.kind);
    const planned = await inServer((core, sql) => {
      seed(sql, { provider: "khl", last: NOW + 30 * DAY });
      addGame(sql, NOW - 3 * DAY, null, { provider: "khl", status: "final" });
      addGame(sql, NOW - 5 * HOUR, null, { provider: "khl", status: "final" });
      sql.exec(
        "UPDATE team_league_links SET confirmed_at = ?",
        (NOW - DAY) * 1000,
      );
      sql.exec("UPDATE league_seasons SET started_at = NULL");
      plan(core);
      const before = sheets(sql);
      sql.exec("UPDATE league_seasons SET started_at = 1");
      plan(core);
      return { before, after: sheets(sql) };
    });
    expect(planned.before).toEqual([]);
    expect(new Set(planned.after)).toEqual(
      new Set(["sheet-backfill", "game-sheet"]),
    );
  });
});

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
    LINKED,
  );
  sql.exec(
    "INSERT INTO team_league_sources (team_id, source, set_by, set_at) VALUES ('t1', ?, 'm', 0) ON CONFLICT(team_id) DO UPDATE SET source = excluded.source",
    provider,
  );
  sql.exec(
    "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at, last_game_at, started_at) VALUES (?, ?, ?, 0, ?, 1)",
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
/** What the runner does with the jobs that are due by `now`: it sends them and they are done. */
const sendDue = (sql: SqlStorage, now: number) =>
  sql.exec(
    "UPDATE league_jobs SET state = 'done' WHERE state = 'due' AND due_at <= ?",
    now,
  );

describe("league planning cadence", () => {
  it("plans the confirmation's jobs at once and the schedule check at the next Monday 06:00 in the link's zone", () =>
    inServer((core, sql) => {
      seed(sql);
      addGame(sql, NOW + 3 * DAY);
      plan(core);
      expect(dues(sql)).toEqual({
        [`season-import:t1:77:${LINKED}`]: NOW,
        [`roster:t1:77:${LINKED}`]: NOW,
        "schedule-check:t1:77:w2030-01-07": at(2030, 1, 7, 14),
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

  it("leaves out the pre-game check of a game the rink schedule read inside the last three hours", () =>
    inServer((core, sql) => {
      seed(sql);
      const covered = addGame(sql, NOW + DAY);
      const bare = addGame(sql, NOW + DAY + HOUR);
      sql.exec(
        "INSERT INTO game_rink_events (team_id, company, event_id, game_id, side, starts_at, ends_at, rink, sheet, locker_room, opponent, changed_at, fetched_at, matched) VALUES ('t1', 'c', 'e1', ?, 'home', ?, ?, 'Pond', '', '', '', ?, ?, 'auto')",
        covered.id,
        NOW + DAY,
        NOW + DAY + 3600,
        NOW - 60,
        NOW - 60,
      );
      plan(core);
      const ids = Object.keys(dues(sql));
      expect(ids.some((id) => id.includes(`pre:${covered.id}`))).toBe(false);
      expect(ids.some((id) => id.includes(`pre:${bare.id}`))).toBe(true);
    }));

  describe("rounds after a game", () => {
    const results = (sql: SqlStorage) =>
      Object.fromEntries(
        Object.entries(dues(sql)).filter(([key]) => key.startsWith("results:")),
      );
    const round = (game: { id: string; ends: number }, name: string) =>
      `results:${game.id}:${game.ends}:${name}`;
    const finish = (sql: SqlStorage, id: string, source = "league") =>
      sql.exec(
        "UPDATE games SET status = 'final', goals_for = 3, goals_against = 2, result_source = ? WHERE id = ?",
        source,
        id,
      );

    it("reads nothing before 3 hours and then the latest passed round at its absolute time, never a burst", () =>
      inServer((core, sql) => {
        seed(sql);
        const game = addGame(sql, NOW - 2 * HOUR - 2 * HOUR);
        // Ended 3 hours ago minus nothing yet: h3 is the first round.
        plan(core, game.ends + 3 * HOUR - 1);
        expect(results(sql)).toEqual({});
        plan(core, game.ends + 3 * HOUR);
        expect(results(sql)).toEqual({
          [round(game, "h3")]: game.ends + 3 * HOUR,
        });
        // Found 13 hours after the end: h12 only, not h3 again.
        const late = addGame(sql, NOW - 14 * HOUR);
        plan(core, late.ends + 13 * HOUR);
        expect(
          Object.keys(results(sql)).filter((id) => id.includes(late.id)),
        ).toEqual([round(late, "h12")]);
        expect(results(sql)[round(late, "h12")]).toBe(late.ends + 12 * HOUR);
      }));

    it("moves on to h12, h24 and h48 as each time passes while the score is missing", () =>
      inServer((core, sql) => {
        seed(sql);
        const game = addGame(sql, NOW - 5 * HOUR);
        for (const hours of [3, 12, 24, 48]) {
          plan(core, game.ends + hours * HOUR);
          sendDue(sql, game.ends + hours * HOUR);
        }
        expect(Object.keys(results(sql)).sort()).toEqual(
          ["h12", "h24", "h3", "h48"].map((name) => round(game, name)),
        );
        expect(results(sql)[round(game, "h48")]).toBe(game.ends + 48 * HOUR);
      }));

    it("stops once the league's score is in, and for a game that is not scheduled or final", () =>
      inServer((core, sql) => {
        seed(sql);
        const game = addGame(sql, NOW - 5 * HOUR);
        const gone = addGame(sql, NOW - 5 * HOUR, null, {
          status: "cancelled",
        });
        plan(core, game.ends + 3 * HOUR);
        expect(Object.keys(results(sql))).toEqual([round(game, "h3")]);
        finish(sql, game.id);
        plan(core, game.ends + 12 * HOUR);
        plan(core, game.ends + 24 * HOUR);
        expect(Object.keys(results(sql))).toEqual([round(game, "h3")]);
        expect(gone.id).toBeDefined();
      }));

    it("keeps reading while the result is a person's, and stops when one is held for an answer", () =>
      inServer((core, sql) => {
        seed(sql);
        const game = addGame(sql, NOW - 5 * HOUR);
        finish(sql, game.id, "ca");
        plan(core, game.ends + 3 * HOUR);
        sendDue(sql, game.ends + 3 * HOUR);
        expect(Object.keys(results(sql))).toEqual([round(game, "h3")]);
        sql.exec(
          "INSERT INTO league_review (id, game_id, team_id, kind, subject, detail, created_at, updated_at) VALUES ('r1', ?, 't1', 'result', ?, '{}', 0, 0)",
          game.id,
          `game:${game.id}`,
        );
        plan(core, game.ends + 12 * HOUR);
        expect(Object.keys(results(sql))).toEqual([round(game, "h3")]);
        // A kept score was fetched and decided: the score counts as in, so the league is not asked for it again.
        sql.exec("UPDATE league_review SET decision = 'keep'");
        plan(core, game.ends + 24 * HOUR);
        expect(Object.keys(results(sql))).toEqual([round(game, "h3")]);
        // A keep set aside by a later difference is a person's result again: the league is asked once more.
        sql.exec(
          "UPDATE league_review SET detail = json_set(detail, '$.superseded', 1)",
        );
        plan(core, game.ends + 24 * HOUR);
        expect(Object.keys(results(sql)).sort()).toEqual([
          round(game, "h24"),
          round(game, "h3"),
        ]);
      }));

    it("reads nothing a day after the last round, and nothing for a game that has not ended", () =>
      inServer((core, sql) => {
        seed(sql);
        const old = addGame(sql, NOW - 5 * DAY);
        const soon = addGame(sql, NOW + HOUR);
        plan(core);
        expect(
          Object.keys(results(sql)).filter(
            (id) => id.includes(old.id) || id.includes(soon.id),
          ),
        ).toEqual([]);
        plan(core, old.ends + 48 * HOUR + DAY + 1);
        expect(
          Object.keys(results(sql)).some((id) => id.includes(old.id)),
        ).toBe(false);
        plan(core, old.ends + 48 * HOUR + DAY - 1);
        expect(results(sql)[round(old, "h48")]).toBe(old.ends + 48 * HOUR);
      }));

    it("counts each round in absolute hours across a clock change", () =>
      inServer((core, sql) => {
        seed(sql);
        sql.exec(
          "UPDATE team_league_sources SET zone = 'Europe/London' WHERE team_id = 't1'",
        );
        // London's clocks go forward at 01:00 UTC on 31 March 2030: a game ending at 22:00 UTC on the 30th.
        const game = addGame(sql, at(2030, 3, 30, 21));
        plan(core, game.ends + 24 * HOUR);
        expect(results(sql)[round(game, "h24")]).toBe(at(2030, 3, 31, 22));
        expect(at(2030, 3, 31, 22) - game.ends).toBe(24 * HOUR);
      }));

    it("reads one round at a time for a game: the next round replaces one not yet sent or retrying, and waits for one in flight", () =>
      inServer((core, sql) => {
        seed(sql);
        const game = addGame(sql, NOW - 5 * HOUR);
        const state = (name: string) =>
          sql
            .exec<{ state: string }>(
              "SELECT state FROM league_jobs WHERE id = ?",
              round(game, name),
            )
            .toArray()[0]?.state;
        plan(core, game.ends + 3 * HOUR);
        // The 3-hour round is still waiting for its answer when the next round's time comes: the next waits.
        sql.exec(
          "UPDATE league_jobs SET state = 'waiting' WHERE id = ?",
          round(game, "h3"),
        );
        plan(core, game.ends + 12 * HOUR);
        expect(state("h3")).toBe("waiting");
        expect(state("h12")).toBeUndefined();
        // It answers: the next is planned.
        sql.exec(
          "UPDATE league_jobs SET state = 'done' WHERE id = ?",
          round(game, "h3"),
        );
        plan(core, game.ends + 12 * HOUR);
        expect(state("h3")).toBe("done");
        expect(state("h12")).toBe("due");
        // Retrying (attempts 2) when the 24-hour round comes: it is dropped for the new round.
        sql.exec(
          "UPDATE league_jobs SET attempts = 2 WHERE id = ?",
          round(game, "h12"),
        );
        plan(core, game.ends + 24 * HOUR);
        expect(state("h12")).toBeUndefined();
        expect(state("h24")).toBe("due");
        expect(state("h3")).toBe("done");
        // Planning again changes nothing.
        const before = rows(sql);
        plan(core, game.ends + 24 * HOUR);
        expect(rows(sql)).toEqual(before);
      }));

    it("plans nothing twice for a duplicate tick and the same after a restart", async () => {
      const stub = stubOf();
      const game = { id: "g1", ends: 0 };
      const before = await inStub(stub, (core, sql) => {
        seed(sql);
        const added = addGame(sql, NOW - 5 * HOUR);
        game.ends = added.ends;
        plan(core, added.ends + 12 * HOUR);
        plan(core, added.ends + 12 * HOUR);
        return rows(sql);
      });
      expect(before.map((row) => row.id)).toContain(round(game, "h12"));
      await evictDurableObject(stub);
      await inStub(stub, (core, sql) => {
        plan(core, game.ends + 12 * HOUR + 10);
        expect(rows(sql)).toEqual(before);
      });
    });

    it("never plans a retired shape", () =>
      inServer((core, sql) => {
        seed(sql);
        const game = addGame(sql, NOW - 5 * HOUR);
        for (const hours of [3, 12, 24, 48, 80])
          plan(core, game.ends + hours * HOUR);
        plan(core, NOW);
        for (const row of allRows(sql)) expect(row.id).not.toMatch(GONE);
      }));
  });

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
        "schedule-check:t1:77:w2030-01-07",
        `season-import:t1:77:${LINKED}`,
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
        `roster:t1:77:${LINKED}`,
        `season-import:t1:77:${LINKED}`,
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
    // Monday 06:00 is after the change (summer time).
    expect(await due("Europe/London")).toEqual({
      "schedule-check:t1:77:w2030-04-01": at(2030, 4, 1, 5),
      "roster:t1:77:w2030-04-01": at(2030, 4, 1, 5),
    });
    // The default zone is Los Angeles, in summer time from 10 March.
    expect(await due(null)).toEqual({
      "schedule-check:t1:77:w2030-04-01": at(2030, 4, 1, 13),
      "roster:t1:77:w2030-04-01": at(2030, 4, 1, 13),
    });
  });

  it("plans the Monday refresh and the rounds in Los Angeles across both clock changes", async () => {
    const la = (local: string) =>
      s(
        Temporal.ZonedDateTime.from(`${local}[America/Los_Angeles]`)
          .epochMilliseconds,
      );
    const cases = [
      // Saturday before the clocks go forward on 10 March: Monday 06:00 is PDT (UTC-7).
      {
        now: at(2030, 3, 9, 20),
        monday: "2030-03-11",
        due: la("2030-03-11T06:00"),
      },
      // Saturday before they go back on 3 November: Monday 06:00 is PST (UTC-8).
      {
        now: at(2030, 11, 2, 20),
        monday: "2030-11-04",
        due: la("2030-11-04T06:00"),
      },
    ];
    expect(cases.map(({ due: at }) => at)).toEqual([
      at(2030, 3, 11, 13),
      at(2030, 11, 4, 14),
    ]);
    for (const { now, monday, due } of cases) {
      const planned = await inServer((core, sql) => {
        seed(sql, { last: now + 30 * DAY });
        addGame(sql, now + 3 * DAY);
        plan(core, now);
        return dues(sql);
      });
      expect(planned[`schedule-check:t1:77:w${monday}`]).toBe(due);
      expect(planned[`roster:t1:77:w${monday}`]).toBe(due);
    }
    // A game ending an hour before the clocks change: each round is that many hours later, not that many hours on the wall clock.
    const ends = la("2030-03-10T01:00");
    for (const hours of [3, 12, 24, 48]) {
      const planned = await inServer((core, sql) => {
        seed(sql, { last: ends + 30 * DAY });
        const game = addGame(sql, ends - HOUR);
        plan(core, ends + hours * HOUR);
        return dues(sql)[`results:${game.id}:${game.ends}:h${hours}`];
      });
      const instant = Temporal.Instant.fromEpochMilliseconds(ends * 1000)
        .add({ hours })
        .toZonedDateTimeISO("America/Los_Angeles");
      expect(planned).toBe(s(instant.epochMilliseconds));
    }
    // 24 hours after 01:00 PST on the 10th is 02:00 PDT on the 11th.
    expect(
      Temporal.Instant.fromEpochMilliseconds((ends + 24 * HOUR) * 1000)
        .toZonedDateTimeISO("America/Los_Angeles")
        .toPlainTime()
        .toString(),
    ).toBe("02:00:00");
    // The same in November: 24 hours after 00:30 PDT on 3 November is 23:30 PST that evening.
    const fall = la("2030-11-03T00:30");
    const planned = await inServer((core, sql) => {
      seed(sql, { last: fall + 30 * DAY });
      const game = addGame(sql, fall - HOUR);
      plan(core, fall + 24 * HOUR);
      return dues(sql)[`results:${game.id}:${game.ends}:h24`];
    });
    expect(planned).toBe(fall + 24 * HOUR);
    expect(
      Temporal.Instant.fromEpochMilliseconds((planned ?? 0) * 1000)
        .toZonedDateTimeISO("America/Los_Angeles")
        .toPlainTime()
        .toString(),
    ).toBe("23:30:00");
  });

  it("names the day in the link's zone, not in UTC", () =>
    inServer((core, sql) => {
      seed(sql);
      sql.exec(
        "UPDATE team_league_sources SET zone = 'Pacific/Auckland' WHERE team_id = 't1'",
      );
      // 20:00 UTC on 1 January is 09:00 on 2 January in Auckland: the next Monday 06:00 is on 7 January there.
      addGame(sql, NOW + 3 * DAY);
      plan(core);
      expect(dues(sql)["schedule-check:t1:77:w2030-01-07"]).toBe(
        at(2030, 1, 6, 17),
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

/**
 * The ids the cadence retired (design 3.1): a daily schedule check, the early polls, the settled pull and correction
 * of a result, and the old sheet rounds. The planner emits none of them.
 */
const GONE =
  /^(schedule-check:.*:d\d{4}-\d\d-\d\d$|results:.*:(t[123]|csv|late|settle|correct|poll)$|game-sheet:[^:]+:(final|r12|r48|late-[^:]+):)/;

/** What `planJobs` stores for the fixed timeline under the cadence (LC1). Before it, equal to the code at 97230ed; every changed line is listed in the PR. */
const V2 = {
  full: {
    first: [
      'logo:khl:9941:990001:owls.png | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","file":"owls.png"}',
      'logo:khl:9941:990002:wolves.png | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990002","file":"wolves.png"}',
      'preview:g4 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g4","gameRef":"880004"}',
      'preview:g5 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g5","gameRef":"880005"}',
      'results:g1:1893524400:h1 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","step":"ticker","gameId":"g1"}',
      'roster:t1:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'roster:t1:77:w2030-01-07 | 3 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'schedule-check:t1:77:pre:g3:1893614400 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'schedule-check:t1:77:w2030-01-07 | 5 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'season-probe:t1:77:+1:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":1}',
      'season-probe:t1:77:+2:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":2}',
      'season-probe:t1:77:+3:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":3}',
      'sheet-backfill:g2:1893527900000:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g2:1893527900000:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"summary","round":"backfill"}',
      'sheet-backfill:g2:1893527900000:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"team-stats","round":"backfill"}',
      'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"first"}',
    ],
    second: [
      'logo:khl:9941:990001:owls.png | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","file":"owls.png"}',
      'logo:khl:9941:990002:wolves.png | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990002","file":"wolves.png"}',
      'preview:g4 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g4","gameRef":"880004"}',
      'preview:g5 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g5","gameRef":"880005"}',
      'results:g1:1893524400:h2 | 5 | 1893531600 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","step":"ticker","gameId":"g1"}',
      'roster:t1:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'roster:t1:77:w2030-01-07 | 3 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'schedule-check:t1:77:pre:g3:1893614400 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'schedule-check:t1:77:w2030-01-07 | 5 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'season-probe:t1:77:+1:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":1}',
      'season-probe:t1:77:+2:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":2}',
      'season-probe:t1:77:+3:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":3}',
      'sheet-backfill:g2:1893527900000:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g2:1893527900000:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"summary","round":"backfill"}',
      'sheet-backfill:g2:1893527900000:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"team-stats","round":"backfill"}',
      'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"first"}',
    ],
  },
  schedule: [
    'logo:khl:9941:990001:owls.png | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","file":"owls.png"}',
    'logo:khl:9941:990002:wolves.png | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990002","file":"wolves.png"}',
    'results:g1:1893524400:h1 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","step":"ticker","gameId":"g1"}',
    'schedule-check:t1:77:pre:g3:1893614400 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'schedule-check:t1:77:w2030-01-07 | 5 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'season-probe:t1:77:+1:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":1}',
    'season-probe:t1:77:+2:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":2}',
    'season-probe:t1:77:+3:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":3}',
  ],
  robots: [
    'preview:g4 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g4","gameRef":"880004"}',
    'preview:g5 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g5","gameRef":"880005"}',
    'results:g1:1893524400:h1 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","step":"ticker","gameId":"g1"}',
    'schedule-check:t1:77:pre:g3:1893614400 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'schedule-check:t1:77:w2030-01-07 | 5 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'season-probe:t1:77:+1:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":1}',
    'season-probe:t1:77:+2:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":2}',
    'season-probe:t1:77:+3:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":3}',
    'sheet-backfill:g2:1893527900000:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"scoresheet","round":"backfill"}',
    'sheet-backfill:g2:1893527900000:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"summary","round":"backfill"}',
    'sheet-backfill:g2:1893527900000:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"team-stats","round":"backfill"}',
    'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"first"}',
  ],
};

/** What `planJobs` stores for the other branches under the cadence (LC1): several links, a manual link, logos, probes, result rounds and gates. Rows left by earlier runs, including retired shapes, are untouched (LC2 retires them). */
const V2_BRANCHES = {
  links: {
    first: [
      'preview:g1 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g1","gameRef":"880001"}',
      'preview:g2 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002"}',
      'preview:g3 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g3","gameRef":"880003"}',
      'preview:g4 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"78","leagueTeamRef":"990011","gameId":"g4","gameRef":"880004"}',
      'roster:t1:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'roster:t1:77:w2030-01-07 | 3 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'roster:t1:78:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"78","leagueTeamRef":"990011"}',
      'roster:t1:78:w2030-01-07 | 3 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"78","leagueTeamRef":"990011"}',
      'roster:t2:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990012"}',
      'schedule-check:t1:77:pre:g2:1893636000 | 5 | 1893614400 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'schedule-check:t1:77:pre:g3:1893700800 | 5 | 1893679200 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'schedule-check:t1:77:w2030-01-07 | 5 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'schedule-check:t1:78:w2030-01-07 | 5 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"78","leagueTeamRef":"990011"}',
      'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'season-import:t1:78:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"78","leagueTeamRef":"990011"}',
      'season-import:t2:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990012"}',
      'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"78","leagueTeamRef":"","pageNumber":1,"round":"first"}',
    ],
    second: [
      'preview:g1 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g1","gameRef":"880001"}',
      'preview:g2 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002"}',
      'preview:g3 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g3","gameRef":"880003"}',
      'preview:g4 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"78","leagueTeamRef":"990011","gameId":"g4","gameRef":"880004"}',
      'roster:t1:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'roster:t1:77:w2030-01-07 | 3 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'roster:t1:78:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"78","leagueTeamRef":"990011"}',
      'roster:t1:78:w2030-01-07 | 3 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"78","leagueTeamRef":"990011"}',
      'roster:t2:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990012"}',
      'schedule-check:t1:77:pre:g2:1893636000 | 5 | 1893614400 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'schedule-check:t1:77:pre:g3:1893700800 | 5 | 1893679200 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'schedule-check:t1:77:w2030-01-07 | 5 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'schedule-check:t1:78:w2030-01-07 | 5 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"78","leagueTeamRef":"990011"}',
      'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'season-import:t1:78:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"78","leagueTeamRef":"990011"}',
      'season-import:t2:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990012"}',
      'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"78","leagueTeamRef":"","pageNumber":1,"round":"first"}',
    ],
  },
  logos: [
    'logo:khl:9941:990001:owls.png:w2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","file":"owls.png"}',
    "logo:khl:9941:990003:hawks.png | 1 | 1893528000 | due | {}",
    'roster:t1:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'roster:t1:77:w2030-01-07 | 3 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'schedule-check:t1:77:pre:g1:1893614400 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'schedule-check:t1:77:pre:g2:1893700800 | 5 | 1893679200 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'schedule-check:t1:77:w2030-01-07 | 5 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"first"}',
  ],
  monthly: [
    'roster:t1:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
    'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
    'season-probe:t1:77:+1:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","probe":1}',
    'season-probe:t1:77:+2:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","probe":2}',
    'season-probe:t1:77:+3:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","probe":3}',
  ],
  unnumbered: [
    'roster:t1:2030W:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"2030W","leagueTeamRef":"T1"}',
    'season-import:t1:2030W:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"2030W","leagueTeamRef":"T1"}',
  ],
  lateOnly: [
    'results:g1:1893459600:h12 | 4 | 1893502800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","step":"ticker","gameId":"g1"}',
    'roster:t1:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
    'schedule-check:t1:77:w2030-01-07 | 2 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
    'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
    'season-probe:t1:77:+1:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","probe":1}',
    'season-probe:t1:77:+2:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","probe":2}',
    'season-probe:t1:77:+3:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","probe":3}',
    'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"first"}',
  ],
  chains: [
    'results:g1:1893520800:h2 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","step":"ticker","gameId":"g1"}',
    "results:g1:1893520800:t1 | 5 | 0 | done | {}",
    "results:g1:1893520800:t2 | 5 | 0 | failed | {}",
    "results:g1:1893520800:t3 | 5 | 0 | skipped | {}",
    "results:g2:1893513600:t1 | 5 | 0 | done | {}",
    "results:g3:1893510000:csv | 5 | 0 | done | {}",
    'results:g3:1893510000:h3 | 5 | 1893520800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","step":"ticker","gameId":"g3"}',
    "results:g3:1893510000:t1 | 5 | 0 | done | {}",
    "results:g3:1893510000:t2 | 5 | 0 | done | {}",
    "results:g3:1893510000:t3 | 5 | 0 | done | {}",
    "results:g4:1893502800:t1 | 5 | 0 | done | {}",
    'roster:t1:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
    'schedule-check:t1:77:w2030-01-07 | 2 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
    "season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {}",
    'season-probe:t1:77:+1:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","probe":1}',
    'season-probe:t1:77:+2:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","probe":2}',
    'season-probe:t1:77:+3:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","probe":3}',
    'sheet-backfill:g2:1893527900000:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g2","gameRef":"880002","page":"scoresheet","round":"backfill"}',
    'sheet-backfill:g2:1893527900000:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g2","gameRef":"880002","page":"summary","round":"backfill"}',
    'sheet-backfill:g2:1893527900000:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g2","gameRef":"880002","page":"team-stats","round":"backfill"}',
    'sheet-backfill:g4:1893527900000:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g4","gameRef":"880004","page":"scoresheet","round":"backfill"}',
    'sheet-backfill:g4:1893527900000:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g4","gameRef":"880004","page":"summary","round":"backfill"}',
    'sheet-backfill:g4:1893527900000:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g4","gameRef":"880004","page":"team-stats","round":"backfill"}',
    'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"first"}',
  ],
  scoped: [
    'logo:khl:9941:990001:owls.png | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","file":"owls.png"}',
    'logo:khl:9941:990002:wolves.png | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990002","file":"wolves.png"}',
    'schedule-check:t1:77:pre:g3:1893614400 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'schedule-check:t1:77:w2030-01-07 | 5 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'season-probe:t1:77:+1:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":1}',
    'season-probe:t1:77:+2:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":2}',
    'season-probe:t1:77:+3:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","probe":3}',
  ],
  barred: [
    'logo:khl:9941:990001:owls.png | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","file":"owls.png"}',
    'logo:khl:9941:990002:wolves.png | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990002","file":"wolves.png"}',
    'results:g1:1893524400:h1 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","step":"ticker","gameId":"g1"}',
    'roster:t1:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'roster:t1:77:w2030-01-07 | 3 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    'sheet-backfill:g2:1893527900000:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"scoresheet","round":"backfill"}',
    'sheet-backfill:g2:1893527900000:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"summary","round":"backfill"}',
    'sheet-backfill:g2:1893527900000:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"team-stats","round":"backfill"}',
    'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"first"}',
  ],
};

/** What `planJobs` stores for post-game sheet rounds, backfill, suspensions paging and season probes under the cadence (LC1). */
const V2_SHEETS = {
  rounds: {
    first: [
      'game-sheet:g1:h3:scoresheet | 5 | 1893524400 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g1","gameRef":"880001","page":"scoresheet","round":"h3"}',
      'game-sheet:g1:h3:summary | 5 | 1893524400 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g1","gameRef":"880001","page":"summary","round":"h3"}',
      'game-sheet:g1:h3:team-stats | 4 | 1893524400 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g1","gameRef":"880001","page":"team-stats","round":"h3"}',
      'game-sheet:g2:h48:scoresheet | 2 | 1893441600 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"scoresheet","round":"h48"}',
      'game-sheet:g2:h48:summary | 2 | 1893441600 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"summary","round":"h48"}',
      'game-sheet:g2:h48:team-stats | 2 | 1893441600 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"team-stats","round":"h48"}',
      "game-sheet:g2:r48:summary | 5 | 0 | done | {}",
      "game-sheet:g3:r48:summary | 5 | 0 | done | {}",
      "game-sheet:g4:r48:summary | 5 | 0 | done | {}",
      "game-sheet:g5:final:scoresheet | 5 | 0 | done | {}",
      "game-sheet:g5:final:summary | 5 | 0 | skipped | {}",
      "game-sheet:g5:r48:summary | 5 | 0 | done | {}",
      "game-sheet:g7:r48:summary | 5 | 0 | done | {}",
      'roster:t1:77:1890936000000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'season-import:t1:77:1890936000000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"first"}',
    ],
    second: [
      'game-sheet:g1:h12:scoresheet | 4 | 1893556800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g1","gameRef":"880001","page":"scoresheet","round":"h12"}',
      'game-sheet:g1:h12:summary | 4 | 1893556800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g1","gameRef":"880001","page":"summary","round":"h12"}',
      'game-sheet:g1:h12:team-stats | 4 | 1893556800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g1","gameRef":"880001","page":"team-stats","round":"h12"}',
      'game-sheet:g1:h3:summary | 5 | 1893524400 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g1","gameRef":"880001","page":"summary","round":"h3"}',
      'game-sheet:g2:h48:scoresheet | 2 | 1893441600 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"scoresheet","round":"h48"}',
      'game-sheet:g2:h48:summary | 2 | 1893441600 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"summary","round":"h48"}',
      'game-sheet:g2:h48:team-stats | 2 | 1893441600 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001","gameId":"g2","gameRef":"880002","page":"team-stats","round":"h48"}',
      "game-sheet:g2:r48:summary | 5 | 0 | done | {}",
      "game-sheet:g3:r48:summary | 5 | 0 | done | {}",
      "game-sheet:g4:r48:summary | 5 | 0 | done | {}",
      "game-sheet:g5:final:scoresheet | 5 | 0 | done | {}",
      "game-sheet:g5:final:summary | 5 | 0 | skipped | {}",
      "game-sheet:g5:r48:summary | 5 | 0 | done | {}",
      "game-sheet:g7:r48:summary | 5 | 0 | done | {}",
      'roster:t1:77:1890936000000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'season-import:t1:77:1890936000000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"first"}',
    ],
  },
  gated: {
    schedule: [
      'season-import:t1:77:1890936000000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
    ],
    teamStats: [
      'roster:t1:77:1890936000000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'season-import:t1:77:1890936000000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"first"}',
    ],
    suspensions: [
      'game-sheet:g1:h3:scoresheet | 5 | 1893524400 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g1","gameRef":"880001","page":"scoresheet","round":"h3"}',
      'game-sheet:g1:h3:summary | 5 | 1893524400 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g1","gameRef":"880001","page":"summary","round":"h3"}',
      'game-sheet:g1:h3:team-stats | 4 | 1893524400 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g1","gameRef":"880001","page":"team-stats","round":"h3"}',
      'roster:t1:77:1890936000000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'season-import:t1:77:1890936000000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"first"}',
    ],
  },
  backfill: {
    first: [
      'roster:t1:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'sheet-backfill:g10:1893527900000:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g10","gameRef":"880010","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g10:1893527900000:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g10","gameRef":"880010","page":"summary","round":"backfill"}',
      'sheet-backfill:g10:1893527900000:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g10","gameRef":"880010","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g11:1893527900000:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g11","gameRef":"880011","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g11:1893527900000:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g11","gameRef":"880011","page":"summary","round":"backfill"}',
      'sheet-backfill:g11:1893527900000:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g11","gameRef":"880011","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g12:1893527900000:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g12","gameRef":"880012","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g12:1893527900000:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g12","gameRef":"880012","page":"summary","round":"backfill"}',
      'sheet-backfill:g12:1893527900000:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g12","gameRef":"880012","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g13:1893527900000:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g13","gameRef":"880013","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g13:1893527900000:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g13","gameRef":"880013","page":"summary","round":"backfill"}',
      'sheet-backfill:g13:1893527900000:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g13","gameRef":"880013","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g14:1893527900000:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g14","gameRef":"880014","page":"scoresheet","round":"backfill"}',
      "sheet-backfill:g14:1893527900000:summary | 0 | 1893528000 | due | {}",
      'sheet-backfill:g14:1893527900000:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g14","gameRef":"880014","page":"team-stats","round":"backfill"}',
      "sheet-backfill:g15:1893527900000:summary | 0 | 0 | skipped | {}",
      "sheet-backfill:g16:1893527900000:scoresheet | 0 | 0 | failed | {}",
      "sheet-backfill:g16:1893527900000:summary | 0 | 0 | done | {}",
      'sheet-backfill:g2:1893527900000:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g2","gameRef":"880002","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g2:1893527900000:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g2","gameRef":"880002","page":"summary","round":"backfill"}',
      'sheet-backfill:g2:1893527900000:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g2","gameRef":"880002","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g3:1893527900000:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g3","gameRef":"880003","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g3:1893527900000:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g3","gameRef":"880003","page":"summary","round":"backfill"}',
      'sheet-backfill:g3:1893527900000:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g3","gameRef":"880003","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g4:1893527900000:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g4","gameRef":"880004","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g4:1893527900000:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g4","gameRef":"880004","page":"summary","round":"backfill"}',
      'sheet-backfill:g4:1893527900000:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g4","gameRef":"880004","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g5:1893527900000:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g5","gameRef":"880005","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g5:1893527900000:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g5","gameRef":"880005","page":"summary","round":"backfill"}',
      'sheet-backfill:g5:1893527900000:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g5","gameRef":"880005","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g6:1893527900000:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g6","gameRef":"880006","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g6:1893527900000:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g6","gameRef":"880006","page":"summary","round":"backfill"}',
      'sheet-backfill:g6:1893527900000:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g6","gameRef":"880006","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g7:1893527900000:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g7","gameRef":"880007","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g7:1893527900000:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g7","gameRef":"880007","page":"summary","round":"backfill"}',
      'sheet-backfill:g7:1893527900000:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g7","gameRef":"880007","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g8:1893527900000:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g8","gameRef":"880008","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g8:1893527900000:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g8","gameRef":"880008","page":"summary","round":"backfill"}',
      'sheet-backfill:g8:1893527900000:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g8","gameRef":"880008","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g9:1893527900000:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g9","gameRef":"880009","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g9:1893527900000:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g9","gameRef":"880009","page":"summary","round":"backfill"}',
      'sheet-backfill:g9:1893527900000:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g9","gameRef":"880009","page":"team-stats","round":"backfill"}',
      'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"first"}',
    ],
    nextDay: [
      'roster:t1:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'sheet-backfill:g10:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g10","gameRef":"880010","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g10:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g10","gameRef":"880010","page":"summary","round":"backfill"}',
      'sheet-backfill:g10:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g10","gameRef":"880010","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g11:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g11","gameRef":"880011","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g11:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g11","gameRef":"880011","page":"summary","round":"backfill"}',
      'sheet-backfill:g11:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g11","gameRef":"880011","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g12:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g12","gameRef":"880012","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g12:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g12","gameRef":"880012","page":"summary","round":"backfill"}',
      'sheet-backfill:g12:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g12","gameRef":"880012","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g13:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g13","gameRef":"880013","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g13:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g13","gameRef":"880013","page":"summary","round":"backfill"}',
      'sheet-backfill:g13:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g13","gameRef":"880013","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g14:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g14","gameRef":"880014","page":"scoresheet","round":"backfill"}',
      "sheet-backfill:g14:1893527900000:summary | 0 | 1893528000 | done | {}",
      'sheet-backfill:g14:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g14","gameRef":"880014","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g15:1893527900000:scoresheet | 0 | 1893614400 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g15","gameRef":"880015","page":"scoresheet","round":"backfill"}',
      "sheet-backfill:g15:1893527900000:summary | 0 | 0 | done | {}",
      'sheet-backfill:g15:1893527900000:team-stats | 0 | 1893614400 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g15","gameRef":"880015","page":"team-stats","round":"backfill"}',
      "sheet-backfill:g16:1893527900000:scoresheet | 0 | 0 | done | {}",
      "sheet-backfill:g16:1893527900000:summary | 0 | 0 | done | {}",
      'sheet-backfill:g16:1893527900000:team-stats | 0 | 1893614400 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g16","gameRef":"880016","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g2:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g2","gameRef":"880002","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g2:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g2","gameRef":"880002","page":"summary","round":"backfill"}',
      'sheet-backfill:g2:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g2","gameRef":"880002","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g3:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g3","gameRef":"880003","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g3:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g3","gameRef":"880003","page":"summary","round":"backfill"}',
      'sheet-backfill:g3:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g3","gameRef":"880003","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g4:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g4","gameRef":"880004","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g4:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g4","gameRef":"880004","page":"summary","round":"backfill"}',
      'sheet-backfill:g4:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g4","gameRef":"880004","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g5:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g5","gameRef":"880005","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g5:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g5","gameRef":"880005","page":"summary","round":"backfill"}',
      'sheet-backfill:g5:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g5","gameRef":"880005","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g6:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g6","gameRef":"880006","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g6:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g6","gameRef":"880006","page":"summary","round":"backfill"}',
      'sheet-backfill:g6:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g6","gameRef":"880006","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g7:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g7","gameRef":"880007","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g7:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g7","gameRef":"880007","page":"summary","round":"backfill"}',
      'sheet-backfill:g7:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g7","gameRef":"880007","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g8:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g8","gameRef":"880008","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g8:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g8","gameRef":"880008","page":"summary","round":"backfill"}',
      'sheet-backfill:g8:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g8","gameRef":"880008","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g9:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g9","gameRef":"880009","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g9:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g9","gameRef":"880009","page":"summary","round":"backfill"}',
      'sheet-backfill:g9:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g9","gameRef":"880009","page":"team-stats","round":"backfill"}',
      'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"first"}',
    ],
    third: [
      'roster:t1:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'sheet-backfill:g10:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g10","gameRef":"880010","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g10:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g10","gameRef":"880010","page":"summary","round":"backfill"}',
      'sheet-backfill:g10:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g10","gameRef":"880010","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g11:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g11","gameRef":"880011","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g11:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g11","gameRef":"880011","page":"summary","round":"backfill"}',
      'sheet-backfill:g11:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g11","gameRef":"880011","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g12:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g12","gameRef":"880012","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g12:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g12","gameRef":"880012","page":"summary","round":"backfill"}',
      'sheet-backfill:g12:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g12","gameRef":"880012","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g13:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g13","gameRef":"880013","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g13:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g13","gameRef":"880013","page":"summary","round":"backfill"}',
      'sheet-backfill:g13:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g13","gameRef":"880013","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g14:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g14","gameRef":"880014","page":"scoresheet","round":"backfill"}',
      "sheet-backfill:g14:1893527900000:summary | 0 | 1893528000 | done | {}",
      'sheet-backfill:g14:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g14","gameRef":"880014","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g15:1893527900000:scoresheet | 0 | 1893614400 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g15","gameRef":"880015","page":"scoresheet","round":"backfill"}',
      "sheet-backfill:g15:1893527900000:summary | 0 | 0 | done | {}",
      'sheet-backfill:g15:1893527900000:team-stats | 0 | 1893614400 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g15","gameRef":"880015","page":"team-stats","round":"backfill"}',
      "sheet-backfill:g16:1893527900000:scoresheet | 0 | 0 | done | {}",
      "sheet-backfill:g16:1893527900000:summary | 0 | 0 | done | {}",
      'sheet-backfill:g16:1893527900000:team-stats | 0 | 1893614400 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g16","gameRef":"880016","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g2:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g2","gameRef":"880002","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g2:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g2","gameRef":"880002","page":"summary","round":"backfill"}',
      'sheet-backfill:g2:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g2","gameRef":"880002","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g3:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g3","gameRef":"880003","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g3:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g3","gameRef":"880003","page":"summary","round":"backfill"}',
      'sheet-backfill:g3:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g3","gameRef":"880003","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g4:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g4","gameRef":"880004","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g4:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g4","gameRef":"880004","page":"summary","round":"backfill"}',
      'sheet-backfill:g4:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g4","gameRef":"880004","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g5:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g5","gameRef":"880005","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g5:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g5","gameRef":"880005","page":"summary","round":"backfill"}',
      'sheet-backfill:g5:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g5","gameRef":"880005","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g6:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g6","gameRef":"880006","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g6:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g6","gameRef":"880006","page":"summary","round":"backfill"}',
      'sheet-backfill:g6:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g6","gameRef":"880006","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g7:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g7","gameRef":"880007","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g7:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g7","gameRef":"880007","page":"summary","round":"backfill"}',
      'sheet-backfill:g7:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g7","gameRef":"880007","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g8:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g8","gameRef":"880008","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g8:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g8","gameRef":"880008","page":"summary","round":"backfill"}',
      'sheet-backfill:g8:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g8","gameRef":"880008","page":"team-stats","round":"backfill"}',
      'sheet-backfill:g9:1893527900000:scoresheet | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g9","gameRef":"880009","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g9:1893527900000:summary | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g9","gameRef":"880009","page":"summary","round":"backfill"}',
      'sheet-backfill:g9:1893527900000:team-stats | 0 | 1893528000 | done | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g9","gameRef":"880009","page":"team-stats","round":"backfill"}',
      'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"first"}',
    ],
  },
  resumed: {
    refused: [
      'preview:g1 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g1","gameRef":"880001"}',
      'roster:t1:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'roster:t1:77:w2030-01-07 | 3 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'schedule-check:t1:77:pre:g1:1893614400 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'schedule-check:t1:77:w2030-01-07 | 5 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'suspensions:khl:9941:d2030-01-02:p1 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"d2030-01-02"}',
      'suspensions:khl:9941:first:p1 | 0 | 0 | done | {"pageNumber":1}',
      'suspensions:khl:9941:first:p2 | 0 | 0 | done | {"pageNumber":2}',
      'suspensions:khl:9941:first:p3 | 0 | 1893529800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":3,"round":"first"}',
    ],
    later: [
      'preview:g1 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g1","gameRef":"880001"}',
      'roster:t1:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'roster:t1:77:w2030-01-07 | 3 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'schedule-check:t1:77:pre:g1:1893614400 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'schedule-check:t1:77:w2030-01-07 | 5 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'suspensions:khl:9941:d2030-01-02:p1 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"d2030-01-02"}',
      'suspensions:khl:9941:first:p1 | 0 | 0 | done | {"pageNumber":1}',
      'suspensions:khl:9941:first:p2 | 0 | 0 | done | {"pageNumber":2}',
      'suspensions:khl:9941:first:p3 | 0 | 1893529800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":3,"round":"first"}',
    ],
  },
  failed: {
    rows: [
      'preview:g1 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g1","gameRef":"880001"}',
      'roster:t1:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'roster:t1:77:w2030-01-07 | 3 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'schedule-check:t1:77:pre:g1:1893614400 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'schedule-check:t1:77:w2030-01-07 | 5 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'suspensions:khl:9941:d2030-01-02:p1 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"d2030-01-02"}',
      'suspensions:khl:9941:first:p1 | 0 | 0 | done | {"pageNumber":1}',
      'suspensions:khl:9941:first:p2 | 0 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":2,"round":"first"}',
    ],
    streak: null,
  },
  running: {
    first: [
      'preview:g1 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g1","gameRef":"880001"}',
      'roster:t1:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'roster:t1:77:w2030-01-07 | 3 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'schedule-check:t1:77:pre:g1:1893614400 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'schedule-check:t1:77:w2030-01-07 | 5 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"first"}',
    ],
    second: [
      'preview:g1 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g1","gameRef":"880001"}',
      'roster:t1:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'roster:t1:77:w2030-01-07 | 3 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'schedule-check:t1:77:pre:g1:1893614400 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'schedule-check:t1:77:w2030-01-07 | 5 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"first"}',
    ],
  },
  warned: {
    first: [
      'preview:g2 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g2","gameRef":"880002"}',
      'roster:t1:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'roster:t1:77:w2030-01-07 | 3 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'schedule-check:t1:77:pre:g2:1893614400 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'schedule-check:t1:77:w2030-01-07 | 5 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'sheet-backfill:g1:1893527900000:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g1","gameRef":"880001","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g1:1893527900000:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g1","gameRef":"880001","page":"summary","round":"backfill"}',
      'sheet-backfill:g1:1893527900000:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g1","gameRef":"880001","page":"team-stats","round":"backfill"}',
      'suspensions:khl:9941:d2030-01-02:p1 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"d2030-01-02"}',
      'suspensions:khl:9941:w:g1:1893517200:p1 | 2 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"warn"}',
      'suspensions:khl:9941:w:g2:1893533400:p1 | 2 | 1893533400 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"warn"}',
    ],
    second: [
      'preview:g2 | 1 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g2","gameRef":"880002"}',
      'roster:t1:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'roster:t1:77:w2030-01-07 | 3 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'schedule-check:t1:77:pre:g2:1893614400 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'schedule-check:t1:77:w2030-01-07 | 5 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'sheet-backfill:g1:1893527900000:scoresheet | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g1","gameRef":"880001","page":"scoresheet","round":"backfill"}',
      'sheet-backfill:g1:1893527900000:summary | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g1","gameRef":"880001","page":"summary","round":"backfill"}',
      'sheet-backfill:g1:1893527900000:team-stats | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","gameId":"g1","gameRef":"880001","page":"team-stats","round":"backfill"}',
      'suspensions:khl:9941:d2030-01-02:p1 | 5 | 1893592800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"d2030-01-02"}',
      'suspensions:khl:9941:w:g1:1893517200:p1 | 2 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"warn"}',
      'suspensions:khl:9941:w:g2:1893533400:p1 | 2 | 1893533400 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"","pageNumber":1,"round":"warn"}',
    ],
  },
  leagues: [
    'suspensions:khl:9941:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"78","leagueTeamRef":"","pageNumber":1,"round":"first"}',
    'suspensions:khl:9942:first:p1 | 0 | 1893528000 | due | {"provider":"khl","leagueRef":"9942","seasonRef":"5","leagueTeamRef":"","pageNumber":1,"round":"first"}',
  ],
  probes: {
    numeric: [
      'roster:t1:9:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"9","leagueTeamRef":"T1"}',
      'season-import:t1:9:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"9","leagueTeamRef":"T1"}',
    ],
    later: [
      'roster:t1:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
      'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"990001"}',
    ],
    unstarted: [
      'roster:t1:77:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'season-import:t1:77:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1"}',
      'season-probe:t1:77:+1:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","probe":1}',
      'season-probe:t1:77:+2:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","probe":2}',
      'season-probe:t1:77:+3:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"77","leagueTeamRef":"T1","probe":3}',
    ],
    lower: [
      'roster:t1:10:1893527900000 | 3 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"10","leagueTeamRef":"T1"}',
      'season-import:t1:10:1893527900000 | 5 | 1893528000 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"10","leagueTeamRef":"T1"}',
      'season-probe:t1:10:+1:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"10","leagueTeamRef":"T1","probe":1}',
      'season-probe:t1:10:+2:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"10","leagueTeamRef":"T1","probe":2}',
      'season-probe:t1:10:+3:2030-01-07 | 1 | 1894024800 | due | {"provider":"khl","leagueRef":"9941","seasonRef":"10","leagueTeamRef":"T1","probe":3}',
    ],
  },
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

  it("keeps each sheet job with its game and drops it after a move or source change", async () => {
    await inServer((core, sql) => {
      timeline(sql);
      sql.exec(
        "UPDATE team_league_links SET confirmed_at = ?",
        (NOW - 10 * DAY) * 1000,
      );
      const target = khlGame(sql, NOW - 5 * HOUR, THEIRS, "final");
      const jobs = () =>
        sql
          .exec<{ kind: string; team_id: string }>(
            "SELECT kind, team_id FROM league_jobs WHERE json_extract(payload, '$.gameId') = ?",
            target.id,
          )
          .toArray();
      plan(core);
      expect(jobs()).toEqual(
        Array(3).fill({ kind: "game-sheet", team_id: "t1" }),
      );
      sql.exec(
        "UPDATE games SET starts_at = starts_at + ?, ends_at = ends_at + ? WHERE id = ?",
        DAY,
        DAY,
        target.id,
      );
      plan(core);
      expect(jobs()).toEqual([]);
      sql.exec(
        "UPDATE games SET starts_at = starts_at - ?, ends_at = ends_at - ? WHERE id = ?",
        DAY,
        DAY,
        target.id,
      );
      for (const source of ["none", "ical"]) {
        sql.exec("UPDATE team_league_sources SET source = ?", source);
        plan(core);
        expect(jobs()).toEqual([]);
      }
    });
  });

  it("plans each need by the cadence: full scope, a later tick, schedule scope and robots", async () => {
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
    expect({ full, schedule, robots }).toEqual(V2);
  });

  /** A job row as an earlier run left it. */
  const leftBy = (
    sql: SqlStorage,
    id: string,
    kind: string,
    state: string,
    updatedAt: number,
    cls = 5,
  ) =>
    sql.exec(
      "INSERT INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, updated_at) VALUES (?, 't1', ?, '{}', 0, ?, ?, ?)",
      id,
      kind,
      cls,
      state,
      updatedAt,
    );
  const logoOf = (
    sql: SqlStorage,
    ref: string,
    file: string,
    hash: string | null,
  ) =>
    sql.exec(
      "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, logo_file, logo_hash, seen_at) VALUES ('khl', ?, ?, ?, ?, ?, ?, 0)",
      LEAGUE,
      SEASON,
      ref,
      ref,
      file,
      hash,
    );

  it("plans the rest of the branches by the cadence", async () => {
    const links = await inServer((core, sql) => {
      seed(sql, { provider: "khl", league: LEAGUE, season: SEASON });
      sql.exec("UPDATE team_league_links SET league_team_ref = ?", OURS);
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES ('t1', 'khl', ?, '78', '990011', 'm', ?, 'auto')",
        LEAGUE,
        LINKED,
      );
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at, last_game_at) VALUES ('khl', ?, '78', 0, ?)",
        LEAGUE,
        NOW + 90 * DAY,
      );
      sql.exec("INSERT INTO teams (id, name) VALUES ('t2', 'Ice Wolves')");
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES ('t2', 'khl', ?, ?, '990012', 'm', ?, 'manual')",
        LEAGUE,
        SEASON,
        LINKED,
      );
      sql.exec(
        "INSERT OR IGNORE INTO team_league_sources (team_id, source, set_by, set_at) VALUES ('t2', 'khl', 'm', 0)",
      );
      khlGame(sql, NOW + 3 * HOUR, THEIRS);
      khlGame(sql, NOW + 30 * HOUR, THEIRS);
      khlGame(sql, NOW + 2 * DAY, null);
      addGame(sql, NOW + 3 * DAY, "990013", {
        provider: "khl",
        league: LEAGUE,
        season: "78",
      });
      plan(core);
      const first = stored(sql);
      plan(core, NOW + HOUR);
      return { first, second: stored(sql) };
    });
    const logos = await inServer((core, sql) => {
      seed(sql, { provider: "khl", league: LEAGUE, season: SEASON });
      sql.exec("UPDATE team_league_links SET league_team_ref = ?", OURS);
      logoOf(sql, OURS, "owls.png", "own");
      logoOf(sql, THEIRS, "wolves.png", "theirs");
      logoOf(sql, "990003", "hawks.png", null);
      khlGame(sql, NOW + DAY, THEIRS);
      khlGame(sql, NOW + 2 * DAY, "990003");
      leftBy(
        sql,
        `logo:khl:${LEAGUE}:990003:hawks.png`,
        "logo",
        "failed",
        NOW - 2 * DAY,
        1,
      );
      plan(core);
      return stored(sql);
    });
    const monthly = await inServer((core, sql) => {
      seed(sql, {
        provider: "khl",
        league: LEAGUE,
        season: SEASON,
        last: NOW - 60 * DAY,
      });
      plan(core);
      return stored(sql);
    });
    const unnumbered = await inServer((core, sql) => {
      seed(sql, {
        provider: "khl",
        league: LEAGUE,
        season: "2030W",
        last: NOW + 5 * DAY,
      });
      khlGame(sql, NOW + DAY, THEIRS);
      plan(core);
      return stored(sql);
    });
    const lateOnly = await inServer((core, sql) => {
      seed(sql, {
        provider: "khl",
        league: LEAGUE,
        season: SEASON,
        last: NOW - DAY,
      });
      khlGame(sql, NOW - 20 * HOUR, THEIRS);
      plan(core);
      return stored(sql);
    });
    const chains = await inServer((core, sql) => {
      seed(sql, {
        provider: "khl",
        league: LEAGUE,
        season: SEASON,
        last: NOW + 5 * DAY,
      });
      const old = NOW - 5 * DAY;
      const afterFailed = khlGame(sql, NOW - 3 * HOUR, THEIRS);
      leftBy(
        sql,
        `results:${afterFailed.id}:${afterFailed.ends}:t1`,
        "results",
        "done",
        old,
      );
      leftBy(
        sql,
        `results:${afterFailed.id}:${afterFailed.ends}:t2`,
        "results",
        "failed",
        old,
      );
      leftBy(
        sql,
        `results:${afterFailed.id}:${afterFailed.ends}:t3`,
        "results",
        "skipped",
        old,
      );
      const finalGame = khlGame(sql, NOW - 5 * HOUR, THEIRS, "final");
      leftBy(
        sql,
        `results:${finalGame.id}:${finalGame.ends}:t1`,
        "results",
        "done",
        old,
      );
      const corrected = khlGame(sql, NOW - 6 * HOUR, THEIRS);
      for (const part of ["t1", "t2", "t3", "csv"])
        leftBy(
          sql,
          `results:${corrected.id}:${corrected.ends}:${part}`,
          "results",
          "done",
          old,
        );
      const moved = khlGame(sql, NOW - 7 * HOUR, THEIRS, "final");
      leftBy(
        sql,
        `results:${moved.id}:${moved.ends - HOUR}:t1`,
        "results",
        "done",
        NOW - HOUR,
      );
      leftBy(
        sql,
        `season-import:t1:${SEASON}:${LINKED}`,
        "season-import",
        "skipped",
        NOW - 2 * DAY,
      );
      plan(core);
      return stored(sql);
    });
    const scoped = await inServer((core, sql) => {
      timeline(sql);
      plan(core, NOW, { scope: "schedule", disallowed: ["ticker"] });
      return stored(sql);
    });
    const barred = await inServer((core, sql) => {
      timeline(sql);
      plan(core, NOW, { scope: "full", disallowed: ["schedule", "preview"] });
      return stored(sql);
    });
    expect({
      links,
      logos,
      monthly,
      unnumbered,
      lateOnly,
      chains,
      scoped,
      barred,
    }).toEqual(V2_BRANCHES);
  });
  /** A suspensions job as an earlier run left it, with the page it read. */
  const pageJob = (
    sql: SqlStorage,
    id: string,
    state: string,
    page: number,
    updatedAt: number,
  ) =>
    sql.exec(
      "INSERT INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, updated_at) VALUES (?, 't1', 'suspensions', ?, 0, 0, ?, ?)",
      id,
      JSON.stringify({ pageNumber: page }),
      state,
      updatedAt,
    );
  const confirmedAt = (sql: SqlStorage, at: number) =>
    sql.exec("UPDATE team_league_links SET confirmed_at = ?", at * 1000);
  /** An open warning on a game, opened `opened`. */
  const warn = (sql: SqlStorage, game: string, opened: number) => {
    sql.exec("INSERT OR IGNORE INTO people (id, name) VALUES ('w1', 'Warned')");
    sql.exec(
      "INSERT INTO discipline_events (id, kind, person_id, team_id, game_id, local_date, ordinal, minimum, basis, warning, opened_at) VALUES (?, 'major', 'w1', 't1', ?, '2030-01-01', 1, 2, '{}', 'open', ?)",
      `major:${game}:w1:1`,
      game,
      opened,
    );
  };
  const seedSeason = (
    sql: SqlStorage,
    season: string,
    { started = false, team = false } = {},
  ) => {
    sql.exec(
      "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at, started_at) VALUES ('khl', ?, ?, 0, ?)",
      LEAGUE,
      season,
      started ? 1 : null,
    );
    if (team)
      sql.exec(
        "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, seen_at) VALUES ('khl', ?, ?, ?, 'x', 0)",
        LEAGUE,
        season,
        OURS,
      );
  };

  it("resumes the suspensions pages of a league whose reference is longer than 60 characters", async () => {
    const long = `calendar-${"league-feed-0123456789-".repeat(3)}x`;
    const rows = await inServer((core, sql) => {
      seed(sql, { provider: "khl", league: long, season: SEASON });
      addGame(sql, NOW + DAY, THEIRS, {
        provider: "khl",
        league: long,
        season: SEASON,
      });
      const base = `suspensions:khl:${long}:first`;
      pageJob(sql, `${base}:p1`, "done", 1, NOW - DAY);
      pageJob(sql, `${base}:p2`, "done", 2, NOW - DAY);
      pageJob(sql, `${base}:p3`, "skipped", 3, NOW - 30 * 60);
      plan(core);
      plan(core, NOW + 2 * HOUR);
      return stored(sql).filter((row) => row.startsWith("suspensions"));
    });
    expect(
      rows.some(
        (row) => row.includes(`${long}:first:p3`) && row.includes("| due |"),
      ),
    ).toBe(true);
  });

  it("plans sheet rounds, backfill, suspensions paging and season probes by the cadence", async () => {
    const rounds = await inServer((core, sql) => {
      seed(sql, { provider: "khl", league: LEAGUE, season: SEASON });
      sql.exec("UPDATE team_league_links SET league_team_ref = ?", OURS);
      confirmedAt(sql, NOW - 30 * DAY);
      const old = NOW - 5 * DAY;
      const fresh = khlGame(sql, NOW - 5 * HOUR, THEIRS, "final");
      const quiet = khlGame(sql, NOW - 3 * DAY - HOUR, THEIRS, "final");
      const stats = khlGame(sql, NOW - 3 * DAY - 2 * HOUR, THEIRS, "final");
      const held = khlGame(sql, NOW - 4 * DAY - HOUR, THEIRS, "final");
      const skipped = khlGame(sql, NOW - 5 * DAY - HOUR, THEIRS, "final");
      khlGame(sql, NOW - 16 * DAY, THEIRS, "final");
      const edge = khlGame(sql, NOW - 13 * DAY - 20 * HOUR, THEIRS, "final");
      for (const game of [quiet, stats, held, skipped, edge])
        leftBy(
          sql,
          `game-sheet:${game.id}:r48:summary`,
          "game-sheet",
          "done",
          old,
        );
      leftBy(
        sql,
        `game-sheet:${skipped.id}:final:summary`,
        "game-sheet",
        "skipped",
        old,
      );
      leftBy(
        sql,
        `game-sheet:${skipped.id}:final:scoresheet`,
        "game-sheet",
        "done",
        old,
      );
      sql.exec(
        "INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, source, sheet_hash, fetched_at) VALUES ('khl', ?, '880003', 'p1', ?, 'P', 'league', 'h', 0)",
        LEAGUE,
        OURS,
      );
      sql.exec(
        "INSERT INTO league_review (id, game_id, kind, subject, detail, created_at, updated_at) VALUES ('r1', ?, 'sheet', ?, '{}', 0, 0)",
        held.id,
        held.id,
      );
      plan(core);
      const first = stored(sql);
      sql.exec(
        "UPDATE league_jobs SET state = 'done' WHERE id = ?",
        `game-sheet:${fresh.id}:h3:summary`,
      );
      plan(core, NOW + 9 * HOUR);
      return { first, second: stored(sql) };
    });
    const gated = await inServer((core, sql) => {
      seed(sql, { provider: "khl", league: LEAGUE, season: SEASON });
      confirmedAt(sql, NOW - 30 * DAY);
      khlGame(sql, NOW - 5 * HOUR, THEIRS, "final");
      plan(core, NOW, { scope: "schedule", disallowed: [] });
      const schedule = stored(sql);
      plan(core, NOW, { scope: "full", disallowed: ["team-stats"] });
      const teamStats = stored(sql);
      plan(core, NOW, { scope: "full", disallowed: ["suspensions"] });
      return { schedule, teamStats, suspensions: stored(sql) };
    });
    const backfill = await inServer((core, sql) => {
      seed(sql, { provider: "khl", league: LEAGUE, season: SEASON });
      for (let i = 0; i < 16; i++)
        khlGame(sql, NOW - (10 + i) * DAY, THEIRS, "final");
      const key = (game: string, page: string) =>
        `sheet-backfill:${game}:${LINKED}:${page}`;
      leftBy(
        sql,
        key("g16", "summary"),
        "sheet-backfill",
        "done",
        NOW - 2 * DAY,
        0,
      );
      leftBy(
        sql,
        key("g16", "scoresheet"),
        "sheet-backfill",
        "failed",
        NOW - 2 * DAY,
        0,
      );
      leftBy(
        sql,
        key("g15", "summary"),
        "sheet-backfill",
        "skipped",
        NOW - 3 * HOUR,
        0,
      );
      leftBy(
        sql,
        key("g14", "summary"),
        "sheet-backfill",
        "skipped",
        NOW - 2 * DAY,
        0,
      );
      sql.exec(
        "INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, source, sheet_hash, fetched_at) VALUES ('khl', ?, '880001', 'p1', ?, 'P', 'league', 'h', 0)",
        LEAGUE,
        OURS,
      );
      plan(core);
      const first = stored(sql);
      sql.exec(
        "UPDATE league_jobs SET state = 'done' WHERE kind = 'sheet-backfill'",
      );
      plan(core, NOW + DAY);
      const nextDay = stored(sql);
      sql.exec(
        "UPDATE league_jobs SET state = 'done' WHERE kind = 'sheet-backfill'",
      );
      plan(core, NOW + 2 * DAY);
      return { first, nextDay, third: stored(sql) };
    });
    const resumed = await inServer((core, sql) => {
      seed(sql, { provider: "khl", league: LEAGUE, season: SEASON });
      khlGame(sql, NOW + DAY, THEIRS);
      const base = `suspensions:khl:${LEAGUE}:first`;
      pageJob(sql, `${base}:p1`, "done", 1, NOW - DAY);
      pageJob(sql, `${base}:p2`, "done", 2, NOW - DAY);
      pageJob(sql, `${base}:p3`, "skipped", 3, NOW - 30 * 60);
      plan(core);
      const refused = stored(sql);
      plan(core, NOW + 2 * HOUR);
      return { refused, later: stored(sql) };
    });
    const failed = await inServer((core, sql) => {
      seed(sql, { provider: "khl", league: LEAGUE, season: SEASON });
      khlGame(sql, NOW + DAY, THEIRS);
      const base = `suspensions:khl:${LEAGUE}:first`;
      core.storage.kv.put(`league-fail:t1:${SEASON}:suspensions`, 5);
      pageJob(sql, `${base}:p1`, "done", 1, NOW - DAY);
      pageJob(sql, `${base}:p2`, "failed", 2, NOW - DAY);
      plan(core);
      return {
        rows: stored(sql),
        streak:
          core.storage.kv.get(`league-fail:t1:${SEASON}:suspensions`) ?? null,
      };
    });
    const running = await inServer((core, sql) => {
      seed(sql, { provider: "khl", league: LEAGUE, season: SEASON });
      khlGame(sql, NOW + DAY, THEIRS);
      plan(core);
      const first = stored(sql);
      plan(core, NOW + HOUR);
      return { first, second: stored(sql) };
    });
    const warned = await inServer((core, sql) => {
      seed(sql, { provider: "khl", league: LEAGUE, season: SEASON });
      const a = khlGame(sql, NOW - 6 * HOUR, THEIRS, "final");
      const b = khlGame(sql, NOW + DAY, THEIRS);
      sql.exec(
        "INSERT INTO league_suspension_rows (provider, league_ref, league_key, player_ref, league_team_ref, season_ref, on_date, games, first_seen, last_seen) VALUES ('khl', ?, 'k', 'p', ?, ?, '2030-01-01', 1, 0, 0)",
        LEAGUE,
        OURS,
        SEASON,
      );
      warn(sql, a.id, NOW - 5 * HOUR);
      warn(sql, b.id, NOW - 30 * 60);
      plan(core);
      const first = stored(sql);
      plan(core, NOW + 3 * HOUR);
      return { first, second: stored(sql) };
    });
    const leagues = await inServer((core, sql) => {
      seed(sql, { provider: "khl", league: LEAGUE, season: SEASON });
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES ('t1', 'khl', ?, '78', '990011', 'm', ?, 'auto')",
        LEAGUE,
        LINKED,
      );
      khlGame(sql, NOW + DAY, THEIRS);
      sql.exec("INSERT INTO teams (id, name) VALUES ('t0', 'Ice Wolves')");
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES ('t0', 'khl', '9942', '5', '1', 'm', ?, 'auto')",
        LINKED,
      );
      sql.exec(
        "INSERT OR IGNORE INTO team_league_sources (team_id, source, set_by, set_at) VALUES ('t0', 'khl', 'm', 0)",
      );
      sql.exec(
        "INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time, opponent, opponent_ref, source, status, created_at, updated_at) VALUES ('x1', 't0', 'khl', '9942', '5', '1', ?, ?, 'America/Los_Angeles', '2030-01-02', '12:00', 'Wolves', NULL, 'league', 'scheduled', 0, 0)",
        NOW + DAY,
        NOW + DAY + HOUR,
      );
      sql.exec("INSERT INTO teams (id, name) VALUES ('t9', 'Quiet')");
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES ('t9', 'khl', '9943', '5', '1', 'm', ?, 'auto')",
        LINKED,
      );
      sql.exec(
        "INSERT OR IGNORE INTO team_league_sources (team_id, source, set_by, set_at) VALUES ('t9', 'khl', 'm', 0)",
      );
      plan(core);
      return stored(sql).filter((row) => row.startsWith("suspensions"));
    });
    const probes = {
      numeric: await inServer((core, sql) => {
        seed(sql, {
          provider: "khl",
          league: LEAGUE,
          season: "9",
          last: NOW + 5 * DAY,
        });
        seedSeason(sql, "10", { started: true });
        plan(core);
        return stored(sql);
      }),
      later: await inServer((core, sql) => {
        seed(sql, {
          provider: "khl",
          league: LEAGUE,
          season: SEASON,
          last: NOW + 5 * DAY,
        });
        sql.exec("UPDATE team_league_links SET league_team_ref = ?", OURS);
        seedSeason(sql, "100", { team: true });
        plan(core);
        return stored(sql);
      }),
      unstarted: await inServer((core, sql) => {
        seed(sql, {
          provider: "khl",
          league: LEAGUE,
          season: SEASON,
          last: NOW + 5 * DAY,
        });
        seedSeason(sql, "78");
        plan(core);
        return stored(sql);
      }),
      lower: await inServer((core, sql) => {
        seed(sql, {
          provider: "khl",
          league: LEAGUE,
          season: "10",
          last: NOW + 5 * DAY,
        });
        seedSeason(sql, "9", { started: true, team: true });
        plan(core);
        return stored(sql);
      }),
    };
    expect({
      rounds,
      gated,
      backfill,
      resumed,
      failed,
      running,
      warned,
      leagues,
      probes,
    }).toEqual(V2_SHEETS);
  });

  describe("rounds after a game", () => {
    const parsed = { coverage: { complete: true } };
    const stage = (core: Core, game: string, pages: string[]) =>
      core.storage.kv.put(`sheet-pages:khl:${LEAGUE}:${game}`, {
        ...(pages.includes("summary")
          ? {
              summary: {
                hash: "a",
                page: { ...parsed, teams: [], goals: [], penalties: [] },
              },
            }
          : {}),
        ...(pages.includes("scoresheet")
          ? {
              scoresheet: {
                hash: "b",
                page: { ...parsed, dressed: [], goals: [] },
              },
            }
          : {}),
        ...(pages.includes("team-stats")
          ? {
              teamStats: {
                hash: "c",
                page: { ...parsed, players: [], goalies: [] },
              },
            }
          : {}),
      });
    const ids = (sql: SqlStorage, prefix: string) =>
      allRows(sql)
        .filter((row) => row.id.startsWith(prefix))
        .map((row) => `${row.id} | ${row.cls}`);
    /** A game that ended `ago` hours before the plan, after the link, with a result of the given status. */
    const refOf = (game: { id: string }) =>
      `${880000 + Number(game.id.slice(1))}`;
    const ended = (sql: SqlStorage, ago: number, status = "scheduled") => {
      seed(sql, { provider: "khl", league: LEAGUE, season: SEASON });
      sql.exec("UPDATE team_league_links SET league_team_ref = ?", OURS);
      confirmedAt(sql, NOW - 30 * DAY);
      return khlGame(sql, NOW - ago * HOUR - HOUR, THEIRS, status);
    };

    it("asks the ticker at h3 and h12 and the schedule file at h24 and h48, until the score is in", () =>
      inServer((core, sql) => {
        const game = ended(sql, 3);
        const id = (round: string) =>
          `results:${game.id}:${game.ends}:${round}`;
        for (const hours of [3, 12, 24, 48]) {
          plan(core, game.ends + hours * HOUR);
          sendDue(sql, game.ends + hours * HOUR);
        }
        expect(ids(sql, "results:")).toEqual([
          `${id("h12")} | 4`,
          `${id("h24")} | 2`,
          `${id("h3")} | 5`,
          `${id("h48")} | 2`,
        ]);
        const steps = Object.fromEntries(
          allRows(sql)
            .filter((row) => row.kind === "results")
            .map((row) => [row.id, JSON.parse(row.payload).step]),
        );
        expect(steps).toEqual({
          [id("h3")]: "ticker",
          [id("h12")]: "ticker",
          [id("h24")]: "csv",
          [id("h48")]: "csv",
        });
      }));

    it("plans the sheet pages only once the score is in, and only the pages still missing", () =>
      inServer((core, sql) => {
        const game = ended(sql, 3);
        plan(core, game.ends + 3 * HOUR);
        expect(ids(sql, "game-sheet:")).toEqual([]);
        sql.exec(
          "UPDATE games SET status = 'final', goals_for = 1, goals_against = 0, result_source = 'league' WHERE id = ?",
          game.id,
        );
        plan(core, game.ends + 3 * HOUR);
        expect(ids(sql, "game-sheet:")).toEqual([
          `game-sheet:${game.id}:h3:scoresheet | 5`,
          `game-sheet:${game.id}:h3:summary | 5`,
          `game-sheet:${game.id}:h3:team-stats | 4`,
        ]);
        // Played after the link: its sheet is the rounds' to read, not the backfill's.
        expect(ids(sql, "sheet-backfill:")).toEqual([]);
        // The summary and scoresheet are in: the next round reads only the team stats.
        stage(core, refOf(game), ["summary", "scoresheet"]);
        plan(core, game.ends + 12 * HOUR);
        expect(ids(sql, `game-sheet:${game.id}:h12`)).toEqual([
          `game-sheet:${game.id}:h12:team-stats | 4`,
        ]);
      }));

    it.each([1, 2])(
      "reads a sheet first whole at %i h once more at 12 hours",
      (whole) =>
        inServer((core, sql) => {
          const short = ended(sql, 1);
          // As long as a real id, which SQLite's pattern limit once refused.
          const game = { ...short, id: crypto.randomUUID() };
          sql.exec(
            "UPDATE games SET id = ?, status = 'final', goals_for = 1, goals_against = 0, result_source = 'league' WHERE id = ?",
            game.id,
            short.id,
          );
          for (let hours = 1; hours <= whole; hours++)
            plan(core, game.ends + hours * HOUR);
          stage(core, refOf(short), ["summary", "scoresheet", "team-stats"]);
          for (const hours of [whole + 1, 3])
            plan(core, game.ends + hours * HOUR);
          expect(ids(sql, `game-sheet:${game.id}:h12`)).toEqual([]);
          plan(core, game.ends + 12 * HOUR);
          expect(ids(sql, `game-sheet:${game.id}:h12`)).toEqual([
            `game-sheet:${game.id}:h12:scoresheet | 4`,
            `game-sheet:${game.id}:h12:summary | 4`,
            `game-sheet:${game.id}:h12:team-stats | 4`,
          ]);
        }),
    );

    it("reads the sheet pages for a Captain's score the league was asked about and the Captain kept, and only the pages missing", () =>
      inServer((core, sql) => {
        const game = ended(sql, 3);
        sql.exec(
          "UPDATE games SET status = 'final', goals_for = 3, goals_against = 2, result_source = 'ca' WHERE id = ?",
          game.id,
        );
        sql.exec(
          "INSERT INTO league_review (id, game_id, team_id, kind, subject, detail, decision, created_at, updated_at) VALUES ('r1', ?, 't1', 'result', ?, '{}', 'keep', 0, 0)",
          game.id,
          `game:${game.id}`,
        );
        plan(core, game.ends + 3 * HOUR);
        // The score counts as in: the league is not asked for it again, and the sheet is read.
        expect(ids(sql, "results:")).toEqual([]);
        expect(ids(sql, "game-sheet:")).toEqual([
          `game-sheet:${game.id}:h3:scoresheet | 5`,
          `game-sheet:${game.id}:h3:summary | 5`,
          `game-sheet:${game.id}:h3:team-stats | 4`,
        ]);
        sql.exec("UPDATE league_jobs SET state = 'done'");
        // Only the summary is in: the scoresheet and team stats are asked for, not the summary again.
        stage(core, refOf(game), ["summary"]);
        plan(core, game.ends + 12 * HOUR);
        expect(ids(sql, `game-sheet:${game.id}:h12`)).toEqual([
          `game-sheet:${game.id}:h12:scoresheet | 4`,
          `game-sheet:${game.id}:h12:team-stats | 4`,
        ]);
        // A Captain's score nobody has asked the league about is still read for.
        sql.exec("DELETE FROM league_review");
        sql.exec("DELETE FROM league_jobs");
        plan(core, game.ends + 24 * HOUR);
        expect(ids(sql, "results:")).toEqual([
          `results:${game.id}:${game.ends}:h24 | 2`,
        ]);
      }));

    it("stops once the score, the sheet and the stats are all in", () =>
      inServer((core, sql) => {
        const game = ended(sql, 3);
        sql.exec(
          "UPDATE games SET status = 'final', goals_for = 1, goals_against = 0, result_source = 'league' WHERE id = ?",
          game.id,
        );
        stage(core, refOf(game), ["summary", "scoresheet", "team-stats"]);
        for (const hours of [3, 12, 24, 48])
          plan(core, game.ends + hours * HOUR);
        expect(ids(sql, "game-sheet:")).toEqual([]);
        expect(ids(sql, "results:")).toEqual([]);
      }));

    it("reads the whole round or none of it when robots.txt bars a page", () =>
      inServer((core, sql) => {
        const game = ended(sql, 3);
        sql.exec(
          "UPDATE games SET status = 'final', goals_for = 1, goals_against = 0, result_source = 'league' WHERE id = ?",
          game.id,
        );
        plan(core, game.ends + 3 * HOUR, {
          scope: "full",
          disallowed: ["team-stats"],
        });
        expect(ids(sql, "game-sheet:")).toEqual([]);
      }));

    it("plans no sheet page at schedule scope and none for a game with no sheet reference", () =>
      inServer((core, sql) => {
        const game = ended(sql, 3);
        sql.exec(
          "UPDATE games SET status = 'final', goals_for = 1, goals_against = 0, result_source = 'league' WHERE id = ?",
          game.id,
        );
        plan(core, game.ends + 3 * HOUR, { scope: "schedule", disallowed: [] });
        expect(ids(sql, "game-sheet:")).toEqual([]);
        sql.exec("UPDATE games SET game_ref = NULL WHERE id = ?", game.id);
        plan(core, game.ends + 3 * HOUR);
        expect(ids(sql, "game-sheet:")).toEqual([]);
      }));

    /** The requests one team plans over a week with one game, reading the plan hourly; `arrives` is what the league has by 3 h. */
    const requestsInAWeek = (arrives: "all" | "score" | "nothing", after = 3) =>
      inServer((core, sql) => {
        seed(sql, { provider: "khl", league: LEAGUE, season: SEASON });
        sql.exec("UPDATE team_league_links SET league_team_ref = ?", OURS);
        confirmedAt(sql, NOW - 30 * DAY);
        const game = khlGame(sql, NOW + 2 * DAY, THEIRS);
        // A later game keeps the season going, so the weekly refresh stays planned.
        khlGame(sql, NOW + 10 * DAY, THEIRS);
        for (let hour = 0; hour <= 7 * 24; hour++) {
          const now = NOW + hour * HOUR;
          plan(core, now);
          sendDue(sql, now);
          if (arrives === "nothing" || now !== game.ends + after * HOUR)
            continue;
          // The ticker answered at 3 h with a final score, and the pages are in an hour later.
          sql.exec(
            "UPDATE games SET status = 'final', goals_for = 1, goals_against = 0, result_source = 'league' WHERE id = ?",
            game.id,
          );
          plan(core, now);
          if (arrives === "all")
            stage(core, refOf(game), ["summary", "scoresheet", "team-stats"]);
        }
        const rows = allRows(sql).filter(
          (row) =>
            ["schedule-check", "results", "game-sheet"].includes(row.kind) &&
            row.due_at < NOW + 7 * DAY,
        );
        return rows.length;
      });

    it("plans eight requests a week for a team when everything arrives at 3 h, and when the score never does", async () => {
      expect(await requestsInAWeek("all")).toBe(8);
      expect(await requestsInAWeek("nothing")).toBe(8);
      // A sheet in within the first hour is read once more, at 12 h: three pages.
      expect(await requestsInAWeek("all", 1)).toBe(9);
    });

    it("plans seventeen requests a week for a team when the score arrives and the sheet never does", async () => {
      expect(await requestsInAWeek("score")).toBe(17);
    });

    it("drops the old shapes still queued, the one already due too, and plans none again", () =>
      inServer((core, sql) => {
        seed(sql, { provider: "khl", league: LEAGUE, season: SEASON });
        sql.exec("UPDATE team_league_links SET league_team_ref = ?", OURS);
        confirmedAt(sql, NOW - 30 * DAY);
        const game = khlGame(sql, NOW + 2 * DAY, THEIRS);
        khlGame(sql, NOW + 10 * DAY, THEIRS);
        const old = [
          ["schedule-check", `schedule-check:t1:${SEASON}:d2030-01-02`],
          ["results", `results:${game.id}:${game.ends}:t1`],
          ["results", `results:${game.id}:${game.ends}:t2`],
          ["results", `results:${game.id}:${game.ends}:t3`],
          ["results", `results:${game.id}:${game.ends}:csv`],
          ["results", `results:${game.id}:${game.ends}:late`],
          ["game-sheet", `game-sheet:${game.id}:final:summary`],
          ["game-sheet", `game-sheet:${game.id}:r12:summary`],
          ["game-sheet", `game-sheet:${game.id}:r48:summary`],
        ] as const;
        const insert = (id: string, kind: string, due: number) =>
          sql.exec(
            "INSERT INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, updated_at) VALUES (?, 't1', ?, '{}', ?, 2, 'due', 0)",
            id,
            kind,
            due,
          );
        for (const [kind, id] of old) insert(id, kind, NOW + 3 * DAY);
        // One that was already due when the new plan arrived: the retirement takes it too.
        const dueNow = `schedule-check:t1:${SEASON}:d2029-12-31`;
        insert(dueNow, "schedule-check", NOW - HOUR);
        for (let hour = 0; hour <= 7 * 24; hour++)
          plan(core, NOW + hour * HOUR);
        const left = allRows(sql)
          .map((row) => row.id)
          .filter(
            (id) => old.some(([, oldId]) => oldId === id) || id === dueNow,
          );
        expect(left).toEqual([]);
        expect(
          allRows(sql)
            .filter((row) =>
              /:(t1|t2|t3|csv|late|final|r12|r48)$|:d\d{4}-/.test(row.id),
            )
            .map((row) => row.id),
        ).toEqual([]);
      }));

    /** One job of each retired shape, in a state, as an old deploy left it. */
    const SHAPES = [
      ["schedule-check", "schedule-check:t1:@:d2030-01-02"],
      ["results", "results:@:1893629700:t1"],
      ["results", "results:@:1893629700:t2"],
      ["results", "results:@:1893629700:t3"],
      ["results", "results:@:1893629700:csv"],
      ["results", "results:@:1893629700:late"],
      ["game-sheet", "game-sheet:@:final:summary"],
      ["game-sheet", "game-sheet:@:r12:scoresheet"],
      ["game-sheet", "game-sheet:@:r48:team-stats"],
      ["game-sheet", "game-sheet:@:late-2030-01-05:summary"],
    ] as const;
    const STATES = [
      ["due", 0],
      ["due", 2],
      ["waiting", 0],
      ["done", 1],
      ["failed", 5],
      ["skipped", 0],
    ] as const;
    const retireRows = (sql: SqlStorage) => {
      sql.exec("DELETE FROM league_jobs");
      for (const [kind, id] of SHAPES)
        for (const [state, attempts] of STATES)
          sql.exec(
            "INSERT INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, attempts, request_key, updated_at) VALUES (?, 't1', ?, ?, ?, 2, ?, ?, ?, 0)",
            id.replace("@", `${state}${attempts}`),
            kind,
            JSON.stringify({ provider: "khl" }),
            NOW - HOUR,
            state,
            attempts,
            state === "waiting"
              ? `key:${id.replace("@", `${state}${attempts}`)}`
              : null,
          );
    };
    const pendingKeys = (core: Core) =>
      core.storage.kv.get<{ keys: Record<string, string[]> }>("league-forget")
        ?.keys.khl ?? [];

    it("retires each state of each retired shape once: due and waiting go, their keys are forgotten, the rest stays", () =>
      inServer((core, sql) => {
        retireRows(sql);
        retireLeagueJobs(core);
        const left = allRows(sql).map((row) => row.state);
        expect(left.filter((state) => state === "due")).toEqual([]);
        expect(left.filter((state) => state === "waiting")).toEqual([]);
        expect(left.filter((state) => state === "done")).toHaveLength(
          SHAPES.length,
        );
        expect(left.filter((state) => state === "failed")).toHaveLength(
          SHAPES.length,
        );
        expect(left.filter((state) => state === "skipped")).toHaveLength(
          SHAPES.length,
        );
        expect([...pendingKeys(core)].sort()).toEqual(
          SHAPES.map(([, id]) => `key:${id.replace("@", "waiting0")}`).sort(),
        );
        // A second pass, and the planner running it again, change nothing.
        const before = JSON.stringify(allRows(sql));
        const keys = pendingKeys(core);
        retireLeagueJobs(core);
        plan(core, NOW);
        expect(
          allRows(sql).filter(
            (row) =>
              GONE.test(row.id) &&
              row.state !== "done" &&
              row.state !== "failed" &&
              row.state !== "skipped",
          ),
        ).toEqual([]);
        expect(pendingKeys(core)).toEqual(keys);
        expect(
          JSON.stringify(allRows(sql).filter((r) => GONE.test(r.id))),
        ).toBe(
          JSON.stringify(
            JSON.parse(before).filter((r: { id: string }) => GONE.test(r.id)),
          ),
        );
      }));

    it("keeps every live id, and a request a live waiting job still uses", () =>
      inServer((core, sql) => {
        retireRows(sql);
        const live = [
          ["game-sheet", "game-sheet:g1:h12:summary"],
          ["game-sheet", "game-sheet:g1:again-2030-01-02:summary"],
          ["results", "results:g1:1893629700:h3"],
          ["schedule-check", "schedule-check:t1:77:w2030-01-07"],
          ["schedule-check", "schedule-check:t1:77:pre:g1:1893625200"],
        ] as const;
        for (const [kind, id] of live)
          sql.exec(
            "INSERT INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, request_key, updated_at) VALUES (?, 't1', ?, ?, ?, 2, 'waiting', ?, 0)",
            id,
            kind,
            JSON.stringify({ provider: "khl" }),
            NOW,
            id === "results:g1:1893629700:h3"
              ? "key:results:waiting0:1893629700:t1"
              : null,
          );
        retireLeagueJobs(core);
        const ids = allRows(sql).map((row) => row.id);
        for (const [, id] of live) expect(ids).toContain(id);
        // The retired job shared its request with the live h3: that request is still wanted.
        expect(pendingKeys(core)).not.toContain(
          "key:results:waiting0:1893629700:t1",
        );
      }));

    it("refuses Check again to a Captain and to a Sharpener who is not a manager", () =>
      inServer((core) => {
        for (const rank of ["captain", "alternate", "sharpener"])
          expect(() =>
            checkAgain(
              core,
              {
                actorId: "u",
                rank: () => rank,
                access: { manager: false, sharpener: rank === "sharpener" },
              } as unknown as Who,
              "g1",
              null,
              NOW * 1000,
            ),
          ).toThrow("Only a manager can check a game again.");
      }));

    const MANAGER = {
      actorId: "m",
      rank: () => null,
      access: { manager: true },
    } as unknown as Who;
    const room = (left: number) => ({
      paused: false,
      disallowed: [],
      fetch: "full",
      server: { budget: left, sent: 0, reserve: 0 },
      all: { budget: left, sent: 0, reserve: 0 },
    });

    it("Check again clears only that game's failure streak", () =>
      inServer((core, sql) => {
        seed(sql, { provider: "khl" });
        const a = addGame(sql, NOW - 3 * DAY, null, {
          provider: "khl",
          status: "final",
        });
        const b = addGame(sql, NOW - 4 * DAY, null, {
          provider: "khl",
          status: "final",
        });
        (core as { league?: unknown }).league = { fetch: "full" };
        for (const id of [a.id, b.id])
          core.storage.kv.put(`league-fail:t1:77:game-sheet:${id}`, 5);
        core.storage.kv.put("league-fail:t1:77:schedule", 5);
        checkAgain(core, MANAGER, a.id, room(50) as never, NOW * 1000);
        expect(
          core.storage.kv.get(`league-fail:t1:77:game-sheet:${a.id}`),
        ).toBe(undefined);
        expect(
          core.storage.kv.get(`league-fail:t1:77:game-sheet:${b.id}`),
        ).toBe(5);
        expect(core.storage.kv.get("league-fail:t1:77:schedule")).toBe(5);
      }));

    it("two presses on different games cannot both pass a budget with room for one", () =>
      inServer((core, sql) => {
        seed(sql, { provider: "khl" });
        const a = addGame(sql, NOW - 3 * DAY, null, {
          provider: "khl",
          status: "final",
        });
        const b = addGame(sql, NOW - 4 * DAY, null, {
          provider: "khl",
          status: "final",
        });
        (core as { league?: unknown }).league = { fetch: "full" };
        // Both presses read the same counts, with room for one game's jobs only.
        checkAgain(core, MANAGER, a.id, room(50) as never, NOW * 1000);
        const queued = sql
          .exec<{ n: number }>("SELECT COUNT(*) AS n FROM league_jobs")
          .one().n;
        expect(queued).toBeGreaterThan(0);
        expect(() =>
          checkAgain(core, MANAGER, b.id, room(queued) as never, NOW * 1000),
        ).toThrow();
      }));

    it("a restart in the middle of a retirement leaves nothing half done, and the next pass finishes it", () =>
      inServer((core, sql) => {
        retireRows(sql);
        const before = JSON.stringify(allRows(sql));
        const put = core.storage.kv.put.bind(core.storage.kv);
        // The marker is the last write: failing it stands for the object dying before the commit.
        core.storage.kv.put = (key: string, value: unknown) => {
          if (key === "league-cadence") throw new Error("restart");
          put(key, value);
        };
        expect(() => retireLeagueJobs(core)).toThrow("restart");
        core.storage.kv.put = put;
        expect(JSON.stringify(allRows(sql))).toBe(before);
        expect(core.storage.kv.get("league-cadence")).toBeUndefined();
        expect(pendingKeys(core)).toEqual([]);
        retireLeagueJobs(core);
        expect(
          allRows(sql).filter(
            (row) => row.state === "due" || row.state === "waiting",
          ),
        ).toEqual([]);
        expect(pendingKeys(core)).toHaveLength(SHAPES.length);
        expect(core.storage.kv.get("league-cadence")).toBe(2);
      }));

    it("a response for a retired waiting job, delivered twice, does nothing", () =>
      inServer((core, sql) => {
        retireRows(sql);
        retireLeagueJobs(core);
        const before = JSON.stringify(allRows(sql));
        for (let delivery = 0; delivery < 2; delivery++)
          leagueJobResponse(
            core,
            "results:waiting0:1893629700:t1",
            {
              key: "key:results:waiting0:1893629700:t1",
              status: 200,
              body: "{}",
            } as unknown as FeedResponse,
            NOW,
          );
        expect(JSON.stringify(allRows(sql))).toBe(before);
      }));

    it("plans the week's refresh and the next round after a retire, and none of the retired shapes", () =>
      inServer((core, sql) => {
        seed(sql, { provider: "khl", league: LEAGUE, season: SEASON });
        sql.exec("UPDATE team_league_links SET league_team_ref = ?", OURS);
        confirmedAt(sql, NOW - 30 * DAY);
        const game = khlGame(sql, NOW - 4 * HOUR, THEIRS);
        retireRows(sql);
        for (let hour = 0; hour <= 7 * 24; hour += 3)
          plan(core, NOW + hour * HOUR);
        const ids = allRows(sql).map((row) => row.id);
        expect(
          ids.some((id) => /^schedule-check:[^:]+:[^:]+:w\d{4}-/.test(id)),
        ).toBe(true);
        expect(ids.some((id) => id.startsWith(`results:${game.id}:`))).toBe(
          true,
        );
        expect(
          allRows(sql).filter(
            (row) => GONE.test(row.id) && row.state === "due",
          ),
        ).toEqual([]);
        expect(core.storage.kv.get("league-cadence")).toBe(2);
      }));

    it("never plans a retired shape for a season of games", () =>
      inServer((core, sql) => {
        timeline(sql);
        for (const hours of [0, 1, 3, 4, 12, 24, 48, 72, 96])
          plan(core, NOW + hours * HOUR);
        expect(allRows(sql).filter((row) => GONE.test(row.id))).toEqual([]);
      }));
  });
});
