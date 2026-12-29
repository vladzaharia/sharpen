import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { deleteGame } from "../src/team/games";
import { runGameMerged } from "../src/team/league/game-merged";
import "../src/team/module";
import { seedRules } from "../src/team/rules/store";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { saveGameSettings } from "../src/team/settings";
import { examOf, proven, teamSilent } from "../src/team/who-comes/exam";
import {
  capped,
  HAND,
  lookAt,
  shares,
  willOf,
} from "../src/team/who-comes/model";
import {
  tickWhoComes,
  whoComesWake,
  willCome,
} from "../src/team/who-comes/store";
import { namespace } from "./helpers";
import { chooseBook } from "./helpers/team-rulebook";

const DAY = 86_400;
const HOUR = 3600;
const WEEK = 7 * DAY;
/** 20:00 UTC, noon in Los Angeles. */
const START = Date.UTC(2026, 0, 3, 20) / 1000;
const starts = (i: number) => START + i * WEEK;

describe("the worth of an answer", () => {
  it("is the hand start with nothing counted", () => {
    expect(shares({}, {})).toEqual(HAND);
  });

  it("puts the team's counts on the others' on the hand start", () => {
    // (30 + 20 * .93) / (40 + 20)
    expect(shares({ in: [40, 30] }, {}).in).toBeCloseTo(0.81, 10);
    // P = (40 + 20 * .93) / 100 = .586; own w = (20 + 20P) / 40
    expect(shares({}, { in: [80, 40] }).in).toBeCloseTo(0.586, 10);
    expect(shares({ in: [20, 20] }, { in: [80, 40] }).in).toBeCloseTo(
      0.793,
      10,
    );
  });

  it("adds the shares, whole, never above what the team takes", () => {
    const kinds = [...Array(8).fill("in"), "maybe", "maybe"] as (
      | "in"
      | "maybe"
    )[];
    expect(willOf(kinds, HAND, null)).toBe(8);
    expect(willOf(kinds, HAND, 7)).toBe(7);
  });

  it("takes at most 400 answers of a kind from one server", () => {
    expect(capped({ in: [800, 600], out: [3, 0] })).toEqual({
      in: [400, 300],
      out: [3, 0],
    });
  });

  it("has a look from six days before to the start", () => {
    expect(
      [145, 144, 84, 83, 36, 35, 1, 0].map((h) => lookAt(h * HOUR)),
    ).toEqual([null, 120, 120, 48, 48, 24, 24, null]);
  });
});

/** `n` games where ours hit, the In count missed by four and the average by three. */
const good = (n: number) =>
  Array.from({ length: n }, () => ({
    ours: 10,
    ins: 14,
    average: 13,
    came: 10,
  }));

describe("the exam", () => {
  it("is silent at nine games and may speak at ten", () => {
    expect(proven(examOf(good(9)))).toBe(false);
    expect(proven(examOf(good(10)))).toBe(true);
  });

  it("stays silent where the In count is right", () => {
    const rows = good(30).map((row) => ({ ...row, ours: 11, ins: 10 }));
    expect(proven(examOf(rows))).toBe(false);
  });

  it("stays silent for a model worth nothing", () => {
    // Forty games: the number is the In count, moved by one at random.
    const rows = Array.from({ length: 40 }, (_, i) => {
      const came = 8 + ((i * 7) % 5);
      const ins = came + ((i * 3) % 5) - 2;
      return { ours: ins + ((i % 2) * 2 - 1), ins, average: 10, came };
    });
    expect(proven(examOf(rows))).toBe(false);
  });

  it("silences a team whose last ten were worse, until they are not", () => {
    const worse = good(10).map((row) => ({ ...row, ours: 16 }));
    expect(teamSilent(worse.slice(1))).toBe(false);
    expect(teamSilent(worse)).toBe(true);
    expect(teamSilent([...worse, ...good(10)].slice(-10))).toBe(false);
  });
});

const PEOPLE = Array.from({ length: 12 }, (_, i) => `p${i}`);

