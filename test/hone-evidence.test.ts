import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { emptyUsage } from "../src/team/coaching/budget-pricing";
import {
  clipLocation,
  evidence,
  saveEvidence,
} from "../src/team/coaching/evidence";
import { matchupAdvisory, matchupSignals } from "../src/team/coaching/signals";
import type { Metric, Side } from "../src/team/coaching/topics";
import type { Read, ReviewedClip } from "../src/team/coaching/video-api";
import { teamModule } from "../src/team/module";
import { workshop } from "./helpers";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
const now = Date.UTC(2030, 0, 15, 20) / 1000;
const rival = JSON.stringify(["name", "wolves"]);
const report = (sql: SqlStorage, staff = false, person = "t-a") =>
  evidence(sql, "t", now, person, staff, rival);
function run(check: (sql: SqlStorage) => void) {
  return runInDurableObject(workshop(), (_, state) => {
    const { sql } = state.storage;
    seedTeam(sql, "t");
    seedTeam(sql, "u");
    seedGame(sql, "t", "upcoming", 0, {});
    sql.exec("UPDATE games SET status='scheduled'");
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES ('t',1,1)",
    );
    check(sql);
  });
}
function read(
  metric: Metric,
  patch: Partial<Read> = {},
  side: Side = "home",
): Read {
  return {
    metric,
    side,
    at: 4,
    observed: true,
    confidence: 0.97,
    sideConfidence: 0.95,
    number: 85,
    numberConfidence: 0.99,
    unit: [85, 71],
    ...patch,
  };
}
function clip(i: number, reads: Read[]): ReviewedClip {
  return {
    id: `clip-${i}`,
    at: 4 + i,
    start: i,
    end: 9 + i,
    score: 86,
    angle: "rink",
    reads: reads.map((r) => ({ ...r, at: i + r.at })),
  };
}
function session(
  sql: SqlStorage,
  id: string,
  clips: ReviewedClip[],
  own = true,
  ago = 2,
  skatersOnly = false,
) {
  if (own) seedGame(sql, "t", id, ago, {});
  if (own && skatersOnly)
    sql.exec("UPDATE games SET kind='scrimmage' WHERE id=?", id);
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
    VALUES(?,'t',?,?,?,?,'a','complete',?,?,?, ?,?,?,'Wolves',?,'{}','{}',1)`,
    id,
    own ? id : null,
    id,
    own ? "own" : "medium",
    skatersOnly ? "scrimmage" : "game",
    now,
    now,
    now - ago * 86400,
    own ? "t" : "bears",
    rival,
    own ? "Our team" : "Bears",
    own ? "home" : null,
  );
  if (own)
    sql.exec(
      "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES(?1,85,'t-a',0),(?1,71,'t-b',0),(?1,99,'t-c',1)",
      id,
    );
  return deliver(sql, id, clips, own, skatersOnly);
}
function deliver(
  sql: SqlStorage,
  id: string,
  clips: ReviewedClip[],
  own = true,
  skatersOnly = false,
) {
  return saveEvidence(
    sql,
    {
      job: id,
      maxClips: 20,
      side: own ? "home" : null,
      seconds: 3600,
      skatersOnly,
    },
    {
      coverage: {
        complete: false,
        mode: "full",
        seconds: 3600,
        sampledFrames: 18000,
        intervals: [{ start: 0, end: 3600 }],
      },
      reviewed: clips.length,
      clips,
      usage: emptyUsage(),
    },
    now,
  );
}

describe("Hone+ reviewed observations", () => {
  it("keeps distinct denominator, uncertain plays and clip history, with scope checks", () =>
    run((sql) => {
      session(sql, "first", [
        clip(0, [read("touch"), read("scout0", {}, "away")]),
        clip(1, [read("touch")]),
        clip(10, [read("touch", { observed: false })]),
        clip(20, [read("touch", { confidence: 0.65 })]),
        clip(30, [read("touch", { sideConfidence: 0.5 })]),
        { ...clip(40, [read("touch")]), score: 45 },
      ]);
      const view = report(sql);
      expect(view.personal[0]).toMatchObject({
        key: "touch",
        hits: 1,
        seen: 2,
        unclear: 1,
      });
      expect(view.personal[0]?.games[0]?.clips).toHaveLength(2);
      expect(view.scouts[0]?.name).toBe("Wolves");
      expect(view.players).toEqual([]);
      expect(view.matchups).toEqual([]);
      expect(report(sql, false, "t-b").personal).toEqual([]);
      const id = view.personal[0]?.games[0]?.clips[0]?.id ?? "";
      expect(clipLocation(sql, "t", now, "t-a", false, rival, id)?.job).toBe(
        "first",
      );
      expect(clipLocation(sql, "u", now, "t-a", true, rival, id)).toBeNull();
      expect(
        clipLocation(sql, "t", now + 31 * 86400, "t-a", false, rival, id),
      ).toBeNull();
      expect(report(sql, true).matchups[0]?.units[0]?.players).toEqual([
        "t-a",
        "t-b",
      ]);
      expect(clipLocation(sql, "t", now, "t-b", false, rival, id)).toBeNull();
      sql.exec("UPDATE hone_numbers SET disputed=1 WHERE person_id='t-a'");
      expect(report(sql).personal).toEqual([]);
      expect(clipLocation(sql, "t", now, "t-b", false, rival, id)).toBeNull();
      sql.exec("UPDATE team_hone SET plus_enabled=0");
      expect(report(sql, true).scouts).toEqual([]);
      expect(clipLocation(sql, "t", now, "t-a", true, rival, id)).toBeNull();
    }));
  it("never turns a disputed player or unit into a team clip while the processor is running", () =>
    run((sql) => {
      session(sql, "processing", []);
      sql.exec(
        "UPDATE hone_numbers SET disputed=1 WHERE job='processing' AND number=85",
      );
      deliver(sql, "processing", [
        clip(0, [
          read("touch", { unit: undefined }),
          read("scout0", {}, "away"),
        ]),
        clip(10, [
          read("touch", { number: 71, unit: [71, 85] }),
          read("scout0", {}, "away"),
        ]),
        clip(20, [read("touch", { number: 71, unit: undefined })]),
      ]);
      expect(sql.exec("SELECT source FROM hone_clips").toArray()).toEqual([
        { source: "clip-20" },
      ]);
      expect(report(sql, false, "t-b").scouts).toEqual([]);
      expect(report(sql, false, "t-b").personal[0]?.seen).toBe(1);
      expect(report(sql).personal).toEqual([]);
    }));
  it("withholds a changed attendance assignment from every read of the clip and restores it only on correction", () =>
    run((sql) => {
      session(sql, "game", [
        {
          ...clip(0, [read("touch"), read("scout0", {}, "away")]),
          samples: [
            {
              start: 1,
              end: 2,
              control: "home",
              number: 85,
              visible: [85, 71],
            },
          ],
        },
      ]);
      const active = report(sql);
      const id = active.personal[0]?.games[0]?.clips[0]?.id ?? "";
      expect(active.times?.[0]?.players[0]?.control).toBe(1000);
      for (const person of ["t-a", "t-b"]) {
        sql.exec(
          "INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at) VALUES ('game',?,'no_show','confirm','test',0)",
          person,
        );
        for (const staff of [false, true]) {
          const denied = report(sql, staff);
          expect(denied.personal).toEqual([]);
          expect(denied.times).toBeUndefined();
          expect(denied.scouts).toEqual([]);
          expect(
            clipLocation(sql, "t", now, "t-a", staff, rival, id),
          ).toBeNull();
        }
        sql.exec(
          "UPDATE attendance SET status='here' WHERE person_id=?",
          person,
        );
        expect(clipLocation(sql, "t", now, "t-a", false, rival, id)?.job).toBe(
          "game",
        );
      }
    }));
  it("renews both sides in one scouting run and restricts players to current opponents", () =>
    run((sql) => {
      session(
        sql,
        "other",
        [clip(0, [read("scout2"), read("scout4", {}, "away"), read("touch")])],
        false,
      );
      expect(
        report(sql, true)
          .scouts.map((s) => s.name)
          .sort(),
      ).toEqual(["Bears", "Wolves"]);
      expect(report(sql).scouts.map((s) => s.name)).toEqual(["Wolves"]);
      expect(report(sql).team).toEqual([]);
      expect(report(sql, true).players).toEqual([]);
      expect(sql.exec("SELECT jersey,unit FROM hone_reads").toArray()).toEqual([
        { jersey: null, unit: null },
        { jersey: null, unit: null },
      ]);
    }));
  it("excludes goalie data from skater scrimmages and refuses ambiguous personal links", () =>
    run((sql) => {
      session(
        sql,
        "solo",
        [
          clip(0, [
            read("goalieSet", { number: 99 }),
            read("touch", { numberConfidence: 0.5 }),
          ]),
        ],
        true,
        1,
        true,
      );
      expect(report(sql).personal).toHaveLength(0);
      expect(report(sql, true).players).toHaveLength(0);
      session(sql, "goalie", [
        {
          ...clip(10, [read("goalieSet", { number: 99 }), read("touch")]),
          angle: "goalie",
        },
      ]);
      expect(report(sql, false, "t-c").personal[0]?.key).toBe("goalieSet");
      expect(report(sql).team).toEqual([]);
      expect(report(sql, true).team.map((f) => f.key)).toEqual(["touch"]);
    }));
  it("shows repeated same-opponent pressure to staff without ranking from selected clips", () =>
    run((sql) => {
      const clips = [0, 10, 20, 30].map((i) =>
        clip(i, [read("press2"), read("touch")]),
      );
      for (const ago of [1, 5]) session(sql, `g${ago}`, clips, true, ago);
      expect(matchupSignals(sql, "t", "upcoming")).toMatchObject({
        retrieval: [],
        pressure: null,
      });
      session(sql, "g3", clips, true, 12);
      expect(matchupSignals(sql, "t", "upcoming")).toMatchObject({
        retrieval: [],
        pressure: null,
      });
      expect(matchupAdvisory(sql, "t", "upcoming")).toMatchObject({
        pressure: "two",
        attempts: 12,
        games: 3,
        reviewedOnly: true,
      });
      sql.exec("UPDATE games SET opponent='Lynx' WHERE id='upcoming'");
      expect(matchupSignals(sql, "t", "upcoming").pressure).toBeNull();
      expect(matchupAdvisory(sql, "t", "upcoming")).toBeNull();
      sql.exec("UPDATE team_hone SET plus_enabled=0");
      expect(matchupSignals(sql, "t", "upcoming").retrieval).toEqual([]);
    }));
  it("keeps game rates separate from practice and removes a disputed control clock", () =>
    run((sql) => {
      const c = {
        ...clip(5, [read("touch")]),
        samples: [
          {
            start: 6,
            end: 7,
            control: "home" as const,
            number: 85,
            visible: [85, 71],
          },
        ],
      };
      session(sql, "game", [c], true, 2);
      session(
        sql,
        "skate",
        [clip(2, [read("touch", { observed: false })])],
        true,
        1,
        true,
      );
      const own = report(sql);
      expect(own.personal[0]).toMatchObject({ key: "touch", seen: 1, hits: 1 });
      expect(own.personal[0]?.games).toHaveLength(2);
      expect(own.times?.[0]?.players).toMatchObject([
        { id: "t-a", control: 1000 },
      ]);
      expect(
        report(sql, false, "t-b").times?.[0]?.players.map((p) => p.id),
      ).not.toContain("t-a");
      expect(report(sql, true).times?.[0]?.players).toHaveLength(2);
      sql.exec("UPDATE hone_numbers SET disputed=1 WHERE person_id='t-a'");
      expect(report(sql).times).toBeUndefined();
    }));
  it("refuses out-of-bounds evidence and unregistered metrics", () =>
    run((sql) => {
      expect(() =>
        session(sql, "bad", [clip(0, [read("touch", { at: 40 })])]),
      ).toThrow();
      expect(() =>
        session(sql, "invalid", [clip(0, [read("any" as Metric)])]),
      ).toThrow();
      expect(() =>
        session(sql, "file", [{ ...clip(0, [read("touch")]), id: "../../a" }]),
      ).toThrow();
    }));
});
