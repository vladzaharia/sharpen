import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { clear, confirm, markConflict } from "../src/core/links";
import type { Core } from "../src/core/module";
import { Profiles } from "../src/profiles";
import { writeMark } from "../src/team/gameday";
import { type GameRow, onChanged } from "../src/team/games";
import type { LeagueSheetRecord } from "../src/team/league/provider";
import { applySheet, chooseSheet } from "../src/team/league/sheet";
import { DEFAULT_CHOICES, linkAccount, unlinkAccount } from "../src/team/merge";
import { teamModule } from "../src/team/module";
import { readEvidence } from "../src/team/smartmatch/evidence";
import { type GameEvidence, rateTeam } from "../src/team/smartmatch/rating";
import {
  forget,
  levelsFor,
  markDirty,
  modelVersion,
  modelWake,
  onMerged,
  onUnmerged,
  pairsFor,
  recompute,
  refreshModels,
} from "../src/team/smartmatch/store";
import { turnTeamsOff, workshop } from "./helpers";
import { expectLogs } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const DAY = 86400;
/** 12:00 in Los Angeles on a January day, in ms; the job's clock in every test below. */
const NOON = Date.UTC(2030, 0, 15, 20);
const EARLY = Date.UTC(2030, 0, 15, 11);
const SEC = NOON / 1000;
const NIGHT = "lineup-model:night";
const PEOPLE = ["a", "b", "c", "d"];

type Sql = SqlStorage;
const inServer = <T>(run: (core: Core, sql: Sql) => T | Promise<T>) =>
  runInDurableObject(workshop(), async (_, state) =>
    run({ storage: state.storage } as Core, state.storage.sql),
  );

/** A team with four players (two forwards and two defence) linked to league players. */
function team(sql: Sql, id: string) {
  sql.exec("INSERT INTO teams (id, name) VALUES (?, ?)", id, `Team ${id}`);
  sql.exec(
    "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'p', 'l', 's', ?, 't', 0)",
    id,
    `mine-${id}`,
  );
  for (const n of PEOPLE) {
    const who = `${id}-${n}`;
    sql.exec(
      "INSERT INTO people (id, name, number) VALUES (?, ?, '7')",
      who,
      `Player ${who}`,
    );
    sql.exec(
      "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, ?, 't', 0)",
      id,
      who,
    );
    sql.exec(
      "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'p', 'l', ?, 't', 0)",
      who,
      `ref-${who}`,
    );
  }
}

/** A finished game with a published lineup (a and b on a line, c and d a pair) and a goals and assists line per player. */
function played(
  sql: Sql,
  teamId: string,
  gameId: string,
  daysAgo: number,
  line: Record<string, [number, number]>,
) {
  sql.exec(
    "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, provider, league_ref, game_ref, created_at, updated_at) VALUES (?, ?, ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'final', 'p', 'l', ?, 0, 0)",
    gameId,
    teamId,
    SEC - daysAgo * DAY,
    SEC - daysAgo * DAY + 3600,
    gameId,
  );
  const slots = [
    ["L1C", "a"],
    ["L1W1", "b"],
    ["P1L", "c"],
    ["P1R", "d"],
  ].map(([slot, n]) => ({
    slot,
    personId: `${teamId}-${n}`,
    rankUsed: 1,
  }));
  sql.exec(
    "INSERT INTO rosters (game_id, state, published_slots, updated_at) VALUES (?, 'published', ?, 1)",
    gameId,
    JSON.stringify(slots),
  );
  for (const [n, [goals, assists]] of Object.entries(line))
    sql.exec(
      "INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, sheet_number, goalie, goals, assists, pim, source, sheet_hash, fetched_at) VALUES ('p', 'l', ?, ?, ?, ?, '7', 0, ?, ?, 0, 'league', 'h', 0)",
      gameId,
      `ref-${teamId}-${n}`,
      `mine-${teamId}`,
      n,
      goals,
      assists,
    );
}

const FIRST = { a: [2, 1], b: [0, 1], c: [0, 0], d: [0, 1] } as const;
const SECOND = { a: [1, 0], b: [1, 1], c: [1, 0], d: [0, 0] } as const;
const lines = (l: Record<string, readonly [number, number]>) =>
  l as Record<string, [number, number]>;

/** A team with two finished games, in the store's tables only as the job leaves them. */
function season(sql: Sql, id: string) {
  team(sql, id);
  played(sql, id, `${id}-g1`, 14, lines(FIRST));
  played(sql, id, `${id}-g2`, 7, lines(SECOND));
}

const rowsOf = (sql: Sql, query: string, ...values: SqlStorageValue[]) =>
  sql.exec(query, ...values).toArray();
const dirtyOf = (sql: Sql) =>
  rowsOf(sql, "SELECT team_id FROM lineup_dirty ORDER BY team_id").map(
    (row) => row.team_id,
  );
const waiting = (sql: Sql) =>
  rowsOf(
    sql,
    "SELECT team_id, fails, retry_at FROM lineup_dirty WHERE fails > 0 ORDER BY team_id",
  );
const dump = (sql: Sql, teamId: string) => ({
  version: modelVersion(sql, teamId),
  ratings: rowsOf(
    sql,
    "SELECT person_id, role, mu, n_eff FROM lineup_ratings WHERE team_id = ? ORDER BY person_id, role",
    teamId,
  ),
  pairs: rowsOf(
    sql,
    "SELECT unit, person_id, partner_id, score, together FROM lineup_pairs WHERE team_id = ? ORDER BY unit, person_id, partner_id",
    teamId,
  ),
});

