import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chooseFactors } from "../src/team/coaching/preferences";
import { filmPeople, playerFilm } from "../src/team/film";
import type { Film } from "../src/team/film-types";
import { teamModule } from "../src/team/module";
import {
  buildSmartLineup,
  type DraftInput,
  draftPairs,
} from "../src/team/smartmatch/build";
import { filmOverlaps, withFilm } from "../src/team/smartmatch/film";
import { buildSkaterLines } from "../src/team/smartmatch/skater-lines";
import {
  modelVersion,
  pairsFor,
  recompute,
} from "../src/team/smartmatch/store";
import { workshop } from "./helpers";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const ids = ["t-a", "t-b", "t-c", "t-d"];
function session(sql: SqlStorage, id: string, days: number, seconds = 450) {
  seedGame(sql, "t", id, days, {});
  sql.exec("UPDATE games SET result='W' WHERE id=?", id);
  for (const number of [1, 2]) {
    const report: Film = {
      number,
      role: "skater",
      url: "",
      seconds: 1000,
      shifts: 10,
      longest: 100,
      goalsFor: 0,
      goalsAgainst: 5,
      partners: [{ number: 3 - number, seconds }],
    };
    sql.exec(
      "INSERT INTO game_film VALUES (?,?,?)",
      id,
      ids[number - 1] as string,
      JSON.stringify(report),
    );
  }
}
const run = (test: (sql: SqlStorage) => void) =>
  runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    seedTeam(sql, "t");
    seedGame(sql, "t", "draft", 0, {});
    sql.exec("UPDATE games SET status='scheduled' WHERE id='draft'");
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES ('t',1,1)",
    );
    test(sql);
  });
function input(sql: SqlStorage, gameId = "draft"): DraftInput {
  return {
    gameId,
    method: "smartmatch",
    players: ids.map((personId, i) => ({
      personId,
      ranks: { D: 1 },
      answeredAt: i,
      debt: 0,
    })),
    template: { lines: 1, pairs: 2, goalies: 0 },
    levels: {},
    pairs: pairsFor(sql, "t", ids),
    locked: [{ slot: "P1L", personId: "t-a" }],
  };
}
const scores = (sql: SqlStorage) => draftPairs(input(sql), true) ?? {};

