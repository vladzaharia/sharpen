import { runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { emptyUsage } from "../src/team/coaching/budget-pricing";
import {
  clipLocation,
  type Evidence,
  evidence,
  saveEvidence,
} from "../src/team/coaching/evidence";
import type { Metric } from "../src/team/coaching/topics";
import { teamModule } from "../src/team/module";
import { slotPosition } from "../src/team/roster";
import type { SmartInput } from "../src/team/smartmatch/engine";
import { draftInsights } from "../src/team/smartmatch/insights";
import type { DraftProjection } from "../src/team/smartmatch/projection";
import {
  compareDraft,
  improveDraft,
  type Seat,
} from "../src/team/smartmatch/ranking";
import { modelVersion } from "../src/team/smartmatch/store";
import { reviewUnits } from "../src/team/smartmatch/unit-review";
import { workshop } from "./helpers";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());

const now = Date.UTC(2030, 0, 14, 20) / 1000;
const bench = (slots = ["P1L", "P1R", "P2L", "P2R"]): Seat[] =>
  slots.map((slot, i) => ({
    slot,
    personId: `t-${"abcd"[i]}`,
    position: slotPosition(slot),
  }));
const base: DraftProjection = {
  gameId: "next",
  positional: true,
  signals: null,
  production: [],
  availability: [],
};
const review = (
  sql: SqlStorage,
  slots = bench(),
  projection: Partial<DraftProjection> = {},
  levels: SmartInput["levels"] = {},
  pairs: SmartInput["pairs"] = {},
) =>
  reviewUnits(
    sql,
    "t",
    "next",
    now,
    slots,
    { ...base, ...projection },
    levels,
    pairs,
  );

function run(check: (sql: SqlStorage) => void) {
  return runInDurableObject(workshop(), (_, state) =>
    state.storage.transactionSync(() => {
      const { sql } = state.storage;
      seedTeam(sql, "t");
      seedGame(sql, "t", "next", 0, {});
      sql.exec("UPDATE games SET status='scheduled'");
      sql.exec(
        "UPDATE rosters SET state='draft',generator='smartmatch-1',published_slots=NULL",
      );
      sql.exec(
        "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
      );
      sql.exec(`INSERT INTO availability(game_id,person_id,status,source,set_by,set_at,first_set_at)
      SELECT 'next',id,'in','web','tester',0,0 FROM people`);
      check(sql);
    }),
  );
}