const sheetGame = (gameRef: string) => ({
  id: gameRef,
  team_id: gameRef.split("-")[0] ?? "",
  provider: "p",
  league_ref: "l",
  season_ref: null,
  game_ref: gameRef,
  home: 1,
  opponent_ref: null,
  roll_call_confirmed_at: null,
});
/** A complete sheet naming our four players by their league refs. */
const sheetOf = (
  gameRef: string,
  players: [string, number, number][],
): LeagueSheetRecord => ({
  gameRef,
  sections: { goals: false, dressed: false, stats: true, penalties: false },
  complete: true,
  teams: [],
  dressed: [],
  players: players.map(([n, goals, assists]) => ({
    side: "home" as const,
    playerRef: `ref-${gameRef.split("-")[0]}-${n}`,
    name: n,
    number: "7",
    goals,
    assists,
    pim: 0,
  })),
  goalies: [],
  goals: [],
  penalties: [],
});

describe("the refresh job", () => {
  it("makes one version from a duplicate tick", async () => {
    await inServer((core, sql) => {
      season(sql, "t1");
      markDirty(sql, "t1", SEC);
      refreshModels(core, NOON);
      const first = dump(sql, "t1");
      expect(first.version).toBe(1);
      expect(first.ratings.length).toBeGreaterThan(0);
      expect(first.pairs.length).toBeGreaterThan(0);
      expect(dirtyOf(sql)).toEqual([]);
      // The same alarm delivered again, with and without a mark in between.
      refreshModels(core, NOON);
      markDirty(sql, "t1", SEC);
      refreshModels(core, NOON);
      expect(dump(sql, "t1")).toEqual(first);
    });
  });

  it("keeps the old rows and the cursor when a team throws, and logs only its id and error class", async () => {
    expectLogs("lineup_model_failed");
    await inServer((core, sql) => {
      season(sql, "t1");
      markDirty(sql, "t1", SEC);
      refreshModels(core, NOON);
      const before = dump(sql, "t1");
      sql.exec(
        "UPDATE game_player_stats SET goals = 5 WHERE player_ref = 'ref-t1-a'",
      );
      markDirty(sql, "t1", SEC);
      const cursor = { date: "2030-01-15", after: "" };
      core.storage.kv.put(NIGHT, cursor);
      sql.exec(
        "CREATE TRIGGER boom BEFORE UPDATE ON lineup_model BEGIN SELECT RAISE(ABORT, 'secret detail'); END",
      );
      // The step does not throw: the team waits and the walk goes on.
      refreshModels(core, NOON);
      expect(dump(sql, "t1")).toEqual(before);
      expect(waiting(sql)).toEqual([
        { team_id: "t1", fails: 1, retry_at: SEC + 60 },
      ]);
      // The walk passed the team, whose own wait is what holds it back.
      expect(core.storage.kv.get(NIGHT)).toEqual({
        date: "2030-01-15",
        after: null,
      });
      // Nothing of the cause or the model reaches a log line: the team and the kind of error only.
      const lines = vi
        .spyOn(console, "error")
        .mock.calls.map((c) => String(c[0]))
        .filter((line) => line.includes("lineup_model_failed"));
      expect(lines).toHaveLength(1);
      expect(JSON.parse(lines[0] ?? "")).toEqual({
        event: "lineup_model_failed",
        team: "t1",
        error: expect.stringMatching(/^[A-Za-z]+$/),
      });
      expect(lines.join()).not.toContain("secret");
      sql.exec("DROP TRIGGER boom");
      // Still inside its wait: left alone. Past it: computed.
      refreshModels(core, NOON + 30_000);
      expect(modelVersion(sql, "t1")).toBe(1);
      refreshModels(core, NOON + 61_000);
      expect(modelVersion(sql, "t1")).toBe(2);
      expect(dirtyOf(sql)).toEqual([]);
    });
  });

  it("does not let a failing team stop the others, and backs it off", async () => {
    expectLogs("lineup_model_failed");
    await inServer((core, sql) => {
      for (const id of ["t1", "t2", "t3"]) season(sql, id);
      sql.exec(
        "CREATE TRIGGER poison BEFORE INSERT ON lineup_model WHEN NEW.team_id = 't1' BEGIN SELECT RAISE(ABORT, 'secret detail'); END",
      );
      // The nightly walk meets the poisoned team first and goes on to the other two.
      refreshModels(core, NOON);
      expect([1, 2, 3].map((i) => modelVersion(sql, `t${i}`))).toEqual([
        0, 1, 1,
      ]);
      expect(core.storage.kv.get(NIGHT)).toEqual({
        date: "2030-01-15",
        after: null,
      });
      expect(waiting(sql)).toEqual([
        { team_id: "t1", fails: 1, retry_at: SEC + 60 },
      ]);
      // The wake is when its wait ends.
      expect(modelWake(core, NOON)[0]).toBe((SEC + 60) * 1000);
      // Each failure doubles the wait, up to an hour.
      refreshModels(core, NOON + 61_000);
      expect(waiting(sql)).toEqual([
        { team_id: "t1", fails: 2, retry_at: SEC + 61 + 120 },
      ]);
      for (let i = 0; i < 10; i++)
        refreshModels(core, NOON + (i + 1) * 4_000_000);
      expect(waiting(sql)[0]?.fails).toBe(12);
      const last = waiting(sql)[0];
      expect(Number(last?.retry_at) - (SEC + 40_000)).toBe(3600);
    });
  });

  it("does not fill the batch with failing teams", async () => {
    expectLogs("lineup_model_failed");
    await inServer((core, sql) => {
      for (let i = 1; i <= 6; i++) season(sql, `t${i}`);
      sql.exec(
        "CREATE TRIGGER poison BEFORE INSERT ON lineup_model WHEN NEW.team_id != 't6' BEGIN SELECT RAISE(ABORT, 'x'); END",
      );
      for (let i = 1; i <= 5; i++) markDirty(sql, `t${i}`, SEC);
      markDirty(sql, "t6", SEC + 1);
      refreshModels(core, NOON);
      expect(modelVersion(sql, "t6")).toBe(0);
      expect(waiting(sql).map((row) => row.fails)).toEqual([1, 1, 1, 1, 1]);
      // The five wait; the next tick reaches the sixth.
      refreshModels(core, NOON);
      expect(modelVersion(sql, "t6")).toBe(1);
    });
  });

  it("does not serve a model stored in an older format, and recomputes it once", async () => {
    await inServer((core, sql) => {
      season(sql, "t1");
      markDirty(sql, "t1", SEC);
      refreshModels(core, NOON);
      expect(modelVersion(sql, "t1")).toBe(1);
      const served = levelsFor(sql, "t1");
      expect(Object.keys(served)).not.toEqual([]);
      // What an earlier release left: the same rows, a hash with no format in front, other constants.
      sql.exec(
        "UPDATE lineup_model SET content_hash = 'old' WHERE team_id = 't1'",
      );
      expect(modelVersion(sql, "t1")).toBe(0);
      expect(levelsFor(sql, "t1")).toEqual({});
      expect(pairsFor(sql, "t1")).toEqual({});
      // The nightly walk finds it, rebuilds it in the current format and moves the version on.
      core.storage.kv.delete(NIGHT);
      refreshModels(core, NOON);
      expect(modelVersion(sql, "t1")).toBe(2);
      expect(levelsFor(sql, "t1")).toEqual(served);
      core.storage.kv.delete(NIGHT);
      refreshModels(core, NOON);
      expect(modelVersion(sql, "t1")).toBe(2);
    });
  });

  it("moves the version of a team the person is reached in only through pair rows", async () => {
    await inServer((core, sql) => {
      season(sql, "t1");
      markDirty(sql, "t1", SEC);
      refreshModels(core, NOON);
      const before = modelVersion(sql, "t1");
      expect(before).toBeGreaterThan(0);
      // The person left the roster and has no rating row, but a pair row still names them.
      sql.exec("DELETE FROM team_players WHERE person_id = 't1-a'");
      sql.exec("DELETE FROM lineup_ratings WHERE person_id = 't1-a'");
      expect(
        rowsOf(
          sql,
          "SELECT 1 FROM lineup_pairs WHERE person_id = 't1-a' OR partner_id = 't1-a'",
        ),
      ).not.toEqual([]);
      expect(forget(sql, "t1-a", SEC)).toBe(true);
      expect(modelVersion(sql, "t1")).toBe(before + 1);
      expect(dirtyOf(sql)).toEqual(["t1"]);
    });
  });

  it("bumps the version once for a late sheet correction", async () => {
    await inServer((core, sql) => {
      season(sql, "t1");
      markDirty(sql, "t1", SEC);
      refreshModels(core, NOON);
      expect(modelVersion(sql, "t1")).toBe(1);
      expect(dirtyOf(sql)).toEqual([]);
      // The league corrects a line after the game and the sheet is applied again.
      const correct = () =>
        applySheet(
          core,
          sheetGame("t1-g1"),
          sheetOf("t1-g1", [
            ["a", 2, 1],
            ["b", 4, 3],
            ["c", 0, 0],
            ["d", 0, 1],
          ]),
          "league",
          SEC,
        );
      correct();
      expect(dirtyOf(sql)).toEqual(["t1"]);
      refreshModels(core, NOON);
      expect(modelVersion(sql, "t1")).toBe(2);
      // The same sheet arriving again, and the nightly walk, change nothing.
      correct();
      expect(dirtyOf(sql)).toEqual(["t1"]);
      refreshModels(core, NOON);
      core.storage.kv.delete(NIGHT);
      refreshModels(core, NOON);
      expect(modelVersion(sql, "t1")).toBe(2);
    });
  });

  it("marks the team when a sheet has no matched names", async () => {
    await inServer((core, sql) => {
      season(sql, "t1");
      played(sql, "t1", "t1-g3", 1, {});
      markDirty(sql, "t1", SEC);
      refreshModels(core, NOON);
      expect(dirtyOf(sql)).toEqual([]);
      const sheet: LeagueSheetRecord = {
        gameRef: "t1-g3",
        sections: {
          goals: false,
          dressed: false,
          stats: true,
          penalties: false,
        },
        complete: true,
        teams: [],
        dressed: [],
        players: [
          {
            side: "home",
            playerRef: "zz",
            name: "Stranger Nobody",
            number: "99",
            goals: 1,
            assists: 0,
            pim: 0,
          },
        ],
        goalies: [],
        goals: [],
        penalties: [],
      };
      applySheet(
        core,
        {
          id: "t1-g3",
          team_id: "t1",
          provider: "p",
          league_ref: "l",
          season_ref: null,
          game_ref: "t1-g3",
          home: 1,
          opponent_ref: null,
          roll_call_confirmed_at: null,
        },
        sheet,
        "league",
        SEC,
      );
      expect(dirtyOf(sql)).toEqual(["t1"]);
    });
  });

  it("walks at most five teams a tick, dirty teams first, and waits for 04:00", async () => {
    await inServer((core, sql) => {
      for (let i = 1; i <= 7; i++) season(sql, `t${i}`);
      const versions = () =>
        [1, 2, 3, 4, 5, 6, 7].map((i) => modelVersion(sql, `t${i}`));
      // Before 04:00 local nothing walks.
      refreshModels(core, EARLY);
      expect(versions()).toEqual([0, 0, 0, 0, 0, 0, 0]);
      markDirty(sql, "t7", SEC);
      refreshModels(core, NOON);
      expect(versions()).toEqual([1, 1, 1, 1, 0, 0, 1]);
      expect(dirtyOf(sql)).toEqual([]);
      expect(core.storage.kv.get(NIGHT)).toEqual({
        date: "2030-01-15",
        after: "t4",
      });
      refreshModels(core, NOON);
      expect(versions()).toEqual([1, 1, 1, 1, 1, 1, 1]);
      expect(core.storage.kv.get(NIGHT)).toEqual({
        date: "2030-01-15",
        after: null,
      });
      // The next day it starts again, and an unchanged team keeps its version.
      const next = NOON + DAY * 1000;
      refreshModels(core, next);
      expect(core.storage.kv.get(NIGHT)).toEqual({
        date: "2030-01-16",
        after: "t5",
      });
      refreshModels(core, next);
      expect(core.storage.kv.get(NIGHT)).toEqual({
        date: "2030-01-16",
        after: null,
      });
      expect(versions()).toEqual([1, 1, 1, 1, 1, 1, 1]);
    });
  });

  it("counts a game only for players who attended", async () => {
    await inServer((core, sql) => {
      season(sql, "t1");
      sql.exec(
        "INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at) VALUES ('t1-g1', 't1-c', 'no_show', 'roll-call', 't', 0), ('t1-g2', 't1-c', 'excused', 'roll-call', 't', 0)",
      );
      markDirty(sql, "t1", SEC);
      refreshModels(core, NOON);
      const levels = levelsFor(sql, "t1");
      expect(Object.keys(levels).sort()).toEqual(["t1-a", "t1-b", "t1-d"]);
      const pairs = pairsFor(sql, "t1");
      expect(Object.keys(pairs).some((key) => key.includes("t1-c"))).toBe(
        false,
      );
      // Only a band and its uncertainty leave the store.
      expect(Object.keys(levels["t1-a"]?.F ?? {}).sort()).toEqual([
        "band",
        "u",
      ]);
      expect(levelsFor(sql, "t1", ["t1-a"])).toEqual({
        "t1-a": levels["t1-a"],
      });
    });
  });
});