describe("Hone+ skater familiarity", () => {
  it("turns off reciprocal and core pair costs together without erasing the team model", () =>
    run((sql) => {
      session(sql, "first", 4);
      session(sql, "second", 2);
      seedGame(sql, "t", "official", 3, { a: [1, 0], b: [0, 1] });
      recompute(sql, "t", Date.UTC(2030, 0, 15) / 1000);
      const core = pairsFor(sql, "t");
      const lookup = pairsFor(sql, "t", ids);
      const key = () => modelVersion(sql, "t", "draft", "ranking");
      const active = key();
      expect(core["F:t-a|t-b"]).toBeGreaterThan(0);
      expect(scores(sql)["F:t-a|t-b"]).toBeGreaterThan(core["F:t-a|t-b"] ?? 0);
      chooseFactors(sql, "t", "admin", 1, 0, ["chemistry"]);
      const off = key();
      expect(off).not.toBe(active);
      for (const positional of [true, false]) {
        expect(
          withFilm(sql, "t", "draft", core, new Set(ids), positional),
        ).toEqual({});
        const history = lookup("draft", positional, "smartmatch");
        expect(history.historicalPairs).toEqual({});
        expect(history.pairs ?? {}).toEqual({});
        expect(history.projection?.disabled).toContain("chemistry");
      }
      expect(pairsFor(sql, "t")).toEqual(core);
      sql.exec("DELETE FROM game_film WHERE game_id='second'");
      expect(key()).toBe(off);
      chooseFactors(sql, "t", "admin", 2, 1, []);
      expect(scores(sql)).toEqual(core);
    }));

  it("removes numbered-line familiarity from both projection and ranking key without losing production", () =>
    run((sql) => {
      sql.exec(
        "INSERT INTO team_lineup_method(team_id,method,match_positions,set_by,set_at) VALUES('t','smartmatch',0,'test',0)",
      );
      for (const day of [2, 3]) {
        seedGame(sql, "t", `x${day}`, day, { a: [1, 0], b: [0, 1] });
        sql.exec(
          "UPDATE rosters SET published_slots=? WHERE game_id=?",
          JSON.stringify([
            { slot: "L1S1", personId: "t-a" },
            { slot: "L1S2", personId: "t-b" },
          ]),
          `x${day}`,
        );
      }
      const rows = () =>
        pairsFor(sql, "t", ids)("draft", false, "smartmatch").projection
          ?.production;
      expect(rows()?.map((p) => p.numberedLine)).toEqual([1, 1, 1, 1]);
      chooseFactors(sql, "t", "admin", 1, 0, ["chemistry"]);
      expect(rows()).toHaveLength(4);
      expect(rows()?.some((p) => "numberedLine" in p)).toBe(false);
      const key = modelVersion(sql, "t", "draft", "ranking");
      sql.exec(
        "UPDATE rosters SET published_slots=json_set(published_slots,'$[1].slot','L2S2') WHERE game_id='x2'",
      );
      expect(modelVersion(sql, "t", "draft", "ranking")).toBe(key);
    }));

  it("withholds a dated import after rescheduling while keeping a manual review", () =>
    run((sql) => {
      session(sql, "practice", 1);
      const reviews = (person: string) =>
        playerFilm(sql, "t", person, Date.UTC(2031, 0, 1) / 1000);
      sql.exec(
        "UPDATE games SET kind='scrimmage',local_date='2030-01-01' WHERE id='practice'",
      );
      sql.exec(
        "UPDATE game_film SET report=json_set(report,'$.url','https://skyblue-hockey.pages.dev/2030-01-01/1/') WHERE person_id='t-a'",
      );
      expect(reviews("t-a")).toHaveLength(1);
      expect(filmOverlaps(sql, "t")).toHaveLength(1);
      sql.exec("UPDATE games SET local_date='2030-01-02' WHERE id='practice'");
      expect(reviews("t-a")).toEqual([]);
      expect(reviews("t-b")).toHaveLength(1);
      expect(filmOverlaps(sql, "t")).toEqual([]);
      sql.exec("UPDATE games SET local_date='2030-01-01' WHERE id='practice'");
      expect(filmOverlaps(sql, "t")).toHaveLength(1);
    }));

  it("withholds imported reviews and partner minutes on an attendance conflict", () =>
    run((sql) => {
      session(sql, "practice", 1);
      const reviews = () =>
        playerFilm(sql, "t", "t-a", Date.UTC(2031, 0, 1) / 1000);
      expect(reviews()).toHaveLength(1);
      expect(filmOverlaps(sql, "t")).toHaveLength(1);
      sql.exec(
        "INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at) VALUES ('practice','t-a','no_show','confirm','test',0)",
      );
      expect(filmPeople(sql, { id: "practice", team_id: "t" }).has("t-a")).toBe(
        false,
      );
      expect(reviews()).toEqual([]);
      expect(filmOverlaps(sql, "t")).toEqual([]);
      sql.exec("UPDATE attendance SET status='late' WHERE game_id='practice'");
      expect(reviews()).toHaveLength(1);
      expect(filmOverlaps(sql, "t")).toHaveLength(1);
    }));
  it("uses repeated skater rotations as a small preference until official outcomes exist", () =>
    run((sql) => {
      session(sql, "first", 4);
      session(sql, "second", 2);
      sql.exec(
        "UPDATE games SET kind='scrimmage',status='scheduled',result=NULL WHERE id IN ('first','second')",
      );
      expect(scores(sql)["F:t-a|t-b"]).toBe(0.005);
      session(sql, "actual", 1);
      expect(scores(sql)).toEqual({});
    }));
  it("requires repeated wins before the draft, caps shared time and honors locks", () =>
    run((sql) => {
      session(sql, "first", 3, 900);
      expect(scores(sql)).toEqual({});
      session(sql, "second", 1, 900);
      expect(draftPairs(input(sql, "second"), true)).toBeNull();
      expect(
        draftPairs({ ...input(sql), method: "traditional" }, true),
      ).toBeNull();
      expect(scores(sql)).toEqual({ "F:t-a|t-b": 0.06, "D:t-a|t-b": 0.06 });
      expect(draftPairs(input(sql), false)).toEqual({
        "F:t-a|t-b": 0.03,
        "D:t-a|t-b": 0.03,
      });
      const draft = input(sql);
      draft.template.lines = 2;
      for (const personId of ["e", "f", "g", "h", "i", "j"])
        draft.players.push({
          personId,
          ranks: { C: 1, W: 2 },
          answeredAt: 5,
          debt: 0,
        });
      const { slots } = buildSmartLineup(draft);
      expect(slots.find((s) => s.slot === "P1L")).toMatchObject({
        personId: "t-a",
        locked: true,
      });
      expect(slots.find((s) => s.slot === "P1R")?.personId).toBe("t-b");
      draft.locked.push({ slot: "P2L", personId: "t-b" });
      expect(
        buildSmartLineup(draft).slots.find((s) => s.slot === "P2L")?.personId,
      ).toBe("t-b");
      const free = {
        ...draft,
        locked: [],
        players: [
          ...draft.players.slice(0, 1),
          ...draft.players.slice(2),
          ...draft.players.slice(1, 2),
        ],
      };
      const together = buildSkaterLines(free).slots.filter(
        (s) => s.personId === "t-a" || s.personId === "t-b",
      );
      expect(together).toHaveLength(2);
      expect(together[0]?.slot.slice(0, 2)).toBe(together[1]?.slot.slice(0, 2));
    }));
  it("ignores one-sided sightings, ambiguous numbers, goalies, short overlaps and non-games", () =>
    run((sql) => {
      session(sql, "first", 4, 180);
      session(sql, "second", 3, 179);
      expect(scores(sql)).toEqual({});
      const change = (path: string, value: string | number) =>
        sql.exec(
          "UPDATE game_film SET report=json_set(report,?,?) WHERE game_id='second' AND person_id='t-a'",
          path,
          value,
        );
      change("$.partners[0].seconds", 500);
      expect(scores(sql)).toEqual({});
      sql.exec(
        "UPDATE game_film SET report=json_set(report,'$.partners[0].seconds',180) WHERE game_id='second' AND person_id='t-b'",
      );
      expect(scores(sql)["F:t-a|t-b"]).toBeCloseTo(0.024);
      change("$.role", "goalie");
      expect(scores(sql)).toEqual({});
      change("$.role", "skater");
      change("$.partners[0].number", 3);
      expect(scores(sql)).toEqual({});
      change("$.partners[0].number", 2);
      for (const kind of ["scrimmage", "practice"]) {
        sql.exec("UPDATE games SET kind=? WHERE id='second'", kind);
        expect(scores(sql)).toEqual({});
      }
      sql.exec("UPDATE games SET kind='game' WHERE id='second'");
      sql.exec(
        "INSERT INTO game_film SELECT game_id,'t-c',report FROM game_film WHERE person_id='t-b'",
      );
      expect(scores(sql)).toEqual({});
    }));
  it("uses team outcomes independently of individual totals and respects access and exclusions", () =>
    run((sql) => {
      session(sql, "first", 4);
      session(sql, "second", 3);
      const version = modelVersion(sql, "t");
      expect(version).not.toBe(0);
      sql.exec("UPDATE game_film SET report=json_set(report,'$.goalsFor',10)");
      expect(modelVersion(sql, "t")).toBe(version);
      sql.exec("UPDATE games SET result='L' WHERE id='second'");
      expect(scores(sql)).toEqual({});
      sql.exec("UPDATE games SET result='W' WHERE id='second'");
      for (const column of ["plus_enabled", "enabled"]) {
        sql.exec(`UPDATE team_hone SET ${column}=0`);
        expect(modelVersion(sql, "t")).toBe(0);
        expect(scores(sql)).toEqual({});
        sql.exec(`UPDATE team_hone SET ${column}=1`);
      }
      sql.exec("INSERT INTO server_hone(id,enabled) VALUES(1,0)");
      expect(scores(sql)).toEqual({});
      sql.exec("UPDATE server_hone SET enabled=1");
      expect(scores(sql)["D:t-a|t-b"]).toBe(0.06);
      sql.exec(
        "INSERT INTO lineup_excluded(person_id,at,inherited) VALUES('t-a',0,0)",
      );
      expect(scores(sql)).toEqual({});
    }));
});
