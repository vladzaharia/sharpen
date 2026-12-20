import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chooseFactors } from "../src/team/coaching/preferences";
import { replayOverlaps } from "../src/team/coaching/study-pairs";
import { teamModule } from "../src/team/module";
import {
  buildSmartLineup,
  type DraftInput,
} from "../src/team/smartmatch/build";
import { buildSkaterLines } from "../src/team/smartmatch/skater-lines";
import {
  levelsFor,
  modelVersion,
  pairsFor,
} from "../src/team/smartmatch/store";
import { workshop } from "./helpers";
import { scrimmageFixture } from "./scrimmage-fixture";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const ids = Array.from("acdefghijb", (n) => `t-${n}`);
const first = "2030-01-05";
const second = "2030-01-10";
const rotationDates = ["2030-01-06", "2030-01-13"] as const;
const key = (sql: SqlStorage) => modelVersion(sql, "t", "draft", "ranking");
const history = (sql: SqlStorage, positional = true) =>
  pairsFor(sql, "t", ids)("draft", positional, "smartmatch");

function setup(test: (sql: SqlStorage) => void) {
  return runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    seedTeam(sql, "t");
    seedGame(sql, "t", "draft", 0, {});
    sql.exec(
      "UPDATE games SET status='scheduled',local_date='2030-01-15' WHERE id='draft'",
    );
    sql.exec(
      "UPDATE rosters SET state='draft',generator='smartmatch-1',published_slots=NULL WHERE game_id='draft'",
    );
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
    );
    for (const [i, id] of ids.entries()) {
      sql.exec("INSERT OR IGNORE INTO people(id,name) VALUES(?,?)", id, id);
      sql.exec(
        "INSERT OR IGNORE INTO team_players(team_id,person_id,added_by,added_at) VALUES('t',?,'test',0)",
        id,
      );
      sql.exec(
        "INSERT INTO availability(game_id,person_id,status,source,set_by,set_at,first_set_at) VALUES('draft',?,'in','web','test',0,?)",
        id,
        i,
      );
    }
    test(sql);
  });
}

function motion(sql: SqlStorage, source: string, seconds: number, at = 17) {
  const data = {
    jerseys: [0, 8].map((number) => ({ number, color: 9, seconds: 120, at })),
    pairs: [{ a: 0, b: 8, color: 9, seconds, at }],
  };
  expect(
    sql.exec(
      "UPDATE hone_studies SET status='ready',motion=? WHERE team_id='t' AND source=?",
      JSON.stringify(data),
      source,
    ).rowsWritten,
  ).toBe(1);
}

function chart(
  sql: SqlStorage,
  session: string | ReturnType<typeof scrimmageFixture>,
  seconds = 20,
  reciprocal = false,
) {
  const report =
    typeof session === "string" ? scrimmageFixture(session) : session;
  const { date } = report;
  if (!reciprocal) for (const skater of report.skaters) skater.partners = [];
  sql.exec(
    "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t',?,?)",
    date,
    JSON.stringify(report),
  );
  motion(sql, `scrimmage-${date}`, seconds);
  sql.exec(
    "INSERT INTO hone_scrimmage_links(team_id,local_date,number,person_id) VALUES('t',?,0,'t-a'),('t',?,8,'t-b')",
    date,
    date,
  );
  sql.exec(
    "INSERT INTO hone_scrimmage_colors(team_id,local_date,number,color) VALUES('t',?,0,9),('t',?,8,9)",
    date,
    date,
  );
}

// Each skater has 119 s and 88 s on the same 430 s clock. The only
// possible overlap is between #0's second shift and #8's first.
function rotations(date: string, eightStart: number) {
  const report = scrimmageFixture(date);
  report.goals = [];
  for (const skater of report.skaters) {
    skater.goalsFor = 0;
    skater.shiftStarts = skater.number === 0 ? [0, 248] : [eightStart, 342];
  }
  return report;
}

