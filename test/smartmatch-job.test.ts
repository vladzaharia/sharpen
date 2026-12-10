import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clear, confirm, markConflict } from "../src/core/links";
import type { Core } from "../src/core/module";
import { Profiles } from "../src/profiles";
import type { LeagueSheetRecord } from "../src/team/league/provider";
import { applySheet } from "../src/team/league/sheet";
import { DEFAULT_CHOICES, linkAccount, unlinkAccount } from "../src/team/merge";
import { teamModule } from "../src/team/module";
import {
  forget,
  levelsFor,
  markDirty,
  modelVersion,
  modelWake,
  pairsFor,
  refreshModels,
} from "../src/team/smartmatch/store";
import { turnTeamsOff, workshop } from "./helpers";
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
const FAILED = "lineup model refresh failed";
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

  it("keeps the old rows, the dirty mark and the cursor when a team throws", async () => {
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
      let message = "";
      try {
        refreshModels(core, NOON);
      } catch (error) {
        message = (error as Error).message;
      }
      // Fixed text: nothing of the cause or of the model reaches a log line.
      expect(message).toBe(FAILED);
      expect(dump(sql, "t1")).toEqual(before);
      expect(dirtyOf(sql)).toEqual(["t1"]);
      expect(core.storage.kv.get(NIGHT)).toEqual(cursor);
      sql.exec("DROP TRIGGER boom");
      refreshModels(core, NOON);
      expect(modelVersion(sql, "t1")).toBe(2);
      expect(dirtyOf(sql)).toEqual([]);
    });
  });

  it("bumps the version once for a late sheet correction", async () => {
    await inServer((core, sql) => {
      season(sql, "t1");
      markDirty(sql, "t1", SEC);
      refreshModels(core, NOON);
      expect(modelVersion(sql, "t1")).toBe(1);
      sql.exec(
        "UPDATE game_player_stats SET goals = 4, assists = 3 WHERE game_ref = 't1-g1' AND player_ref = 'ref-t1-b'",
      );
      markDirty(sql, "t1", SEC);
      refreshModels(core, NOON);
      expect(modelVersion(sql, "t1")).toBe(2);
      // The same correction arriving again, and the nightly walk, change nothing.
      markDirty(sql, "t1", SEC);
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

      forget(sql, "t1-a", SEC);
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
      ] as const) {
        const keys = rowsOf(sql, `PRAGMA foreign_key_list(${table})`).filter(
          (row) => row.table === "people",
        );
        expect(keys.map((row) => row.from).sort()).toEqual([...columns].sort());
      }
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