describe("what a person, a link or a team does to the model", () => {
  it("forgets a person for good and keeps them out of merges", async () => {
    await inServer((core, sql) => {
      season(sql, "t1");
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES ('acc', 'Account', '')",
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES ('100000000000000700', 'acc', '[]')",
      );
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', 'acc', 't', 0)",
      );
      markDirty(sql, "t1", SEC);
      refreshModels(core, NOON);
      expect(levelsFor(sql, "t1")["t1-a"]).toBeDefined();

      const beforeForget = modelVersion(sql, "t1");
      forget(sql, "t1-a", SEC);
      // The rows changed, so the version did too, before the next tick.
      expect(modelVersion(sql, "t1")).toBe(beforeForget + 1);
      expect(levelsFor(sql, "t1")["t1-a"]).toBeUndefined();
      expect(
        Object.keys(pairsFor(sql, "t1")).some((key) => key.includes("t1-a")),
      ).toBe(false);
      expect(dirtyOf(sql)).toEqual(["t1"]);
      const afterForget = modelVersion(sql, "t1");
      refreshModels(core, NOON);
      expect(modelVersion(sql, "t1")).toBe(afterForget + 1);
      // The stored games still name them, and they still count for nothing.
      core.storage.kv.delete(NIGHT);
      markDirty(sql, "t1", SEC);
      refreshModels(core, NOON);
      expect(levelsFor(sql, "t1")["t1-a"]).toBeUndefined();

      // Merging a forgotten account into a player forgets the player.
      forget(sql, "acc", SEC);
      linkAccount(
        sql,
        "100000000000000700",
        "t1-b",
        DEFAULT_CHOICES,
        "mgr",
        SEC,
      );
      expect(
        rowsOf(
          sql,
          "SELECT person_id FROM lineup_excluded ORDER BY person_id",
        ).map((row) => row.person_id),
      ).toEqual(["acc", "t1-a", "t1-b"]);
      expect(dirtyOf(sql)).toEqual(["t1"]);
      // Nothing hidden is copied into the merge record.
      const record = rowsOf(sql, "SELECT moved, dropped FROM player_merges")[0];
      expect(`${record?.moved}${record?.dropped}`).not.toMatch(/lineup/);
      refreshModels(core, NOON);
      expect(levelsFor(sql, "t1")["t1-b"]).toBeUndefined();
    });
  });

  it("recomputes both teams on a merge and on unlink", async () => {
    await inServer((core, sql) => {
      season(sql, "t1");
      team(sql, "t2");
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES ('acc', 'Account', '')",
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES ('100000000000000701', 'acc', '[]')",
      );
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t2', 'acc', 't', 0)",
      );
      markDirty(sql, "t1", SEC);
      refreshModels(core, NOON);
      expect(dirtyOf(sql)).toEqual([]);
      linkAccount(
        sql,
        "100000000000000701",
        "t1-b",
        DEFAULT_CHOICES,
        "mgr",
        SEC,
      );
      expect(dirtyOf(sql)).toEqual(["t1", "t2"]);
      // Nobody was forgotten, so nobody is excluded.
      expect(rowsOf(sql, "SELECT person_id FROM lineup_excluded")).toEqual([]);
      refreshModels(core, NOON);
      expect(dirtyOf(sql)).toEqual([]);
      unlinkAccount(sql, "100000000000000701", "mgr", SEC);
      expect(dirtyOf(sql)).toEqual(["t1", "t2"]);
    });
  });

  it("gives the survivor back what a merge made them inherit", async () => {
    await inServer((core, sql) => {
      season(sql, "t1");
      for (const [id, discord] of [
        ["acc", "100000000000000702"],
        ["acc2", "100000000000000703"],
      ] as const) {
        sql.exec(
          "INSERT INTO people (id, name, number) VALUES (?, ?, '')",
          id,
          id,
        );
        sql.exec(
          "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, '[]')",
          discord,
          id,
        );
      }
      markDirty(sql, "t1", SEC);
      refreshModels(core, NOON);
      forget(sql, "acc", SEC);
      // The survivor takes the exclusion and remembers whose it was.
      linkAccount(
        sql,
        "100000000000000702",
        "t1-b",
        DEFAULT_CHOICES,
        "mgr",
        SEC,
      );
      const excluded = () =>
        rowsOf(
          sql,
          "SELECT person_id, inherited FROM lineup_excluded ORDER BY person_id",
        );
      expect(excluded()).toEqual([
        { person_id: "acc", inherited: 0 },
        { person_id: "t1-b", inherited: 1 },
      ]);
      refreshModels(core, NOON);
      expect(levelsFor(sql, "t1")["t1-b"]).toBeUndefined();
      // Unlinking gives it back: the person split off stays forgotten, the survivor is rated again.
      unlinkAccount(sql, "100000000000000702", "mgr", SEC);
      expect(excluded()).toEqual([{ person_id: "acc", inherited: 0 }]);
      refreshModels(core, NOON);
      expect(levelsFor(sql, "t1")["t1-b"]).toBeDefined();
      // A survivor forgotten in their own right stays forgotten.
      forget(sql, "t1-c", SEC);
      forget(sql, "acc2", SEC);
      linkAccount(
        sql,
        "100000000000000703",
        "t1-c",
        DEFAULT_CHOICES,
        "mgr",
        SEC,
      );
      unlinkAccount(sql, "100000000000000703", "mgr", SEC);
      expect(excluded().map((row) => row.person_id)).toEqual([
        "acc",
        "acc2",
        "t1-c",
      ]);
    });
  });

  it("keeps the survivor excluded while another forgotten person is still merged in", async () => {
    await inServer((core, sql) => {
      season(sql, "t1");
      for (const id of ["acc", "acc2"]) {
        sql.exec(
          "INSERT INTO people (id, name, number) VALUES (?, ?, '')",
          id,
          id,
        );
        forget(sql, id, SEC);
        // What a merge tells the store, twice into the same person.
        onMerged(sql, id, "t1-b", SEC);
      }
      const survivor = () =>
        rowsOf(sql, "SELECT 1 FROM lineup_excluded WHERE person_id = 't1-b'")
          .length;
      expect(survivor()).toBe(1);
      expect(
        rowsOf(
          sql,
          "SELECT via FROM lineup_excluded_via WHERE person_id = 't1-b' ORDER BY via",
        ).map((row) => row.via),
      ).toEqual(["acc", "acc2"]);
      // Unlinking one leaves the other merged in, so the survivor stays out, whichever is undone first.
      onUnmerged(sql, "t1-b", "acc", SEC);
      expect(survivor()).toBe(1);
      refreshModels(core, NOON);
      expect(levelsFor(sql, "t1")["t1-b"]).toBeUndefined();
      // Unlinking the last one gives the survivor back.
      onUnmerged(sql, "t1-b", "acc2", SEC);
      expect(survivor()).toBe(0);
      refreshModels(core, NOON);
      expect(levelsFor(sql, "t1")["t1-b"]).toBeDefined();
      // A survivor forgotten in their own right stays out whatever is undone.
      forget(sql, "t1-c", SEC);
      onMerged(sql, "acc", "t1-c", SEC);
      onUnmerged(sql, "t1-c", "acc", SEC);
      expect(
        rowsOf(sql, "SELECT 1 FROM lineup_excluded WHERE person_id = 't1-c'")
          .length,
      ).toBe(1);
    });
  });

  it("marks the teams of a player whose league link changes", async () => {
    await inServer((core, sql) => {
      season(sql, "t1");
      season(sql, "t2");
      markDirty(sql, "t1", SEC);
      markDirty(sql, "t2", SEC);
      refreshModels(core, NOON);
      clear(sql, "player-league", "t1-a", "mgr");
      expect(dirtyOf(sql)).toEqual(["t1"]);
      refreshModels(core, NOON);
      confirm(sql, "player-league", "t1-a", "p:l:ref-t1-a", "mgr");
      expect(dirtyOf(sql)).toEqual(["t1"]);
      refreshModels(core, NOON);
      markConflict(sql, "team-league", "t2", "gone", "p:l:s:mine-t2");
      expect(dirtyOf(sql)).toEqual(["t2"]);
      refreshModels(core, NOON);
      clear(sql, "team-league", "t2", "mgr");
      expect(dirtyOf(sql)).toEqual(["t2"]);
    });
  });

  it("leaves nothing behind when a team is deleted", async () => {
    await inServer((core, sql) => {
      season(sql, "t1");
      season(sql, "t2");
      sql.exec(
        "INSERT INTO team_lineup_method (team_id, method, set_by, set_at) VALUES ('t1', 'traditional', 'mgr', 0)",
      );
      markDirty(sql, "t1", SEC);
      refreshModels(core, NOON);
      markDirty(sql, "t1", SEC);
      const other = dump(sql, "t2");
      new Profiles(sql).deleteTeam("t1");
      for (const table of [
        "lineup_ratings",
        "lineup_pairs",
        "lineup_model",
        "lineup_dirty",
        "team_lineup_method",
      ])
        expect(
          rowsOf(sql, `SELECT 1 FROM ${table} WHERE team_id = 't1'`),
        ).toEqual([]);
      expect(dump(sql, "t2")).toEqual(other);
      expect(other.version).toBe(1);
    });
  });

  it("shows the merge guard every person column", async () => {
    await inServer((_, sql) => {
      for (const [table, columns] of [
        ["lineup_ratings", ["person_id"]],
        ["lineup_pairs", ["person_id", "partner_id"]],
        ["lineup_excluded", ["person_id"]],
        ["lineup_excluded_via", ["person_id", "via"]],
      ] as const) {
        const keys = rowsOf(sql, `PRAGMA foreign_key_list(${table})`).filter(
          (row) => row.table === "people",
        );
        expect(keys.map((row) => row.from).sort()).toEqual([...columns].sort());
      }
    });
  });
});