function film(
  sql: SqlStorage,
  day: number,
  unit = [0, 1],
  results: (boolean | null)[] = [true, true],
  metric: Metric = "support",
) {
  const id = `g${day}`;
  seedGame(sql, "t", id, day, {});
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
       home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
     SELECT id,'t',id,id,'own','game','tester','complete',0,0,starts_at,ends_at,'t',?,'Team','Wolves','home','{}','{}',1
       FROM games WHERE id=?`,
    JSON.stringify(["name", "wolves"]),
    id,
  );
  // Number zero is valid. A different set of printed jerseys in each game
  // belongs to the same people only through that game's confirmed links.
  const number = (index: number) => (day % 2 ? 30 + index : index);
  for (const [i, seat] of bench().entries())
    sql.exec(
      "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES(?,?,?,0)",
      id,
      number(i),
      seat.personId,
    );
  saveEvidence(
    sql,
    {
      job: id,
      maxClips: results.length,
      seconds: 3600,
      side: "home",
      skatersOnly: false,
    },
    {
      reviewed: results.length,
      usage: emptyUsage(),
      coverage: {
        mode: "clips",
        complete: false,
        intervals: [],
        sampledFrames: 10,
        seconds: 3600,
      },
      clips: results.map((observed, i) => ({
        id: `cut-${i}`,
        angle: "rink",
        start: 10 * i,
        end: 10 * i + 9,
        at: 10 * i + 4,
        score: 90 - i,
        reads: [
          {
            side: "home",
            metric,
            observed,
            confidence: 0.99,
            sideConfidence: 0.98,
            at: 10 * i + 0.25,
            unit: unit.map(number),
          },
        ],
      })),
    },
    now,
  );
}
function pair(sql: SqlStorage, unit = [0, 1]) {
  film(sql, 2, unit);
  film(sql, 3, [...unit].reverse());
}
function draft(sql: SqlStorage) {
  for (const s of bench())
    sql.exec(
      `INSERT INTO roster_slots(game_id,slot,person_id,position,line,rank_used,locked)
       VALUES('next',?,?,?,?,1,0)`,
      s.slot,
      s.personId,
      s.position,
      Number(s.slot[1]),
    );
  return (report?: Evidence) => draftInsights(sql, "t", "next", now, report);
}
function replies(sql: SqlStorage, rows: DraftProjection["availability"]) {
  for (const { id, timing, lateMinutes } of rows)
    sql.exec(
      "UPDATE availability SET timing=?,running_late_minutes=? WHERE game_id='next' AND person_id=?",
      timing,
      lateMinutes ?? null,
      id,
    );
}

describe("draft unit opportunities", () => {
  it("routes current and proposed examples through staff findings without changing the ranked draft", () =>
    run((sql) => {
      const read = draft(sql);
      const version = () => modelVersion(sql, "t", "next", "ranking");
      const original = read();
      const ranked = version();
      pair(sql, [1, 2]);
      film(sql, 4);
      film(sql, 5);
      const result = read();
      expect(result).toMatchObject({
        revision: original?.revision,
        units: [{ slots: ["P1L", "P1R"], example: { game: "g4", at: 0.25 } }],
        comparison: {
          review: { slots: ["P1L", "P1R"], example: { game: "g2", at: 0.25 } },
        },
        alternative: { from: "P1L", to: "P2L" },
      });
      expect(JSON.stringify(result)).not.toMatch(
        /t-[a-d]|personId|jersey|confidence|"gain"|"before"|"after"/,
      );
      sql.exec("UPDATE hone_clips SET expires=?", now);
      const expired = read();
      expect(expired?.comparison?.review).not.toHaveProperty("example");
      expect(expired?.evidenceVersion).not.toBe(result?.evidenceVersion);
      sql.exec("UPDATE hone_numbers SET disputed=1 WHERE person_id='t-b'");
      const withdrawn = read();
      expect(withdrawn).not.toHaveProperty("units");
      expect(withdrawn?.alternative).toBeNull();
      expect(withdrawn?.revision).toBe(original?.revision);
      expect(version()).toBe(ranked);
    }));
  it("shows just the verified slots and one accessible example of each outcome", () =>
    run((sql) => {
      film(sql, 2, [0, 1], [true, false, null]);
      film(sql, 3, [1, 0]);
      const before = sql.exec("SELECT total_changes() n").one();
      const result = review(sql);
      expect(result).toEqual({
        current: [
          {
            slots: ["P1L", "P1R"],
            key: "support",
            games: 2,
            seen: 4,
            hits: 3,
            unclear: 1,
            example: { game: "g2", clip: expect.any(String), at: 0.25 },
            contrast: { game: "g2", clip: expect.any(String), at: 10.25 },
          },
        ],
      });
      expect(sql.exec("SELECT total_changes() n").one()).toEqual(before);
      expect(JSON.stringify(result)).not.toMatch(
        /t-[a-d]|person|jersey|confidence|score|name|rating|source|unit/i,
      );
      const r = result.current[0];
      for (const marker of [r?.example, r?.contrast]) {
        expect(
          marker &&
            clipLocation(sql, "t", now, undefined, true, undefined, marker.clip)
              ?.job,
        ).toBe("g2");
      }
      sql.exec("UPDATE hone_clips SET expires=?", now);
      expect(review(sql)).toEqual({
        current: [
          {
            slots: ["P1L", "P1R"],
            key: "support",
            games: 2,
            seen: 4,
            hits: 3,
            unclear: 1,
          },
        ],
      });
    }));
  it("allows a manual tie only when it actually creates the supported group", () =>
    run((sql) => {
      pair(sql, [1, 2]);
      const seats = bench();
      const original = structuredClone(seats);
      expect(review(sql, seats)).toMatchObject({
        current: [],
        alternative: {
          change: { from: "P1L", to: "P2L", gain: 0, sensitive: false },
          review: { slots: ["P1L", "P1R"], key: "support", hits: 4, games: 2 },
        },
      });
      expect(review(sql, [...seats].reverse())).toEqual(review(sql, seats));
      expect(compareDraft(seats, base, {}, {})).toEqual(
        expect.objectContaining({ alternative: null, evaluated: 0 }),
      );
      improveDraft(seats, base, {}, {});
      expect(seats).toEqual(original);
      const placed = bench();
      Object.assign(placed[0] ?? {}, { personId: "t-c" });
      Object.assign(placed[2] ?? {}, { personId: "t-a" });
      expect(review(sql, placed)).toMatchObject({
        current: [{ slots: ["P1L", "P1R"] }],
      });
      expect(review(sql, placed)).not.toHaveProperty("alternative");
    }));
  it("shows both newly formed pairs before a manual exchange, including the other pair's misses", () =>
    run((sql) => {
      const read = draft(sql);
      pair(sql, [1, 2]);
      const original = read();
      const ranked = modelVersion(sql, "t", "next", "ranking");
      expect(original?.alternative).toEqual({ from: "P1L", to: "P2L" });
      expect(original?.comparison).not.toHaveProperty("related");
      film(sql, 4, [0, 3], [false, false]);
      expect(review(sql).alternative).not.toHaveProperty("related");
      film(sql, 5, [3, 0], [false, false]);
      // A+C remain apart after the swap even though their evidence also qualifies.
      film(sql, 6, [0, 2], [false, false]);
      film(sql, 7, [2, 0], [false, false]);
      // Exchanging A and C puts B+C on the first pair and A+D on the second.
      const placed = bench(["P2L", "P1R", "P1L", "P2R"]);
      const { current } = review(sql, placed);
      expect(current).toMatchObject([
        {
          slots: ["P1L", "P1R"],
          key: "support",
          hits: 4,
          seen: 4,
          games: 2,
          unclear: 0,
          example: { game: "g2", at: 0.25 },
        },
        {
          slots: ["P2L", "P2R"],
          key: "support",
          hits: 0,
          seen: 4,
          games: 2,
          unclear: 0,
          contrast: { game: "g4", at: 0.25 },
        },
      ]);
      const proposed = review(sql);
      expect(proposed.current).toEqual([]);
      expect(proposed.alternative?.change).toMatchObject({
        from: "P1L",
        to: "P2L",
        gain: 0,
      });
      expect(proposed.alternative?.review).toEqual(current[0]);
      expect(proposed.alternative?.related).toEqual([current[1]]);
      const next = read();
      expect(next?.comparison?.review).toEqual(current[0]);
      expect(next?.comparison?.related).toEqual([current[1]]);
      expect(next?.alternative).toEqual(original?.alternative);
      expect(next?.revision).toBe(original?.revision);
      expect(next?.evidenceVersion).not.toBe(original?.evidenceVersion);
      expect(modelVersion(sql, "t", "next", "ranking")).toBe(ranked);
      expect(JSON.stringify(next?.comparison)).not.toMatch(
        /t-[a-d]|personId|jersey|confidence|"gain"|"before"|"after"/,
      );
    }));
  it("checks each proposed pair's film against the issued staff report independently", () =>
    run((sql) => {
      const read = draft(sql);
      // The most recent observations are misses. They cannot lead the proposal.
      film(sql, 2, [0, 3], [false, false]);
      film(sql, 3, [3, 0], [false, false]);
      film(sql, 4, [1, 2]);
      film(sql, 5, [2, 1]);
      const report = evidence(sql, "t", now, undefined, true);
      const both = read(report);
      expect(both?.comparison?.review?.example?.game).toBe("g4");
      expect(both?.comparison?.related?.[0]?.contrast?.game).toBe("g2");
      const without = (game: string) =>
        read({
          ...report,
          group: report.team.map((f) => ({
            ...f,
            games: f.games.map((g) =>
              g.id === game ? { ...g, clips: [] } : g,
            ),
          })),
        });
      const primary = without("g2");
      expect(primary?.comparison?.review).toEqual(both?.comparison?.review);
      expect(primary?.comparison?.related?.[0]?.hits).toBe(0);
      expect(primary?.comparison?.related?.[0]).not.toHaveProperty("contrast");
      expect(primary?.evidenceVersion).not.toBe(both?.evidenceVersion);
      const other = without("g4");
      expect(other?.comparison?.review?.hits).toBe(4);
      expect(other?.comparison?.review).not.toHaveProperty("example");
      expect(other?.comparison?.related).toEqual(both?.comparison?.related);
      expect(other?.evidenceVersion).not.toBe(both?.evidenceVersion);
      sql.exec(
        "UPDATE hone_numbers SET disputed=1 WHERE job='g2' AND number=0",
      );
      const revised = read();
      expect(revised?.comparison?.review).toEqual(both?.comparison?.review);
      expect(revised?.comparison).not.toHaveProperty("related");
      expect(revised?.evidenceVersion).not.toBe(both?.evidenceVersion);
    }));
  it("attaches misses to an independently scored exchange without using them to propose it", () =>
    run((sql) => {
      film(sql, 2, [0, 3], [false, false]);
      film(sql, 3, [3, 0], [false, false]);
      const seats = bench();
      const pairs = { "D:t-b|t-c": 0.8 };
      const { alternative } = compareDraft(seats, base, {}, pairs);
      expect(alternative).toMatchObject({ from: "P1L", to: "P2L" });
      expect(review(sql, seats, {}, {}, pairs)).toEqual({ current: [] });
      const result = reviewUnits(
        sql,
        "t",
        "next",
        now,
        seats,
        base,
        {},
        pairs,
        alternative,
      );
      expect(result).not.toHaveProperty("alternative");
      expect(result.standard).toMatchObject([
        {
          slots: ["P2L", "P2R"],
          hits: 0,
          seen: 4,
          key: "support",
          contrast: { game: "g2" },
        },
      ]);
    }));
});

describe("independent cooperation", () => {
  it("keeps exact groups separate from overlapping groups and exposes only their own places", () =>
    run((sql) => {
      const line = bench(["L1C", "L1W1", "L1W2", "L2C"]);
      film(sql, 2, [0, 1, 2]);
      film(sql, 3, [0, 1]);
      film(sql, 4, [1, 2]);
      film(sql, 5, [0, 1], [true, true], "retrieval");
      expect(review(sql, line)).toEqual({ current: [] });
      film(sql, 6, [1, 0]);
      film(sql, 7, [2, 1, 0]);
      expect(review(sql, line).current).toMatchObject([
        { slots: ["L1C", "L1W1", "L1W2"], key: "support", seen: 4, games: 2 },
        { slots: ["L1C", "L1W1"], key: "support", seen: 4, games: 2 },
      ]);
      expect(review(sql, bench(["L1C", "P1L", "L1W1", "P1R"]))).toEqual({
        current: [],
      });
      expect(review(sql, bench(["L1C", "G1", "L1W1", "P1R"]))).toEqual({
        current: [],
      });
    }));
  it("requires two games with classified decisions and 80 percent clarity", () =>
    run((sql) => {
      film(sql, 2, [0, 1], [true, true, true, true]);
      film(sql, 3, [0, 1], [null]);
      expect(review(sql)).toEqual({ current: [] });
      film(sql, 4, [0, 1], [false, null]);
      expect(review(sql)).toEqual({ current: [] });
      sql.exec(
        "UPDATE hone_reads SET observed=0 WHERE clip IN (SELECT id FROM hone_clips WHERE job='g3')",
      );
      expect(review(sql).current).toMatchObject([
        { games: 3, seen: 6, unclear: 1, hits: 4 },
      ]);
      sql.exec(
        "UPDATE hone_reads SET confidence=0.84 WHERE clip IN (SELECT id FROM hone_clips WHERE job='g3')",
      );
      expect(review(sql)).toEqual({ current: [] });
    }));
  it("deduplicates within two seconds on the processor clock and withholds contradictory attempts", () =>
    run((sql) => {
      pair(sql);
      sql.exec("UPDATE hone_clips SET start=0 WHERE job='g2'");
      const at = (t: number) =>
        sql.exec(
          "UPDATE hone_reads SET at=? WHERE clip=(SELECT id FROM hone_clips WHERE job='g2' AND source='cut-1')",
          t,
        );
      at(2.249999);
      expect(review(sql)).toEqual({ current: [] });
      at(2.25);
      expect(review(sql).current[0]?.seen).toBe(4);
      at(0.5);
      sql.exec("UPDATE hone_reads SET observed=0 WHERE at=0.5");
      film(sql, 4, [0, 1], [true]);
      expect(review(sql)).toEqual({ current: [] });
      film(sql, 5, [0, 1], [true]);
      expect(review(sql).current[0]).toMatchObject({
        seen: 4,
        hits: 4,
        games: 3,
        unclear: 1,
        example: { game: "g3" },
      });
    }));
  it("shows negatives on a current pair without creating a proposal from them", () =>
    run((sql) => {
      pair(sql);
      const apart = bench(["P1L", "P2L", "P1R", "P2R"]);
      sql.exec("UPDATE hone_reads SET observed=0");
      expect(review(sql).current[0]).toMatchObject({
        hits: 0,
        seen: 4,
        contrast: { game: "g2" },
      });
      expect(review(sql).current[0]).not.toHaveProperty("example");
      expect(review(sql, apart)).toEqual({ current: [] });
      sql.exec(
        "UPDATE hone_reads SET observed=1 WHERE clip IN (SELECT id FROM hone_clips WHERE job='g2')",
      );
      expect(review(sql, apart)).toEqual({ current: [] });
      film(sql, 4, [0, 1], [true]);
      expect(review(sql, apart)).toEqual({ current: [] });
    }));
  it("requires positive examples in separate games and never mixes one- and two-player pressure", () =>
    run((sql) => {
      const apart = bench(["P1L", "P2L", "P1R", "P2R"]);
      film(sql, 2, [0, 1], [true, true, true], "press1");
      film(sql, 3, [0, 1], [false], "press1");
      film(sql, 4, [0, 1], [true, true], "press2");
      expect(review(sql, apart)).toEqual({ current: [] });
      expect(review(sql).current).toMatchObject([
        { key: "press1", seen: 4, hits: 3 },
      ]);
      film(sql, 5, [0, 1], [true, true], "press2");
      expect(review(sql, apart).alternative?.review).toMatchObject({
        key: "press2",
        seen: 4,
        hits: 4,
      });
    }));
  it("withholds inconsistent pressure at the same exit on the same unit", () =>
    run((sql) => {
      film(sql, 2, [0, 1], [true, true], "press1");
      film(sql, 3, [0, 1], [true, true], "press1");
      sql.exec(`INSERT INTO hone_reads(clip,side,metric,observed,confidence,unit,at)
        SELECT clip,side,'press2',observed,confidence,unit,at+0.2 FROM hone_reads
        WHERE unit='[0,1]' AND at<1`);
      expect(review(sql)).toEqual({ current: [] });
      film(sql, 4, [0, 1], [true], "press1");
      expect(review(sql).current).toMatchObject([
        {
          key: "press1",
          hits: 4,
          seen: 4,
          unclear: 1,
          example: { game: "g3" },
        },
      ]);
    }));
  it("withholds a reunion when the same exit has conflicting pressure on a pair and a trio", () =>
    run((sql) => {
      const apart = bench(["P1L", "P2L", "P1R", "P2R"]);
      film(sql, 2, [0, 1], [true, true], "press1");
      film(sql, 3, [0, 1], [true, true], "press1");
      const clear = review(sql, apart);
      expect(clear.alternative?.review).toMatchObject({
        key: "press1",
        hits: 4,
        seen: 4,
        games: 2,
        unclear: 0,
      });
      sql.exec(`INSERT INTO hone_reads(clip,side,metric,observed,confidence,unit,at)
        SELECT clip,side,'press2',observed,confidence,'[0,1,2]',at FROM hone_reads
        WHERE unit='[0,1]' AND at<1`);
      expect(review(sql, apart)).toEqual({ current: [] });
      expect(review(sql)).toEqual({ current: [] });
      film(sql, 4, [1, 0], [true], "press1");
      expect(review(sql, apart).alternative?.review).toMatchObject({
        key: "press1",
        hits: 4,
        seen: 4,
        unclear: 1,
        games: 3,
        example: { game: "g3" },
      });
    }));
  it("checks both pressure readings across cuts but keeps separate exits and games independent", () =>
    run((sql) => {
      const line = bench(["L1C", "L1W1", "L1W2", "L2C"]);
      film(sql, 2, [0, 1], [true, true], "press1");
      film(sql, 3, [0, 1], [true, true], "press1");
      film(sql, 4, [0, 1, 2], [true, true, true], "press2");
      // Another cut of g2 starts on the same clock. A decision exactly
      // two seconds later is independent, as are matching times in g4.
      sql.exec(`INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
        SELECT id||'-b',job,'another',angle,start,end,at,score,expires
        FROM hone_clips WHERE job='g2' AND source='cut-0'`);
      sql.exec(`INSERT INTO hone_reads(clip,side,metric,observed,confidence,unit,at)
        SELECT id,'home','press2',1,0.99,'[0,1,2]',2.25
        FROM hone_clips WHERE job='g2' AND source='another'`);
      expect(review(sql, line).current).toMatchObject([
        { key: "press1", hits: 4, seen: 4, games: 2, unclear: 0 },
        { key: "press2", hits: 4, seen: 4, games: 2, unclear: 0 },
      ]);
      for (const at of [2.249999, 0.05]) {
        sql.exec(
          "UPDATE hone_reads SET at=? WHERE clip=(SELECT id FROM hone_clips WHERE source='another')",
          at,
        );
        expect(review(sql, line).current, String(at)).toEqual([]);
      }
    }));
  it("never turns individual, risk, goalie, scout or ambiguous number evidence into unit findings", () =>
    run((sql) => {
      pair(sql);
      for (const key of [
        "offside",
        "ownClear",
        "goalieSet",
        "touch",
        "onTime",
        "scout0",
        "change",
        "hold",
        "unsupported",
      ]) {
        sql.exec("UPDATE hone_reads SET metric=?", key);
        expect(review(sql), key).toEqual({ current: [] });
      }
      for (const key of [
        "retrieval",
        "support",
        "press1",
        "press2",
        "finish",
      ]) {
        sql.exec("UPDATE hone_reads SET metric=?", key);
        expect(review(sql).current[0]?.key).toBe(key);
      }
      sql.exec("UPDATE hone_reads SET jersey=0 WHERE unit='[0,1]'");
      expect(review(sql).current[0]?.hits).toBe(4);
      sql.exec("UPDATE hone_reads SET jersey=2 WHERE unit='[0,1]'");
      expect(review(sql)).toEqual({ current: [] });
      for (const unit of [
        null,
        "[0]",
        "[0,0]",
        "[0,1,1]",
        "[0,1,2,3,4,5]",
        '["0",1]',
        "[0,true]",
        "[0,1,88]",
        "[0,1.0]",
        "[0,1,null]",
        "{}",
        "[",
      ]) {
        sql.exec(
          "UPDATE hone_reads SET unit=?,jersey=0 WHERE jersey IS NOT NULL",
          unit,
        );
        expect(review(sql), String(unit)).toEqual({ current: [] });
      }
    }));
});

describe("current authorization", () => {
  it.each([
    "UPDATE team_hone SET plus_granted=0",
    "UPDATE team_hone SET plus_enabled=0",
    "UPDATE team_hone SET enabled=0",
    "DELETE FROM team_hone",
    "INSERT INTO server_hone(id,enabled) VALUES(1,0)",
    "INSERT INTO team_lineup_method(team_id,method,set_by,set_at) VALUES('t','traditional','x',0)",
    "INSERT INTO team_lineup_method(team_id,method,set_by,set_at,lineup_enabled) VALUES('t','smartmatch','x',0,0)",
    "INSERT INTO hone_options(team_id,data,revision,updated,actor) VALUES('t','{\"disabled\":[\"video\"]}',1,0,'x')",
    "UPDATE teams SET archived_at=1",
    "UPDATE games SET archived_at=1 WHERE id='next'",
    "UPDATE games SET status='final' WHERE id='next'",
    "UPDATE games SET kind='practice' WHERE id='next'",
    "UPDATE games SET starts_at=0 WHERE id='next'",
  ])("withholds all unit evidence after %s", (statement) =>
    run((sql) => {
      pair(sql);
      expect(review(sql).current).toHaveLength(1);
      sql.exec(statement);
      expect(review(sql)).toEqual({ current: [] });
    }),
  );
  it.each([
    "UPDATE games SET status='scheduled' WHERE id='g2'",
    "UPDATE games SET opponent='Elsewhere' WHERE id='g2'",
    "UPDATE games SET archived_at=1 WHERE id='g2'",
    "UPDATE games SET home=0 WHERE id='g2'",
    "UPDATE games SET ends_at=ends_at+1 WHERE id='g2'",
    "UPDATE games SET starts_at=starts_at+1 WHERE id='g2'",
    "UPDATE hone_jobs SET home_ref='another' WHERE id='g2'",
    "UPDATE hone_jobs SET state='failed' WHERE id='g2'",
    "UPDATE hone_jobs SET active=0 WHERE id='g2'",
    "UPDATE hone_jobs SET level='medium' WHERE id='g2'",
    "UPDATE hone_numbers SET disputed=1 WHERE job='g2' AND number=0",
    "UPDATE hone_numbers SET goalie=1 WHERE job='g2' AND number=1",
    "UPDATE hone_numbers SET color=2 WHERE job='g2' AND number=0",
    "UPDATE people SET merged_into='t-b' WHERE id='t-a'",
    "INSERT INTO lineup_excluded VALUES('t-b',0,0)",
    "INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at) VALUES('g2','t-a','no_show','confirm','x',0)",
    "INSERT INTO league_review(id,team_id,game_id,kind,subject,detail,created_at,updated_at) VALUES('r','t','g2','sheet','g2','{}',0,0)",
    "UPDATE hone_clips SET score=74 WHERE job='g2'",
    "UPDATE hone_clips SET angle='goalie' WHERE job='g2'",
    "UPDATE hone_clips SET end=4000 WHERE job='g2'",
    "UPDATE hone_reads SET side='away' WHERE unit='[0,1]'",
    "UPDATE hone_reads SET at=9 WHERE unit='[0,1]'",
  ])("drops stale or ineligible evidence after %s", (statement) =>
    run((sql) => {
      pair(sql);
      sql.exec(statement);
      expect(review(sql)).toEqual({ current: [] });
    }),
  );
  it("rechecks every credential on the clip even if the disputed wearer is outside the unit", () =>
    run((sql) => {
      pair(sql);
      sql.exec(`INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at)
      SELECT id,'home','touch',1,0.99,2,at FROM hone_clips WHERE job='g2'`);
      expect(review(sql).current).toHaveLength(1);
      sql.exec(
        "UPDATE hone_numbers SET disputed=1 WHERE job='g2' AND number=2",
      );
      expect(review(sql)).toEqual({ current: [] });
      sql.exec("UPDATE hone_numbers SET disputed=0");
      sql.exec(`INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at,disagreement)
      VALUES('g2','t-c','here','confirm','x',0,'sheet-absent')`);
      expect(review(sql)).toEqual({ current: [] });
      sql.exec("UPDATE attendance SET resolved_at=1");
      expect(review(sql).current).toHaveLength(1);
    }));
  it("keeps counts but withholds links for personal decisions in the same footage", () =>
    run((sql) => {
      pair(sql);
      sql.exec(`INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at)
        SELECT id,'home','touch',1,0.99,2,at FROM hone_clips WHERE job='g2'`);
      expect(review(sql).current[0]).toMatchObject({
        hits: 4,
        example: { game: "g3" },
      });
      // A second angle keeps its own private decision, even after the
      // duplicate of that instant is suppressed on the rink view.
      sql.exec(`INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
        SELECT id||'-b',job,source||'-b',angle,start,end,at,score,expires
        FROM hone_clips WHERE job='g3'`);
      sql.exec(`INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at)
        SELECT id,'home','touch',1,0.99,32,at FROM hone_clips WHERE source LIKE '%-b'`);
      expect(review(sql).current).toEqual([
        {
          slots: ["P1L", "P1R"],
          key: "support",
          games: 2,
          hits: 4,
          seen: 4,
          unclear: 0,
        },
      ]);
    }));
});

describe("manual comparisons", () => {
  it("uses exact upcoming availability, rejects malformed shapes and keeps locks and open places", () =>
    run((sql) => {
      pair(sql, [1, 2]);
      const slots = bench();
      const none = { current: [] };
      expect(review(sql, slots, { gameId: "g2" })).toEqual(none);
      expect(review(sql, slots, { positional: false })).toEqual(none);
      expect(review(sql, slots, { disabled: ["video"] })).toEqual(none);
      const frozen = slots.map((s, i) => ({
        ...s,
        locked: i === 0 || i === 3,
      }));
      expect(review(sql, frozen)).toEqual(none);
      expect(
        review(
          sql,
          frozen.map((s) =>
            s.locked ? { ...s, locked: false, personId: null } : s,
          ),
        ),
      ).toEqual(none);
      for (const extra of [
        { slot: "P2R", position: "D" as const, personId: null },
        { slot: "P3R", position: "D" as const, personId: "t-c" },
        { slot: "P4L", position: "D" as const, personId: null },
      ])
        expect(review(sql, [...slots, extra])).toEqual(none);
      const withHole = slots.map((s, i) =>
        i === 2 ? { ...s, personId: null } : s,
      );
      expect(review(sql, withHole)).toEqual(none);
      const availability = [
        { id: "t-b", timing: "early" as const },
        { id: "t-c", timing: "late" as const },
      ];
      replies(sql, availability);
      for (const disabled of [[], ["equalTime"]] as const) {
        expect(review(sql, slots, { availability, disabled })).toEqual(none);
        expect(
          review(sql, bench(["P2L", "P1R", "P1L", "P2R"]), {
            availability,
            disabled,
          }),
        ).toEqual(none);
      }
    }));
  it("offers a center for a center or wing for wing only, never across a group or on the same line", () =>
    run((sql) => {
      pair(sql, [1, 2]);
      const blocked = bench(["L1W1", "L1C", "L2W1", "L2C"]).map((s, i) => ({
        ...s,
        locked: i === 0 || i === 3,
      }));
      expect(review(sql, blocked)).toEqual({ current: [] });
      const free = blocked.map((s) => ({ ...s, locked: false }));
      expect(review(sql, free).alternative).toMatchObject({
        change: { from: "L1C", to: "L2C" },
        review: { slots: ["L2C", "L2W1"] },
      });
      const wing = free.map((s) => ({ ...s, locked: s.position === "C" }));
      expect(review(sql, wing).alternative).toMatchObject({
        change: { from: "L1W1", to: "L2W1" },
        review: { slots: ["L1C", "L1W1"] },
      });
      expect(review(sql, bench(["P1L", "P1R", "L1C", "L2C"]))).toEqual({
        current: [],
      });
    }));
  it("works with numbered groups and never generalizes a trio to a pair", () =>
    run((sql) => {
      pair(sql, [0, 1, 2]);
      sql.exec(
        "INSERT INTO team_lineup_method(team_id,method,set_by,set_at,match_positions) VALUES('t','smartmatch','x',0,0)",
      );
      const options = { positional: false };
      const seats = bench(["L1S2", "L1S3", "L2S4", "L1S1"]);
      expect(review(sql, seats, options).alternative).toMatchObject({
        change: { from: "L1S1", to: "L2S4" },
        review: { slots: ["L1S1", "L1S2", "L1S3"] },
      });
      const three = bench(["L1S2", "L1S3", "L1S5", "L2S1"]);
      expect(review(sql, three, options)).toMatchObject({
        current: [{ slots: ["L1S2", "L1S3", "L1S5"] }],
      });
      expect(review(sql, three.slice(0, 2), options)).toEqual({ current: [] });
      expect(
        review(sql, bench(["L1S2", "L1S3", "L2S4", "L2S1"]), options),
      ).toEqual({ current: [] });
      expect(
        review(sql, bench(["L1S1", "L2S1", "L3S1", "L4S1"]), options),
      ).toEqual({ current: [] });
    }));
  it("protects both rotations even when rotation points are off", () =>
    run((sql) => {
      pair(sql, [1, 2]);
      for (const timing of ["late", "early", "late_early"] as const) {
        const availability = ["t-b", "t-c"].map((id) => ({ id, timing }));
        replies(sql, availability);
        for (const disabled of [[], ["equalTime"]] as const) {
          const p = { availability, disabled };
          // Pairing the two absences leaves an empty pair for a whole rotation.
          expect(review(sql, bench(), p, {}, { "D:t-b|t-c": 1 })).toEqual({
            current: [],
          });
        }
      }
      const staggered = ["t-a", "t-b", "t-c", "t-d"].map((id) => ({
        id,
        timing: "late" as const,
        lateMinutes: id === "t-b" || id === "t-c" ? 20 : 5,
      }));
      replies(sql, staggered);
      expect(
        review(sql, bench(), {
          availability: staggered,
          disabled: ["equalTime"],
        }),
      ).toEqual({ current: [] });
    }));
  it("preserves band balance and cannot convert a loss in automatic score into an option", () =>
    run((sql) => {
      pair(sql, [1, 2]);
      const high = { D: { band: 2 as const, u: 0 } },
        low = { D: { band: -2 as const, u: 0 } };
      const levels = { "t-a": low, "t-b": high, "t-c": high, "t-d": low };
      expect(review(sql, bench(), {}, levels, { "D:t-b|t-c": 1 })).toEqual({
        current: [],
      });
      const original = { "D:t-a|t-b": 0.8, "D:t-c|t-d": 0.8 };
      expect(review(sql, bench(), {}, {}, original)).toEqual({ current: [] });
      expect(
        review(sql, bench(), {}, {}, { "D:t-b|t-c": 0.8 }).alternative?.change
          .gain,
      ).toBeGreaterThan(0);
    }));
  it("protects production spread and skill coverage independently of weights", () =>
    run((sql) => {
      pair(sql, [1, 2]);
      const withGoals = (goals: string, assists: string) =>
        [1, 2, 3, 4].flatMap((game) =>
          [..."abcd"].map((id) => ({
            game: String(game),
            id: `t-${id}`,
            role: "D" as const,
            age: 1,
            goals: Number(goals.includes(id)),
            assists: Number(assists.includes(id)),
          })),
        );
      for (const production of [withGoals("bc", ""), withGoals("bc", "ad")]) {
        expect(
          review(
            sql,
            bench(),
            { production, disabled: ["production", "skillCover"] },
            {},
            { "D:t-b|t-c": 1 },
          ),
        ).toEqual({ current: [] });
      }
      const roles = { retrieval: [], support: ["t-b", "t-c"], finish: [] };
      const signals = {
        ...roles,
        roles: { D: roles },
        games: 4,
        attempts: 20,
        pressure: null,
      };
      expect(review(sql, bench(), { signals }, {}, { "D:t-b|t-c": 1 })).toEqual(
        { current: [] },
      );
    }));
  it("refuses an improvement that disappears with one official game removed", () =>
    run((sql) => {
      pair(sql, [1, 2]);
      const production = [1, 2, 3].flatMap((game) =>
        [..."abcd"].map((id) => ({
          game: String(game),
          id: `t-${id}`,
          role: "D" as const,
          age: 1,
          goals: Number("ab".includes(id)),
          assists: Number("cd".includes(id)),
        })),
      );
      expect(
        compareDraft(bench(), { ...base, production }, {}, {}).alternative
          ?.sensitive,
      ).toBe(true);
      expect(review(sql, bench(), { production })).toEqual({ current: [] });
      const more = production.slice(0, 4).map((row) => ({ ...row, game: "4" }));
      expect(
        review(sql, bench(), { production: [...production, ...more] })
          .alternative?.change.gain,
      ).toBeGreaterThan(0);
    }));
  it("refuses a reunion that needs the forecast to outweigh a familiarity loss", () =>
    run((sql) => {
      pair(sql, [1, 2]);
      const roles = { retrieval: ["t-b"], support: ["t-c", "t-d"], finish: [] };
      const signals = {
        ...roles,
        roles: { D: roles },
        games: 4,
        attempts: 20,
        pressure: "two" as const,
      };
      const original = { "D:t-a|t-b": 0.43 };
      expect(
        compareDraft(bench(), { ...base, signals }, {}, original).alternative
          ?.gain,
      ).toBeGreaterThan(0);
      expect(review(sql, bench(), { signals }, {}, original)).toEqual({
        current: [],
      });
      expect(
        review(sql, bench(), { signals }, {}, { "D:t-a|t-b": 0.2 }).alternative
          ?.change.gain,
      ).toBeGreaterThan(0);
    }));
});

describe("fixture and eligibility boundaries", () => {
  it("rechecks the effective role and timing when an earlier projection is supplied", () =>
    run((sql) => {
      pair(sql);
      sql.exec(
        "INSERT INTO player_kinds VALUES('t-a','t','goalie','ca','x',0)",
      );
      expect(review(sql)).toEqual({ current: [] });
      sql.exec("UPDATE player_kinds SET kind='skater'");
      sql.exec("UPDATE availability SET timing='early' WHERE person_id='t-a'");
      sql.exec("UPDATE availability SET timing='late' WHERE person_id='t-b'");
      expect(review(sql)).toEqual({ current: [] });
      sql.exec(
        "UPDATE availability SET timing='on_time' WHERE person_id='t-b'",
      );
      expect(
        review(sql, bench(), { availability: [{ id: "t-a", timing: "early" }] })
          .current,
      ).toHaveLength(1);
    }));
  it("requires current skaters, the same draft and a live team grant", () =>
    run((sql) => {
      pair(sql);
      const none = { current: [] };
      seedTeam(sql, "other");
      sql.exec(
        "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('other',1,1)",
      );
      expect(
        reviewUnits(sql, "other", "next", now, bench(), base, {}, {}),
      ).toEqual(none);
      sql.exec("UPDATE hone_jobs SET team_id='other' WHERE id='g2'");
      expect(review(sql)).toEqual(none);
      sql.exec("UPDATE hone_jobs SET team_id='t'");
      sql.exec(
        "UPDATE rosters SET generator='traditional-1' WHERE game_id='next'",
      );
      expect(review(sql)).toEqual(none);
      sql.exec(
        "UPDATE rosters SET generator='smartmatch-1',paused=1 WHERE game_id='next'",
      );
      expect(review(sql)).toEqual(none);
      sql.exec("UPDATE rosters SET paused=0 WHERE game_id='next'");
      expect(review(sql).current).toHaveLength(1);
      sql.exec("UPDATE availability SET wait_seq=1 WHERE person_id='t-b'");
      expect(review(sql)).toEqual(none);
      sql.exec(
        "UPDATE availability SET wait_seq=NULL,reconfirm=1 WHERE person_id='t-b'",
      );
      expect(review(sql)).toEqual(none);
      sql.exec(
        "UPDATE availability SET reconfirm=0,status='out' WHERE person_id='t-b'",
      );
      expect(review(sql)).toEqual(none);
    }));
  it("rejects a substitute swap that would leave the other pair unable to skate together", () =>
    run((sql) => {
      pair(sql, [1, 2]);
      const availability: DraftProjection["availability"] = [
        { id: "t-a", timing: "early" },
        { id: "t-d", timing: "late" },
      ];
      replies(sql, availability);
      expect(review(sql, bench(), { availability })).toEqual({ current: [] });
      sql.exec("UPDATE availability SET timing='on_time'");
      sql.exec("INSERT INTO lineup_excluded VALUES('t-a',0,0),('t-d',0,0)");
      expect(review(sql)).toEqual({ current: [] });
    }));
  it("does not count a duplicate fixture, a second copy of a game, or any session", () =>
    run((sql) => {
      pair(sql);
      for (const kind of ["practice", "scrimmage", "playoff"]) {
        sql.exec("UPDATE games SET kind=? WHERE id='g2'", kind);
        sql.exec("UPDATE hone_jobs SET kind=? WHERE id='g2'", kind);
        expect(review(sql).current).toHaveLength(kind === "playoff" ? 1 : 0);
      }
      sql.exec("UPDATE hone_jobs SET fixture='g3' WHERE id='g2'");
      expect(review(sql)).toEqual({ current: [] });
      sql.exec(
        "UPDATE hone_jobs SET fixture='g2',starts_at=starts_at-86400,ends_at=ends_at-86400 WHERE id='g2'",
      );
      sql.exec(
        "UPDATE games SET starts_at=starts_at-86400,ends_at=ends_at-86400 WHERE id='g2'",
      );
      expect(review(sql)).toEqual({ current: [] });
    }));
  it("uses final games within the current ranking window that ended before the review", () =>
    run((sql) => {
      film(sql, 1);
      film(sql, 2);
      film(sql, 91);
      expect(review(sql)).toEqual({ current: [] });
      film(sql, 90);
      expect(review(sql).current[0]).toMatchObject({ games: 2, seen: 4 });
      sql.exec("UPDATE games SET home=0 WHERE id='g90'");
      sql.exec(
        "UPDATE hone_jobs SET our_side='away',home_ref=away_ref,away_ref=home_ref,home_name=away_name,away_name=home_name WHERE id='g90'",
      );
      sql.exec(
        "UPDATE hone_reads SET side='away' WHERE clip IN(SELECT id FROM hone_clips WHERE job='g90')",
      );
      expect(review(sql).current[0]).toMatchObject({ games: 2, seen: 4 });
    }));
  it("retains counts without dangling links outside the staff finding window", () =>
    run((sql) => {
      film(sql, 20, [0, 1], [true, false]);
      film(sql, 21);
      for (let i = 2; i < 12; i++) film(sql, i, [2, 3]);
      const result = review(sql).current;
      expect(result.find((r) => r.slots[0] === "P1L")).toEqual({
        slots: ["P1L", "P1R"],
        key: "support",
        games: 2,
        hits: 3,
        seen: 4,
        unclear: 0,
      });
      expect(result.find((r) => r.slots[0] === "P2L")?.example?.game).toBe(
        "g2",
      );
    }));
});