function recording(sql: SqlStorage, id: string, daysAgo: number, seconds = 20) {
  seedGame(sql, "t", id, daysAgo, {});
  sql.exec(
    "UPDATE games SET local_date=date(starts_at,'unixepoch'),home=1,result='L' WHERE id=?",
    id,
  );
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
   SELECT id,'t',id,id,'own','game','staff','complete',0,0,starts_at,ends_at,'t',json_array('name','wolves'),'Blue','Wolves','home','{}','{}',1,?
   FROM games WHERE id=?`,
    JSON.stringify({ complete: false, replay: { parts: 4, mapped: true } }),
    id,
  );
  sql.exec(
    "INSERT INTO hone_numbers(job,person_id,number,goalie) VALUES (?,'t-a',0,0),(?,'t-b',8,0)",
    id,
    id,
  );
  sql.exec(
    "UPDATE hone_studies SET home_color=9,away_color=3 WHERE source=?",
    `game-${id}`,
  );
  motion(sql, `game-${id}`, seconds);
}

function reciprocalGame(
  sql: SqlStorage,
  day: number,
  partner: string,
  result: "W" | "L",
  seconds: number,
) {
  const id = `rated-${day}`;
  seedGame(sql, "t", id, day, {});
  sql.exec("UPDATE games SET result=? WHERE id=?", result, id);
  for (const [number, person] of [
    [0, "t-a"],
    [8, partner],
  ] as const)
    sql.exec(
      "INSERT INTO game_film VALUES(?,?,?)",
      id,
      person,
      JSON.stringify({
        number,
        role: "skater",
        seconds: 600,
        partners: [{ number: 8 - number, seconds }],
      }),
    );
}

function draft(sql: SqlStorage, positional: boolean, oneOpenPlace = false) {
  const input: DraftInput = {
    gameId: "draft",
    method: "smartmatch",
    players: ids.map((personId, i) => ({
      personId,
      ranks: ["t-a", "t-b", "t-c", "t-d"].includes(personId)
        ? { D: 1 }
        : { C: 1, W: 2 },
      answeredAt: i,
      debt: 0,
    })),
    template: { lines: 2, pairs: 2, goalies: 0 },
    locked: [{ slot: positional ? "P1L" : "L1S1", personId: "t-a" }],
    levels: levelsFor(sql, "t", ids),
    pairs: pairsFor(sql, "t", ids),
  };
  if (oneOpenPlace && !positional)
    for (const [i, personId] of ["t-d", "t-e", "t-f"].entries())
      input.locked.push({ slot: `L1S${i + 2}`, personId });
  return (positional ? buildSmartLineup(input) : buildSkaterLines(input)).slots;
}

describe("Connected replay observations in a draft", () => {
  for (const positional of [true, false]) {
    it(`withholds the ${positional ? "positional" : "numbered-line"} tiebreaker when both dates report disjoint shifts`, () =>
      setup((sql) => {
        const baseline = draft(sql, positional);
        const original = key(sql);
        // #0 [0,119), [248,336). #8 [124,243), [342,430).
        for (const date of rotationDates) chart(sql, rotations(date, 124), 20);
        expect(draft(sql, positional)).toEqual(baseline);
        expect(key(sql)).toBe(original);
        const report = history(sql, positional);
        expect(report.pairs).toBeNull();
        expect(report.replayExamples).toBeUndefined();
        expect(replayOverlaps(sql, "t", "draft")).toEqual([]);
      }));

    it(`only breaks a ${positional ? "positional" : "numbered-line"} tie after two confirmed dates and withdraws immediately`, () =>
      setup((sql) => {
        sql.exec(
          "INSERT INTO team_lineup_method(team_id,method,match_positions,set_by,set_at) VALUES('t','smartmatch',?,'test',0)",
          Number(positional),
        );
        const baseline = draft(sql, positional);
        const original = key(sql);
        expect(baseline.find((s) => s.personId === "t-b")?.slot[1]).toBe("2");
        chart(sql, first, 100);
        chart(sql, second, 19.999);
        expect(replayOverlaps(sql, "t", "draft")).toHaveLength(2);
        expect(key(sql)).toBe(original);
        expect(draft(sql, positional)).toEqual(baseline);
        motion(sql, `scrimmage-${second}`, 20);
        const changed = key(sql);
        expect(changed).not.toBe(original);
        const one = positional ? 0.00005 : 0.000025;
        const report = history(sql, positional);
        expect(report.pairs).toEqual({ "F:t-a|t-b": one, "D:t-a|t-b": one });
        expect(report.historicalPairs).toEqual({});
        expect(report.replayPairs).toEqual(new Set(["F:t-a|t-b"]));
        expect(report.replayExamples?.get("F:t-a|t-b")).toEqual({
          days: 2,
          seconds: 120,
          source: `scrimmage-${second}`,
          at: 17,
        });
        expect(pairsFor(sql, "t")).toEqual({});
        expect(levelsFor(sql, "t")).toEqual({});
        const placed = draft(sql, positional);
        expect(placed.find((s) => s.personId === "t-a")?.slot).toBe(
          positional ? "P1L" : "L1S1",
        );
        expect(placed.find((s) => s.personId === "t-b")?.slot[1]).toBe("1");
        expect(placed.map((s) => s.personId).sort()).toEqual(
          baseline.map((s) => s.personId).sort(),
        );
        motion(sql, `scrimmage-${second}`, 100, 63);
        chart(sql, "2030-01-12", 42);
        expect(key(sql)).toBe(changed);
        expect(draft(sql, positional)).toEqual(placed);
        sql.exec(
          "DELETE FROM hone_scrimmage_colors WHERE number=0 AND local_date<>?",
          first,
        );
        expect(key(sql)).toBe(original);
        expect(draft(sql, positional)).toEqual(baseline);
        expect(history(sql, positional).replayExamples).toBeUndefined();
      }));
  }

  it("checks the measured pair moment against both shifts, even when they overlap elsewhere", () =>
    setup((sql) => {
      const original = key(sql);
      // Both reports allow exactly [248,270). Only change the pair's
      // midpoint. Each jersey's own longest run has a separate clock.
      const moment = (date: string, at: number) =>
        sql.exec(
          "UPDATE hone_studies SET motion=json_set(motion,'$.pairs[0].at',?) WHERE team_id='t' AND source=?",
          at,
          `scrimmage-${date}`,
        );
      for (const date of rotationDates) {
        chart(sql, rotations(date, 151), 20);
        moment(date, 259);
      }
      const [earlier, later] = rotationDates;
      expect(history(sql).replayExamples?.get("F:t-a|t-b")).toEqual({
        days: 2,
        seconds: 40,
        source: `scrimmage-${later}`,
        at: 259,
      });
      expect(key(sql)).not.toBe(original);
      moment(later, 270); // #8 has just left.
      expect(replayOverlaps(sql, "t", "draft").map((p) => p.day)).toEqual([
        earlier,
      ]);
      expect(history(sql).pairs).toBeNull();
      expect(key(sql)).toBe(original);
      moment(earlier, 200); // #0 hasn't returned yet.
      expect(replayOverlaps(sql, "t", "draft")).toEqual([]);
    }));

  it("keeps confirmed game replays without dated shifts, including length-only reports", () =>
    setup((sql) => {
      recording(sql, "no-report", 4);
      recording(sql, "lengths", 2);
      const { skaters } = scrimmageFixture("2030-01-13");
      for (const { shiftStarts: _, ...skater } of skaters)
        sql.exec(
          "INSERT INTO game_film VALUES('lengths',?,?)",
          skater.number === 0 ? "t-a" : "t-b",
          JSON.stringify({ ...skater, url: "", partners: [] }),
        );
      expect(history(sql).replayExamples?.get("F:t-a|t-b")).toEqual({
        days: 2,
        seconds: 40,
        source: "game-lengths",
        at: 17,
      });
    }));

  it("sums the best observation per Pacific date before flooring and uses only the newest included example", () =>
    setup((sql) => {
      chart(sql, first, 20.75);
      recording(sql, "noon", 5, 30.5);
      motion(sql, "game-noon", 30.5, 0);
      const version = key(sql);
      // The evening recording ends on the next UTC date, but is still the
      // same Pacific fixture date as the longer noon game.
      chart(sql, second, 25);
      chart(sql, "2030-01-12", 19.999);
      const example = () => history(sql).replayExamples?.get("F:t-a|t-b");
      expect(example()).toEqual({
        days: 2,
        seconds: 51,
        source: "game-noon",
        at: 0,
      });
      expect(
        pairsFor(sql, "t", ["t-a"])("draft", true, "smartmatch").replayExamples,
      ).toBeUndefined();
      expect(key(sql)).toBe(version);
      motion(sql, `scrimmage-${second}`, 30.5, 34.25);
      expect(example()).toEqual({
        days: 2,
        seconds: 51,
        source: `scrimmage-${second}`,
        at: 34.25,
      });
      motion(sql, "scrimmage-2030-01-12", 20.8, 41);
      expect(example()).toEqual({
        days: 3,
        seconds: 72,
        source: "scrimmage-2030-01-12",
        at: 41,
      });
      expect(key(sql)).toBe(version);
      sql.exec(
        "UPDATE hone_studies SET status='queued' WHERE source GLOB 'scrimmage-2030-01-1*'",
      );
      expect(example()).toEqual({
        days: 2,
        seconds: 51,
        source: "game-noon",
        at: 0,
      });
      expect(key(sql)).toBe(version);
    }));

  it("accepts a whole game and a chart independently of the result, dropping either on dispute or withdrawal", () =>
    setup((sql) => {
      const original = key(sql);
      chart(sql, first);
      recording(sql, "own", 2);
      expect(replayOverlaps(sql, "t", "draft").map((p) => p.game)).toEqual([
        `scrimmage-${first}`,
        "own",
      ]);
      const qualified = key(sql);
      expect(qualified).not.toBe(original);
      sql.exec("UPDATE games SET result='W' WHERE id='own'");
      expect(key(sql)).toBe(qualified);
      sql.exec("UPDATE hone_numbers SET disputed=1 WHERE number=0");
      expect(key(sql)).toBe(original);
      sql.exec("UPDATE hone_numbers SET disputed=0 WHERE number=0");
      expect(key(sql)).toBe(qualified);
      sql.exec("UPDATE hone_jobs SET active=0");
      expect(key(sql)).toBe(original);
      expect(history(sql).pairs).toBeNull();
    }));
  it("doesn't count two games on one date, the draft date, future film or a source outside 120 days", () =>
    setup((sql) => {
      const baseline = key(sql);
      chart(sql, first);
      recording(sql, "same", 10);
      recording(sql, "today", 0.25);
      recording(sql, "later", -1);
      recording(sql, "old", 121);
      expect(replayOverlaps(sql, "t", "draft").map((row) => row.day)).toEqual([
        first,
        first,
      ]);
      expect(key(sql)).toBe(baseline);
      expect(history(sql).pairs).toBeNull();
      recording(sql, "boundary", 120);
      expect(key(sql)).not.toBe(baseline);
      sql.exec("UPDATE games SET starts_at=starts_at+1 WHERE id='draft'");
      expect(key(sql)).toBe(baseline);
      expect(history(sql).pairs).toBeNull();
    }));

  it("never adds fragments, or reuses a prior date's person, team or shirt choice", () =>
    setup((sql) => {
      const baseline = key(sql);
      chart(sql, first);
      chart(sql, second, 14);
      recording(sql, "another", 5, 14);
      expect(history(sql).pairs).toBeNull();
      motion(sql, `scrimmage-${second}`, 20);
      sql.exec(
        "UPDATE hone_scrimmage_links SET person_id='t-c' WHERE local_date=? AND number=8",
        second,
      );
      sql.exec("INSERT INTO hone_scrimmage_colors VALUES('t',?,8,9)", second);
      expect(key(sql)).toBe(baseline);
      expect(history(sql).pairs).toBeNull();
      sql.exec(
        "UPDATE hone_scrimmage_links SET person_id='t-b' WHERE local_date=? AND number=8",
        second,
      );
      expect(key(sql)).toBe(baseline);
      sql.exec("INSERT INTO hone_scrimmage_colors VALUES('t',?,8,3)", second);
      expect(history(sql).pairs).toBeNull();
      sql.exec("UPDATE hone_scrimmage_colors SET color=9 WHERE number=8");
      expect(history(sql).pairs).not.toBeNull();
      expect(
        pairsFor(sql, "t", ["t-a", "t-c"])("draft", true, "smartmatch").pairs,
      ).toBeNull();
      expect(
        pairsFor(sql, "t", ids)("draft", true, "traditional").pairs,
      ).toBeNull();
      expect(
        pairsFor(sql, "t", ids)("missing", true, "smartmatch").pairs,
      ).toBeNull();
      sql.exec("INSERT INTO teams(id,name) VALUES('u','Other')");
      sql.exec(
        "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('u',1,1)",
      );
      expect(
        pairsFor(sql, "u", ids)("draft", false, "smartmatch").pairs,
      ).toBeNull();
    }));

  it("rechecks grants, the two relevant switches and archived teams or excluded players before applying observations", () =>
    setup((sql) => {
      const original = key(sql);
      chart(sql, first);
      chart(sql, second);
      const lookup = pairsFor(sql, "t", ids);
      const current = () => lookup("draft", true, "smartmatch");
      const enabled = key(sql);
      expect(enabled).not.toBe(original);
      for (const field of ["plus_enabled", "plus_granted", "enabled"]) {
        sql.exec(`UPDATE team_hone SET ${field}=0`);
        expect(key(sql)).toBe(original);
        expect(current().pairs).toBeNull();
        sql.exec(`UPDATE team_hone SET ${field}=1`);
      }
      sql.exec("INSERT INTO server_hone(id,enabled) VALUES(1,0)");
      expect(key(sql)).toBe(original);
      sql.exec("UPDATE server_hone SET enabled=1");
      for (const [i, setting] of [
        "chemistry",
        "video",
        "production",
      ].entries()) {
        chooseFactors(sql, "t", "test", 0, i, [setting]);
        expect(!!current().pairs).toBe(setting === "production");
      }
      chooseFactors(sql, "t", "test", 0, 3, []);
      expect(key(sql)).toBe(enabled);
      sql.exec("UPDATE teams SET archived_at=1");
      expect(current().pairs).toBeNull();
      sql.exec("UPDATE teams SET archived_at=NULL");
      sql.exec("INSERT INTO lineup_excluded VALUES('t-b',0,0)");
      expect(key(sql)).toBe(original);
      expect(current().pairs).toBeNull();
      expect(current()).not.toHaveProperty("replayPairs");
      expect(current().replayExamples).toBeUndefined();
    }));

  it("requires overlapping confirmed seats, excludes suspensions and keeps goalies separate", () =>
    setup((sql) => {
      const original = key(sql);
      chart(sql, first);
      chart(sql, second);
      const enabled = key(sql);
      expect(enabled).not.toBe(original);
      for (const [field, back] of [
        ["status='out'", "status='in'"],
        ["reconfirm=1", "reconfirm=0"],
        ["wait_seq=1", "wait_seq=NULL"],
      ] as const) {
        sql.exec(`UPDATE availability SET ${field} WHERE person_id='t-b'`);
        expect(key(sql)).toBe(original);
        expect(history(sql).pairs).toBeNull();
        sql.exec(`UPDATE availability SET ${back} WHERE person_id='t-b'`);
        expect(key(sql)).toBe(enabled);
      }
      sql.exec("UPDATE availability SET timing='early' WHERE person_id='t-a'");
      sql.exec("UPDATE availability SET timing='late' WHERE person_id='t-b'");
      for (const positional of [true, false])
        expect(history(sql, positional).pairs).toBeNull();
      const disjoint = key(sql);
      sql.exec("UPDATE hone_studies SET status='queued'");
      expect(key(sql)).toBe(disjoint);
      sql.exec("UPDATE hone_studies SET status='ready'");
      sql.exec("UPDATE availability SET timing='on_time'");
      sql.exec(
        "INSERT INTO suspensions(id,person_id,team_id,source,state,on_date,games,entered_by,created_at) VALUES('stop','t-b','t','entered','active','2030-01-13',1,'test',0)",
      );
      expect(key(sql)).toBe(original);
      sql.exec("DELETE FROM suspensions");
      expect(key(sql)).toBe(enabled);
      sql.exec(
        "INSERT INTO player_kinds(person_id,team_id,kind,source,updated_by,updated_at) VALUES('t-a','t','goalie','self','test',0)",
      );
      expect(history(sql).pairs).toBeNull();
      expect(key(sql)).toBe(original);
    }));

  it("keeps the stronger competitive partner in the last open place in either format", () =>
    setup((sql) => {
      chart(sql, first);
      chart(sql, second);
      const partner = (positional: boolean) =>
        draft(sql, positional, true).find(
          (s) => s.slot === (positional ? "P1R" : "L1S5"),
        )?.personId;
      for (const positional of [true, false])
        expect(partner(positional)).toBe("t-b");
      for (const day of [2, 3]) reciprocalGame(sql, day, "t-c", "W", 180);
      expect(history(sql).pairs?.["D:t-a|t-c"]).toBeCloseTo(0.024);
      for (const positional of [true, false])
        expect(partner(positional)).toBe("t-c");
    }));

  it("uses a reciprocal preference once and never substitutes observations for inconclusive or losing game evidence", () =>
    setup((sql) => {
      chart(sql, first, 60, true);
      chart(sql, second, 60, true);
      expect(history(sql).pairs?.["F:t-a|t-b"]).toBe(0.005);
      expect(history(sql)).not.toHaveProperty("replayPairs");
      expect(history(sql).replayExamples).toBeUndefined();
      expect(history(sql).chartExamples?.get("F:t-a|t-b")).toEqual({
        days: 2,
        seconds: 120,
        source: `scrimmage-${second}`,
        at: 17,
      });
      const reciprocal = key(sql);
      sql.exec("DELETE FROM hone_scrimmage_colors");
      expect(history(sql).chartExamples).toBeUndefined();
      expect(key(sql)).toBe(reciprocal);
      sql.exec(
        "INSERT INTO hone_scrimmage_colors SELECT team_id,local_date,number,9 FROM hone_scrimmage_links",
      );
      for (const day of [2, 3]) {
        reciprocalGame(sql, day, "t-b", "L", 450);
        expect(history(sql).pairs).toBeNull();
        expect(history(sql).chartExamples).toBeUndefined();
      }
      sql.exec("UPDATE games SET result='W' WHERE id='rated-2'");
      expect(history(sql).pairs).toBeNull();
      sql.exec("UPDATE games SET result='W' WHERE id='rated-3'");
      expect(history(sql).pairs?.["D:t-a|t-b"]).toBe(0.06);
      expect(history(sql, false).pairs?.["D:t-a|t-b"]).toBe(0.03);
      expect(history(sql)).not.toHaveProperty("replayPairs");
    }));
});