describe("the evidence and the walk", () => {
  it("reads the same few queries however many games a team has played", async () => {
    await inServer((_, sql) => {
      const reads = (teamId: string) => {
        let count = 0;
        const counted = {
          exec: (query: string, ...values: SqlStorageValue[]) => {
            count++;
            return sql.exec(query, ...values);
          },
        } as unknown as Sql;
        recompute(counted, teamId, SEC);
        return count;
      };
      season(sql, "t1");
      recompute(sql, "t1", SEC);
      // An unchanged recompute writes nothing, so every query it makes is a read.
      const few = reads("t1");
      for (let i = 3; i <= 40; i++)
        played(sql, "t1", `t1-g${i}`, i, lines(i % 2 ? FIRST : SECOND));
      recompute(sql, "t1", SEC);
      const many = reads("t1");
      // Before batching: 15 queries for 2 games and 167 for 40 (4 per game plus a fixed part). Now: 12 for both (one read of the team's league links for the division records).
      expect(few).toBe(many);
      expect(many).toBe(12);
    });
  });

  it("learns who shared a numbered line without treating them as a forward line or defense pair", async () => {
    await inServer((_core, sql) => {
      team(sql, "t1");
      played(sql, "t1", "g", 7, lines(FIRST));
      sql.exec(
        "UPDATE rosters SET published_slots = ? WHERE game_id = 'g'",
        JSON.stringify([
          { slot: "L1S1", personId: "t1-a" },
          { slot: "L1S2", personId: "t1-b" },
          { slot: "L2S1", personId: "t1-c" },
          { slot: "L2S2", personId: "t1-d" },
        ]),
      );
      const evidence = readEvidence(sql, "t1", new Set());
      expect(evidence.rows.find((r) => r.personId === "t1-a")?.mates).toEqual([
        "t1-b",
      ]);
      expect(evidence.rows.find((r) => r.personId === "t1-d")?.mates).toEqual([
        "t1-c",
      ]);
      expect(evidence.games).toEqual([]);
    });
  });

  it("pins the levels a team's games give, per game, person and role", async () => {
    await inServer((core, sql) => {
      season(sql, "t1");
      season(sql, "t2");
      // More games with their own lines, a minor, and a player who did not attend one of them.
      const THIRD = { a: [0, 0], b: [3, 2], c: [1, 1], d: [0, 0] } as const;
      const FOURTH = { a: [1, 2], b: [0, 0], c: [2, 0], d: [1, 1] } as const;
      played(sql, "t1", "t1-g3", 3, lines(THIRD));
      played(sql, "t1", "t1-g4", 1, lines(FOURTH));
      sql.exec(
        "UPDATE game_player_stats SET pim = 3 WHERE game_ref = 't1-g3' AND player_ref = 'ref-t1-b'",
      );
      sql.exec(
        "INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at) VALUES ('t1-g4', 't1-c', 'no_show', 'roll-call', 't', 0)",
      );
      // Another team's games sit in the same tables and must not leak in.
      played(
        sql,
        "t2",
        "t2-g3",
        2,
        lines({ a: [9, 9], b: [9, 9], c: [9, 9], d: [9, 9] }),
      );
      markDirty(sql, "t1", SEC);
      markDirty(sql, "t2", SEC);
      refreshModels(core, NOON);

      // The same games written out by hand and rated by the pure functions.
      const today = Math.floor(SEC / DAY);
      const mates: Record<string, string[]> = {
        a: ["b"],
        b: ["a"],
        c: ["d"],
        d: ["c"],
      };
      const role = (n: string) => (n === "a" || n === "b" ? "F" : "D");
      const games: [
        string,
        number,
        Record<string, readonly [number, number]>,
        string[],
      ][] = [
        ["t1-g1", 14, FIRST, ["a", "b", "c", "d"]],
        ["t1-g2", 7, SECOND, ["a", "b", "c", "d"]],
        ["t1-g3", 3, THIRD, ["a", "b", "c", "d"]],
        ["t1-g4", 1, FOURTH, ["a", "b", "d"]],
      ];
      const rows: GameEvidence[] = games.flatMap(([gameId, ago, line, here]) =>
        here.map((n) => ({
          gameId,
          personId: `t1-${n}`,
          role: role(n) as "F" | "D",
          day: today - ago,
          pim: gameId === "t1-g3" && n === "b" ? 3 : 0,
          credits: null,
          goals: line[n]?.[0] ?? 0,
          assists: line[n]?.[1] ?? 0,
          mates: (mates[n] ?? [])
            .filter((m) => here.includes(m))
            .map((m) => `t1-${m}`),
        })),
      );
      const expected = rateTeam(rows, today - 1);
      const levels = levelsFor(sql, "t1");
      expect(expected.people).toHaveLength(4);
      for (const person of expected.people) {
        const got = levels[person.personId]?.[person.role];
        expect(got?.band, person.personId).toBe(person.level.band);
        expect(got?.u).toBeCloseTo(person.level.u, 3);
      }
      expect(Object.keys(levels).sort()).toEqual([
        "t1-a",
        "t1-b",
        "t1-c",
        "t1-d",
      ]);
    });
  });

  it("marks the team when a game turns final, changes its result or is called off", async () => {
    await inServer((core, sql) => {
      season(sql, "t1");
      sql.exec("UPDATE games SET status = 'scheduled' WHERE id = 't1-g2'");
      markDirty(sql, "t1", SEC);
      refreshModels(core, NOON);
      const game = () =>
        rowsOf(sql, "SELECT * FROM games WHERE id = 't1-g2'")[0] as GameRow;
      // Nothing about a game still to come matters to the model.
      const scheduled = game();
      sql.exec("UPDATE games SET opponent = 'Bears' WHERE id = 't1-g2'");
      onChanged(sql, "t1-g2", scheduled, SEC);
      expect(dirtyOf(sql)).toEqual([]);
      // It turns final.
      sql.exec("UPDATE games SET status = 'final' WHERE id = 't1-g2'");
      onChanged(sql, "t1-g2", scheduled, SEC);
      expect(dirtyOf(sql)).toEqual(["t1"]);
      refreshModels(core, NOON);
      // Its result is corrected.
      const final = game();
      sql.exec(
        "UPDATE games SET goals_for = 4, goals_against = 1, result = 'W' WHERE id = 't1-g2'",
      );
      onChanged(sql, "t1-g2", final, SEC);
      expect(dirtyOf(sql)).toEqual(["t1"]);
      refreshModels(core, NOON);
      // The same row again changes nothing.
      onChanged(sql, "t1-g2", game(), SEC);
      expect(dirtyOf(sql)).toEqual([]);
      // It is called off after being final.
      const before = game();
      sql.exec("UPDATE games SET status = 'cancelled' WHERE id = 't1-g2'");
      onChanged(sql, "t1-g2", before, SEC);
      expect(dirtyOf(sql)).toEqual(["t1"]);
    });
  });

  it("marks the team when attendance changes after the game is final", async () => {
    await inServer((core, sql) => {
      season(sql, "t1");
      played(sql, "t1", "t1-g3", -2, {});
      sql.exec("UPDATE games SET status = 'scheduled' WHERE id = 't1-g3'");
      markDirty(sql, "t1", SEC);
      refreshModels(core, NOON);
      const mark = (gameId: string) =>
        writeMark(
          sql,
          { id: gameId, roll_call_confirmed_at: null },
          "t1-c",
          "no_show",
          "roll-call",
          "mgr",
          SEC,
          null,
        );
      // A game still to be played is not evidence yet.
      mark("t1-g3");
      expect(dirtyOf(sql)).toEqual([]);
      mark("t1-g1");
      expect(dirtyOf(sql)).toEqual(["t1"]);
      refreshModels(core, NOON);
      // A disagreement settled for the sheet turns a mark into here.
      sql.exec(
        "INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at, disagreement) VALUES ('t1-g2', 't1-d', 'excused', 'roll-call', 'mgr', 0, 'sheet-played')",
      );
      expect(
        chooseSheet(sql, "t1-g2", "t1-d:sheet-played", "use-sheet", "mgr", SEC),
      ).toBe("here");
      expect(dirtyOf(sql)).toEqual(["t1"]);
    });
  });

  it("keeps a player on two teams apart", async () => {
    await inServer((core, sql) => {
      season(sql, "t1");
      season(sql, "t2");
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t2', 't1-a', 't', 0)",
      );
      played(sql, "t2", "t2-g3", 3, {});
      sql.exec(
        "INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, sheet_number, goalie, goals, assists, pim, source, sheet_hash, fetched_at) VALUES ('p', 'l', 't2-g3', 'ref-t1-a', 'mine-t2', 'a', '7', 0, 6, 6, 0, 'league', 'h', 0)",
      );
      markDirty(sql, "t1", SEC);
      markDirty(sql, "t2", SEC);
      refreshModels(core, NOON);
      const mine = dump(sql, "t1");
      expect(levelsFor(sql, "t1")["t1-a"]).toBeDefined();
      expect(levelsFor(sql, "t2")["t1-a"]).toBeDefined();
      // Each team's rating comes from that team's own games.
      const mu = (teamId: string) =>
        rowsOf(
          sql,
          "SELECT mu FROM lineup_ratings WHERE team_id = ? AND person_id = 't1-a'",
          teamId,
        ).map((row) => row.mu);
      expect(mu("t1")).not.toEqual(mu("t2"));
      // More games for the other team leave this team's model as it was.
      played(sql, "t2", "t2-g4", 2, lines(SECOND));
      markDirty(sql, "t2", SEC);
      refreshModels(core, NOON);
      expect(dump(sql, "t1")).toEqual(mine);
      // Forgetting the person reaches both teams.
      forget(sql, "t1-a", SEC);
      expect(dirtyOf(sql)).toEqual(["t1", "t2"]);
      refreshModels(core, NOON);
      expect(levelsFor(sql, "t1")["t1-a"]).toBeUndefined();
      expect(levelsFor(sql, "t2")["t1-a"]).toBeUndefined();
    });
  });

  it("carries on the nightly walk after a restart", async () => {
    await inServer((core, sql) => {
      for (let i = 1; i <= 7; i++) season(sql, `t${i}`);
      refreshModels(core, NOON);
      expect(core.storage.kv.get(NIGHT)).toEqual({
        date: "2030-01-15",
        after: "t5",
      });
      // Changes the walk has already passed are not looked at again today.
      sql.exec(
        "UPDATE game_player_stats SET goals = 9 WHERE league_team_ref = 'mine-t1'",
      );
    });
    // A fresh object over the same storage: only what the walk stored survives.
    await inServer((core, sql) => {
      refreshModels(core, NOON);
      expect(core.storage.kv.get(NIGHT)).toEqual({
        date: "2030-01-15",
        after: null,
      });
      expect(
        [1, 2, 3, 4, 5, 6, 7].map((i) => modelVersion(sql, `t${i}`)),
      ).toEqual([1, 1, 1, 1, 1, 1, 1]);
      // Tomorrow's walk starts again and finds the change.
      refreshModels(core, NOON + DAY * 1000);
      expect(modelVersion(sql, "t1")).toBe(2);
    });
  });

  it("recomputes a team once in a tick", async () => {
    await inServer((_, sql) => {
      for (const id of ["t1", "t2", "t3"]) season(sql, id);
      markDirty(sql, "t2", SEC);
      let recomputed = 0;
      const counted = {
        sql: {
          exec: (query: string, ...values: SqlStorageValue[]) => {
            if (query.includes("content_hash FROM lineup_model")) recomputed++;
            return sql.exec(query, ...values);
          },
        },
        kv: { get: () => undefined, put: () => {} },
        transactionSync: <T>(run: () => T) => run(),
      };
      refreshModels({ storage: counted } as unknown as Core, NOON);
      // The dirty pass did t2; the walk covers the other two and skips it.
      expect(recomputed).toBe(3);
    });
  });
});