function world(sql: SqlStorage) {
  const add = (person: string, team = "t") => {
    sql.exec(
      "INSERT OR IGNORE INTO people (id, name) VALUES (?, ?)",
      person,
      person,
    );
    sql.exec(
      "INSERT OR IGNORE INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, ?, 'x', 1)",
      team,
      person,
    );
  };
  const game = (id: string, at: number, status = "final", confirmed = true) =>
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, kind, status, source,
         created_at, updated_at, roll_call_confirmed_at)
       VALUES (?, 't', ?, ?, 'America/Los_Angeles', ?, '12:00', 'game', ?, 'manual', 1, 1, ?)`,
      id,
      at,
      at + HOUR,
      new Date(at * 1000).toISOString().slice(0, 10),
      status,
      status === "final" && confirmed ? at + 2 * HOUR : null,
    );
  const answer = (id: string, person: string, at: number, status = "in") => {
    sql.exec(
      `INSERT OR REPLACE INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at)
       VALUES (?, ?, ?, 'card', ?, ?, ?)`,
      id,
      person,
      status,
      person,
      at,
      at,
    );
    sql.exec(
      "INSERT INTO availability_log (game_id, person_id, status, timing, source, set_by, at) VALUES (?, ?, ?, 'on_time', 'card', ?, ?)",
      id,
      person,
      status,
      person,
      at,
    );
  };
  const mark = (id: string, person: string, status: string, at: number) =>
    sql.exec(
      "INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at) VALUES (?, ?, ?, 'roll-call', 'x', ?)",
      id,
      person,
      status,
      at,
    );
  sql.exec("INSERT INTO teams (id, name) VALUES ('t', 'Test')");
  for (const person of PEOPLE) add(person);
  /** A played week: the first `k` say In, two of three of them come. */
  const week = (i: number) => {
    const id = `g${i}`;
    const at = starts(i);
    game(id, at);
    const k = [4, 12, 5, 11, 6, 12][i % 6] as number;
    for (const [j, person] of PEOPLE.entries()) {
      if (j < k) answer(id, person, at - 6 * DAY);
      mark(id, person, j < k && j % 3 !== 2 ? "here" : "no_show", at + HOUR);
    }
  };
  return { sql, add, game, answer, mark, week };
}
type World = ReturnType<typeof world> & {
  tick: (at: number) => void;
  core: Core;
};

let sequence = 0;
const inServer = <T>(run: (w: World) => T) =>
  runInDurableObject(
    namespace().getByName(`who-comes-${sequence++}`),
    (_, state) => {
      runMigrations(state.storage, CORE_MIGRATIONS);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      const core = { storage: state.storage } as Core;
      return run({
        ...world(state.storage.sql),
        core,
        tick: (at) => tickWhoComes(core, at * 1000),
      });
    },
  );

const looks = (w: World, where = "1") =>
  w.sql
    .exec<{
      game_id: string;
      look: number;
      will: number;
      ins: number;
      average: number;
      came: number | null;
    }>(
      `SELECT game_id, look, will, ins, average, came FROM who_comes_looks WHERE ${where} ORDER BY game_id, look`,
    )
    .toArray();
const teamRow = (w: World) =>
  JSON.parse(
    w.sql
      .exec<{ counts: string }>(
        "SELECT counts FROM who_comes WHERE team_id = 't'",
      )
      .one().counts,
  ).looks["48"];

/** Noon on the day after week `i`. */
const dayAfter = (i: number) => starts(i) + DAY;

describe("the records", () => {
  it("speaks once the replay has proven the number, for games six days out", () =>
    inServer((w) => {
      for (let i = 0; i < 20; i++) w.week(i);
      w.game("next", starts(20), "scheduled");
      for (const person of PEOPLE.slice(0, 9))
        w.answer("next", person, starts(20) - 6 * DAY);
      const now = starts(20) - 2 * DAY;
      expect(willCome(w.sql, "next", now)).toBeNull();
      w.tick(now);
      const said = willCome(w.sql, "next", now);
      expect(said?.look).toBe(48);
      expect(said?.will).toBeGreaterThanOrEqual(5);
      expect(said?.will).toBeLessThan(9);
      expect(willCome(w.sql, "next", starts(20) - 7 * DAY)).toBeNull();
      expect(looks(w, "game_id = 'g19'").map((row) => row.came)).toEqual([
        8, 8, 8,
      ]);
    }));

  it("keeps an earlier look when later games are played, and writes once", () =>
    inServer((w) => {
      for (let i = 0; i < 6; i++) w.week(i);
      w.tick(dayAfter(5));
      const first = looks(w);
      expect(first).toHaveLength(18);
      w.tick(dayAfter(5) + 60);
      expect(looks(w)).toEqual(first);
      for (let i = 6; i < 9; i++) w.week(i);
      w.tick(dayAfter(8));
      // Looks of the new games were not written in time: the replay is once only.
      expect(looks(w)).toEqual(first);
    }));

  it("writes a look when due, and nothing for one three hours late", () =>
    inServer((w) => {
      w.game("next", starts(0), "scheduled");
      w.tick(starts(0) - 40 * HOUR);
      expect(looks(w)).toEqual([]);
      w.tick(starts(0) - 24 * HOUR);
      w.tick(starts(0) - 23 * HOUR);
      expect(looks(w).map((row) => row.look)).toEqual([24]);
    }));

  it("leaves out who waited for a place or was suspended, and time away taken back", () =>
    inServer((w) => {
      w.game("g0", starts(0));
      for (const [j, person] of PEOPLE.entries()) {
        w.answer("g0", person, starts(0) - 6 * DAY);
        w.mark("g0", person, j < 8 ? "here" : "no_show", starts(0) + HOUR);
      }
      w.sql.exec(
        "UPDATE availability SET wait_seq = 1 WHERE person_id IN ('p8', 'p9')",
      );
      w.sql.exec(
        "INSERT INTO suspension_games (person_id, game_id, state, source, marked_by, marked_at) VALUES ('p10', 'g0', 'served', 'system', 'x', 1)",
      );
      w.sql.exec(
        "UPDATE availability_log SET source = 'away', status = 'out' WHERE person_id = 'p11'",
      );
      w.sql.exec("DELETE FROM availability WHERE person_id = 'p11'");
      w.tick(dayAfter(0));
      expect(teamRow(w).kinds).toEqual({ in: [8, 8], none: [1, 0] });
    }));

  it("leaves out somebody who waited for a place then answered Out", () =>
    inServer((w) => {
      saveGameSettings(w.sql, "t", { max_skaters: 10 });
      w.game("g0", starts(0));
      for (const [j, person] of PEOPLE.entries()) {
        w.answer("g0", person, starts(0) - 6 * DAY + j);
        w.mark("g0", person, j < 10 ? "here" : "no_show", starts(0) + HOUR);
      }
      // p11 still waits; p10 gave up the wait the day before.
      w.sql.exec(
        "UPDATE availability SET wait_seq = 1 WHERE person_id = 'p11'",
      );
      w.answer("g0", "p10", starts(0) - DAY, "out");
      w.tick(dayAfter(0));
      expect(teamRow(w).kinds).toEqual({ in: [10, 10] });
    }));

  it.each([
    ["set", null],
    ["lowered", 12],
  ])(
    "counts everybody who left where the maximum was %s after the answers",
    (_, before) =>
      inServer((w) => {
        saveGameSettings(w.sql, "t", { max_skaters: before });
        w.game("g0", starts(0));
        for (const [j, person] of PEOPLE.entries()) {
          w.answer("g0", person, starts(0) - 6 * DAY + j);
          w.mark("g0", person, j < 10 ? "here" : "no_show", starts(0) + HOUR);
        }
        // Nobody ever waited: p10 and p11 held places until they said Out.
        for (const person of ["p10", "p11"])
          w.answer("g0", person, starts(0) - DAY, "out");
        saveGameSettings(w.sql, "t", { max_skaters: 10 });
        w.tick(dayAfter(0));
        expect(teamRow(w).kinds).toEqual({ in: [12, 10] });
      }),
  );

  it("keeps a linked player in a playoff while uncounted games could reach the minimum", () =>
    inServer((w) => {
      for (let i = 0; i < 20; i++) w.week(i);
      seedRules(w.core.storage);
      chooseBook(w.sql, "t");
      w.sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, name, state, season_type, started_at, started_by, discovered_at) VALUES ('khl', '9941', '77', 'Fall', 'imported', 'fw', 1, 'm', 1)",
      );
      w.sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t', 'khl', '9941', '77', 'L1', 'm', 1)",
      );
      w.game("next", starts(20), "scheduled");
      w.sql.exec(
        "UPDATE games SET kind = 'playoff', provider = 'khl', league_ref = '9941', season_ref = '77' WHERE id = 'next'",
      );
      for (const person of PEOPLE.slice(0, 9))
        w.answer("next", person, starts(20) - 6 * DAY);
      const now = starts(20) - 2 * DAY;
      w.tick(now);
      // One sheet lists all nine; no other game has a sheet or a roll call.
      w.sql.exec("DELETE FROM attendance");
      w.sql.exec(
        "UPDATE games SET provider = 'khl', league_ref = '9941', season_ref = '77', game_ref = id, roll_call_confirmed_at = NULL WHERE kind = 'game'",
      );
      for (const person of PEOPLE.slice(0, 9)) {
        w.sql.exec(
          "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', '9941', ?, 'm', 1)",
          person,
          person,
        );
        w.sql.exec(
          `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, source,
             sheet_hash, fetched_at) VALUES ('khl', '9941', 'g0', ?, 'L1', 'x', 'upload', 'h', 1)`,
          person,
        );
      }
      expect(willCome(w.sql, "next", now)?.will).toBeGreaterThanOrEqual(5);
    }));

  it("keeps a linked player in a playoff while the season has no sheets", () =>
    inServer((w) => {
      for (let i = 0; i < 20; i++) w.week(i);
      seedRules(w.core.storage);
      chooseBook(w.sql, "t");
      w.sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, name, state, season_type, started_at, started_by, discovered_at) VALUES ('khl', '9941', '77', 'Fall', 'imported', 'fw', 1, 'm', 1)",
      );
      w.sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t', 'khl', '9941', '77', 'L1', 'm', 1)",
      );
      w.game("next", starts(20), "scheduled");
      w.sql.exec(
        "UPDATE games SET kind = 'playoff', provider = 'khl', league_ref = '9941', season_ref = '77' WHERE id = 'next'",
      );
      for (const person of PEOPLE.slice(0, 9)) {
        w.answer("next", person, starts(20) - 6 * DAY);
        w.sql.exec(
          "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', '9941', ?, 'm', 1)",
          person,
          person,
        );
      }
      const now = starts(20) - 2 * DAY;
      w.tick(now);
      expect(willCome(w.sql, "next", now)?.will).toBeGreaterThanOrEqual(5);
    }));

  it("keeps an unlinked player in a playoff, and drops a linked one short of games", () =>
    inServer((w) => {
      for (let i = 0; i < 20; i++) w.week(i);
      seedRules(w.core.storage);
      chooseBook(w.sql, "t");
      w.sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, name, state, season_type, started_at, started_by, discovered_at) VALUES ('khl', '9941', '77', 'Fall', 'imported', 'fw', 1, 'm', 1)",
      );
      w.sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t', 'khl', '9941', '77', 'L1', 'm', 1)",
      );
      w.game("next", starts(20), "scheduled");
      w.sql.exec(
        "UPDATE games SET kind = 'playoff', provider = 'khl', league_ref = '9941', season_ref = '77' WHERE id = 'next'",
      );
      for (const person of PEOPLE.slice(0, 9))
        w.answer("next", person, starts(20) - 6 * DAY);
      const now = starts(20) - 2 * DAY;
      w.tick(now);
      expect(willCome(w.sql, "next", now)?.will).toBeGreaterThanOrEqual(5);
      // The season has a sheet, and none of these is on it.
      w.sql.exec(
        "UPDATE games SET provider = 'khl', league_ref = '9941', season_ref = '77', game_ref = 'r1' WHERE id = 'g0'",
      );
      w.sql.exec(
        `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, source,
           sheet_hash, fetched_at) VALUES ('khl', '9941', 'r1', 'other', 'L1', 'x', 'upload', 'h', 1)`,
      );
      for (const person of PEOPLE.slice(0, 9))
        w.sql.exec(
          "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', '9941', ?, 'm', 1)",
          person,
          person,
        );
      expect(willCome(w.sql, "next", now)?.will).toBeLessThan(3);
    }));

  it("wakes once, at the end of a failed tick's wait", () =>
    inServer((w) => {
      w.game("next", starts(0), "scheduled");
      const now = dayAfter(-7);
      w.core.storage.kv.put("who-comes:retry", now + HOUR);
      expect(new Set(whoComesWake(w.core, now * 1000))).not.toContain(
        now * 1000,
      );
      expect(
        Math.min(...whoComesWake(w.core, now * 1000)),
      ).toBeGreaterThanOrEqual((now + HOUR) * 1000);
    }));

  it("uses the sheet total and leaves unlinked, unmarked people out", () =>
    inServer((w) => {
      w.game("g0", starts(0), "final", false);
      for (const person of PEOPLE.slice(0, 4))
        w.answer("g0", person, starts(0) - 6 * DAY);
      w.sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('p0', 'team', 't', 'r0', 'x', 1)",
      );
      for (let n = 0; n < 7; n++)
        w.sql.exec(
          `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, source,
             sheet_hash, fetched_at) VALUES ('team', 't', 'g0', ?, 't', 'x', 'upload', 'h', 1)`,
          `r${n}`,
        );
      w.tick(dayAfter(0));
      expect(looks(w).map((row) => row.came)).toEqual([7, 7, 7]);
      expect(teamRow(w).kinds).toEqual({ in: [1, 0] });
    }));

  it("leaves somebody quiet after five games out, and recounts a removed or merged person", () =>
    inServer((w) => {
      for (let i = 0; i < 8; i++) {
        w.game(`g${i}`, starts(i));
        w.answer(`g${i}`, "p0", starts(i) - 6 * DAY);
      }
      w.tick(dayAfter(7));
      // Eleven silent people, counted until there are five games to go by.
      expect(teamRow(w).kinds).toEqual({ in: [8, 0], none: [55, 0] });
      for (const table of ["availability_log", "availability", "team_players"])
        w.sql.exec(`DELETE FROM ${table} WHERE person_id = 'p1'`);
      w.tick(dayAfter(8));
      expect(teamRow(w).kinds.none).toEqual([50, 0]);
      for (const table of ["availability_log", "availability"])
        w.sql.exec(
          `UPDATE ${table} SET person_id = 'p2' WHERE person_id = 'p0'`,
        );
      w.sql.exec("DELETE FROM team_players WHERE person_id = 'p0'");
      w.tick(dayAfter(9));
      expect(teamRow(w).kinds).toEqual({ in: [8, 0], none: [45, 0] });
    }));

  it("follows a moved, merged, deleted and cancelled game", () =>
    inServer((w) => {
      const now = starts(0) - 48 * HOUR;
      for (const id of ["moved", "from", "gone", "off"])
        w.game(id, starts(0), "scheduled");
      w.tick(now);
      expect(looks(w).map((row) => row.game_id)).toEqual([
        "from",
        "gone",
        "moved",
        "off",
      ]);
      w.sql.exec(
        "UPDATE games SET starts_at = ?, moved_at = ? WHERE id = 'moved'",
        starts(2),
        now + 60,
      );
      w.sql.exec("UPDATE games SET status = 'cancelled' WHERE id = 'off'");
      deleteGame(
        w.sql,
        { access: { manager: true }, rank: () => null, actorId: "x" },
        "gone",
      );
      w.game("kept", starts(0), "scheduled");
      runGameMerged(w.sql, "from", "kept", now + 60);
      w.sql.exec("DELETE FROM games WHERE id = 'from'");
      w.tick(now + 120);
      expect(looks(w).map((row) => row.game_id)).toEqual(["kept"]);
    }));
});