describe("the module", () => {
  it("recomputes on the first tick after it is turned back on", async () => {
    await inServer((core, sql) => {
      season(sql, "t1");
      turnTeamsOff(core.storage);
      markDirty(sql, "t1", SEC);
      return core.storage.setAlarm(Date.now());
    });
    await runDurableObjectAlarm(workshop());
    await inServer((core, sql) => {
      expect(modelVersion(sql, "t1")).toBe(0);
      expect(dirtyOf(sql)).toEqual(["t1"]);
      core.storage.kv.delete("modules");
      return core.storage.setAlarm(Date.now());
    });
    await runDurableObjectAlarm(workshop());
    await inServer((_, sql) => {
      expect(modelVersion(sql, "t1")).toBe(1);
      expect(dirtyOf(sql)).toEqual([]);
    });
  });
});

describe("the wake", () => {
  it("is now while teams wait or tonight's walk is open, else the next 04:00", async () => {
    await inServer((core, sql) => {
      const at = (h: number, day = 15) => Date.UTC(2030, 0, day, h);
      // No finished game to learn from: no wake.
      team(sql, "t1");
      expect(modelWake(core, NOON)).toEqual([]);
      played(sql, "t1", "t1-g1", 1, {});
      // A walk not yet done today, after 04:00: now.
      expect(modelWake(core, NOON)).toEqual([NOON]);
      // Before 04:00 local the next time is 04:00 today (12:00 UTC in January).
      expect(modelWake(core, EARLY)).toEqual([at(12)]);
      // Done for the day: tomorrow at 04:00.
      core.storage.kv.put(NIGHT, { date: "2030-01-15", after: null });
      expect(modelWake(core, NOON)).toEqual([at(12, 16)]);
      // A dirty team wakes it now, whatever the hour.
      markDirty(sql, "t1", SEC);
      expect(modelWake(core, EARLY)).toEqual([EARLY]);
      sql.exec("DELETE FROM lineup_dirty");
      // The server's zone decides the hour: 04:00 in New York is 09:00 UTC.
      core.storage.kv.put("settings", { timeZone: "America/New_York" });
      expect(modelWake(core, NOON)).toEqual([at(9, 16)]);
      // A walk left open from an earlier date is open again today.
      core.storage.kv.put(NIGHT, { date: "2030-01-14", after: "t3" });
      expect(modelWake(core, NOON)).toEqual([NOON]);
      // Summer time: 04:00 in Los Angeles is 11:00 UTC.
      core.storage.kv.delete("settings");
      core.storage.kv.put(NIGHT, { date: "2030-07-01", after: null });
      expect(modelWake(core, Date.UTC(2030, 6, 1, 20))).toEqual([
        Date.UTC(2030, 6, 2, 11),
      ]);
    });
  });
});
