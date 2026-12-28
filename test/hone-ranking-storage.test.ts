import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { REVIEW_GUILD } from "../src/review/club";
import { factorKeys } from "../src/team/coaching/factors";
import { chooseFactors } from "../src/team/coaching/preferences";
import { gamedaySnapshot } from "../src/team/gameday";
import { applyLineupOp } from "../src/team/gameday-lineup";
import { teamModule } from "../src/team/module";
import { savePositions } from "../src/team/positions";
import { setOverride } from "../src/team/ranks";
import {
  ensureRoster,
  moveSlot,
  REBUILD_FAILED,
  readRoster,
  SPARE,
  slotPosition,
} from "../src/team/roster";
import { readEvidence } from "../src/team/smartmatch/evidence";
import { draftInsights } from "../src/team/smartmatch/insights";
import { readProjection } from "../src/team/smartmatch/projection";
import { draftReasons, draftSummary } from "../src/team/smartmatch/reasons";
import {
  levelsFor,
  modelVersion,
  pairsFor,
  recompute,
} from "../src/team/smartmatch/store";
import { namespace, workshop } from "./helpers";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const now = Date.UTC(2030, 0, 1) / 1000;
const run = <T>(f: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.transactionSync(() => f(state.storage.sql)),
  );
const insights = (sql: SqlStorage) => draftInsights(sql, "t", "next", now);
const version = (sql: SqlStorage) => modelVersion(sql, "t", "next");
const rankingVersion = (sql: SqlStorage) =>
  modelVersion(sql, "t", "next", "ranking");
const seats = [
  "L1C",
  "L1W1",
  "L1W2",
  "L2C",
  "L2W1",
  "L2W2",
  "P1L",
  "P1R",
  "P2L",
  "P2R",
  "G1",
].map((slot, i) => ({ slot, personId: `t-${"abcdefghijk"[i]}`, rankUsed: 1 }));

function setup(sql: SqlStorage) {
  seedTeam(sql, "t");
  seedGame(sql, "t", "next", 0, {});
  sql.exec("UPDATE games SET status='scheduled' WHERE id='next'");
  sql.exec(
    "UPDATE rosters SET state='draft',generator='smartmatch-1',published_slots=NULL,revision=7 WHERE game_id='next'",
  );
  for (const [i, { slot, personId }] of seats.entries()) {
    if (i >= 4) {
      sql.exec("INSERT INTO people(id,name) VALUES(?,?)", personId, personId);
      sql.exec(
        "INSERT INTO team_players(team_id,person_id,added_by,added_at) VALUES('t',?,'test',0)",
        personId,
      );
      sql.exec(
        "INSERT INTO player_league_links(person_id,provider,league_ref,player_ref,confirmed_by,confirmed_at) VALUES(?,'p','l',?,'test',0)",
        personId,
        `ref-${personId}`,
      );
    }
    const position = slotPosition(slot);
    savePositions(
      sql,
      personId,
      position === "G"
        ? { kind: "goalie" }
        : { kind: "skater", C: null, W: null, D: null, [position]: 1 },
      "self",
      personId,
      now * 1000,
      false,
    );
    sql.exec(
      `INSERT INTO availability(game_id,person_id,status,source,set_by,set_at,first_set_at)
          VALUES ('next',?,'in','web','test',0,?)`,
      personId,
      i,
    );
    sql.exec(
      `INSERT INTO roster_slots(game_id,slot,person_id,position,line,rank_used,locked)
          VALUES('next',?,?,?,?,1,?)`,
      slot,
      personId,
      position,
      Number(slot[1]),
      Number(position === "W"),
    );
  }
}

function official(sql: SqlStorage, day: number) {
  seedGame(sql, "t", `g${day}`, day, {
    a: [1, 0],
    b: [1, 0],
    c: [0, 0],
    d: [0, 1],
    e: [0, 1],
    f: [0, 0],
  });
  sql.exec(
    "UPDATE rosters SET published_slots=? WHERE game_id=?",
    JSON.stringify(seats),
    `g${day}`,
  );
}

function reviewed(sql: SqlStorage, day: number) {
  const job = `review-${day}`;
  seedGame(sql, "t", job, day, {});
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,
       home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
     SELECT id,'t',id,id,'own','game','test','complete',0,0,starts_at,'t',?,'t','Wolves','home','{}','{}',1
       FROM games WHERE id=?`,
    JSON.stringify(["name", "wolves"]),
    job,
  );
  for (const [i, id] of ["t-d", "t-b", "t-f"].entries())
    sql.exec(
      "INSERT INTO hone_numbers(job,person_id,number,goalie) VALUES(?,?,?,0)",
      job,
      id,
      i + 1,
    );
  for (let i = 0; i < 4; i++) {
    const clip = `${job}-${i}`;
    sql.exec(
      `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
      VALUES(?,?,?,'rink',?,?,?,90,?)`,
      clip,
      job,
      clip,
      i * 10,
      i * 10 + 9,
      i * 10 + 4,
      now + 60 * 86400,
    );
    for (const [n, metric] of [
      "support",
      "retrieval",
      "finish",
      "press2",
    ].entries())
      sql.exec(
        `INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at)
        VALUES(?,'home',?,1,0.99,?,?)`,
        clip,
        metric,
        n === 3 ? 1 : n + 1,
        i * 10 + 4,
      );
  }
}
const enable = (sql: SqlStorage) =>
  sql.exec(
    "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
  );

describe("Workshop draft roster labels", () => {
  function seed(sql: SqlStorage) {
    setup(sql);
    enable(sql);
    sql.exec(`INSERT INTO profiles(discord_id,person_id) VALUES
      ('captain','t-a'),('alternate','t-d'),('player','t-b')`);
    setOverride(
      sql,
      { administrator: true },
      "t",
      "t-a",
      "captain",
      "test",
      undefined,
      { captainRoleId: "", alternateRoleId: "" },
    );
    setOverride(
      sql,
      { administrator: true },
      "t",
      "t-d",
      "alternate",
      "test",
      undefined,
      { captainRoleId: "", alternateRoleId: "" },
    );
    sql.exec("UPDATE people SET name='Player '||upper(substr(id,3)),number=''");
    sql.exec(
      "UPDATE people SET name='Sam',number=iif(id='t-a','0','8') WHERE id IN ('t-a','t-d')",
    );
  }

  async function panel(
    id = "captain",
    surface: "gameday" | "player" = "gameday",
    server = workshop(),
  ) {
    const { result } = await server.honePanel(
      { id, name: id, roles: [], permissions: "0" },
      surface,
      "t",
    );
    if (!result || !("practice" in result))
      throw new Error("Expected a coaching view");
    return result;
  }

  it("keeps current on-ice labels and versions separate from anonymous draft insights", async () => {
    await run(seed);
    const before = await panel();
    expect(before.draft?.revision).toBe(7);
    expect(before.draftRoster).toMatchObject({
      revision: 7,
      version: before.draft?.evidenceVersion,
    });
    expect(before.draft).not.toHaveProperty("draftRoster");
    expect(before.draftRoster?.labels).toContainEqual(["L1C", "#0 Sam"]);
    expect(before.draftRoster?.labels).toContainEqual(["L2C", "#8 Sam"]);
    await run((sql) => {
      const swap = moveSlot(sql, "next", "captain", "L1C", "L2C", 7, now);
      moveSlot(sql, "next", "captain", "L2W2", SPARE, swap.revision, now);
      official(sql, 20);
    });
    const { draft, draftRoster } = await panel("alternate");
    expect(draft?.revision).toBe(9);
    expect(draft?.evidenceVersion).toBeTypeOf("number");
    expect(draft?.evidenceVersion).not.toBe(before.draft?.evidenceVersion);
    expect(JSON.stringify(draft)).not.toMatch(
      /Sam|Player [A-K]\b|t-[a-k]|draftRoster|personId|rankUsed|rating/,
    );
    expect(draftRoster?.labels).toHaveLength(10);
    expect(draftRoster).toStrictEqual({
      team: "t",
      game: "next",
      revision: draft?.revision,
      version: draft?.evidenceVersion,
      labels: expect.arrayContaining([
        ["L1W1", "Player B"],
        ["L1C", "#8 Sam"],
        ["L1W2", "Player C"],
        ["L2W1", "Player E"],
        ["L2C", "#0 Sam"],
        ["P1L", "Player G"],
        ["P1R", "Player H"],
        ["P2L", "Player I"],
        ["P2R", "Player J"],
        ["G1", "Player K"],
      ]),
    });
  });

  it("rechecks contact blocks and withholds indistinguishable names even on an unchanged draft", async () => {
    await run(seed);
    expect((await panel()).draftRoster?.labels).toHaveLength(11);
    await run((sql) => {
      sql.exec(
        "INSERT INTO person_blocks VALUES ('block','player','captain','player',0)",
      );
      sql.exec("UPDATE people SET number='0' WHERE id='t-d'");
    });
    const data = await panel();
    expect(data.practice.roster.some((p) => p.id === "t-b")).toBe(false);
    expect(data.draftRoster?.labels).toHaveLength(8);
    expect(data.draftRoster?.labels.map(([slot]) => slot)).not.toContain(
      "L1W1",
    );
    expect(JSON.stringify(data.draftRoster)).not.toMatch(
      /Sam|Player B|t-[a-k]/,
    );
    expect((await panel("alternate")).draftRoster?.labels).toContainEqual([
      "L1W1",
      "Player B",
    ]);
    await run((sql) => {
      sql.exec(
        "INSERT INTO members(id,name,left_at) VALUES ('captain','Sam',1)",
      );
    });
    const inactive = await panel();
    expect(inactive.practice.roster).toEqual([]);
    expect(inactive).not.toHaveProperty("draftRoster");
  });

  it("omits labels on the player surface, in review clubs and without a grant, Hone or a draft", async () => {
    await run(seed);
    expect(await panel("captain", "player")).not.toHaveProperty("draftRoster");
    const review = namespace().getByName(REVIEW_GUILD);
    await runInDurableObject(review, (_, { storage }) =>
      storage.transactionSync(() => seed(storage.sql)),
    );
    const sample = await panel("captain", "gameday", review);
    expect(sample).toMatchObject({ plus: true, draft: { revision: 7 } });
    expect(sample).not.toHaveProperty("draftRoster");
    for (const change of [
      "UPDATE team_hone SET plus_granted=0",
      "UPDATE team_hone SET plus_granted=1,plus_enabled=0",
      "UPDATE team_hone SET plus_enabled=1,enabled=0",
      "UPDATE team_hone SET enabled=1; DELETE FROM rosters WHERE game_id='next'",
    ]) {
      await run((sql) => {
        sql.exec(change);
      });
      expect(await panel(), change).not.toHaveProperty("draftRoster");
    }
  });
});

describe("Workshop draft evidence", () => {
  it("offers a swap only once its sheet is opened", () =>
    runInDurableObject(workshop(), (_, state) =>
      state.storage.transactionSync(() => {
        const sql = state.storage.sql;
        setup(sql);
        for (const day of [20, 25, 30]) official(sql, day);
        sql.exec(
          "UPDATE games SET starts_at=?, ends_at=? WHERE id='next'",
          now + 3600,
          now + 7200,
        );
        const rows = () =>
          sql
            .exec<{ kind: string; body: string }>(
              "SELECT kind, body FROM lineup_receipts ORDER BY id",
            )
            .toArray();
        const advice = insights(sql);
        expect(advice?.alternative).toEqual({ from: "L1C", to: "L2C" });
        expect(rows()).toEqual([]);
        const open = (
          evidenceVersion: number | undefined,
          expectedRevision = advice?.revision,
        ) =>
          applyLineupOp(
            {
              discordId: "captain",
              personId: "t-a",
              rank: () => "captain",
              onTeam: () => true,
              core: { storage: state.storage } as Core,
            },
            now,
            {
              action: "roster-advice-seen",
              gameId: "next",
              evidenceVersion,
              expectedRevision,
            },
          );
        expect(() => open(1)).toThrow("Draft advice changed");
        // A sheet drawn from an earlier lineup: refused without an error, nothing written.
        expect(open(advice?.evidenceVersion, 6)).toHaveProperty("conflict");
        expect(rows()).toEqual([]);
        open(advice?.evidenceVersion);
        open(advice?.evidenceVersion);
        expect(rows()).toMatchObject([{ kind: "offered" }]);
        expect(rows()[0]?.body).toMatch(/^L1C:\d+>L2C:\d+\|/);
      }),
    ));

  it("uses role-specific sheet totals, honors corrections and compares without writing or identifying anyone", () =>
    run((sql) => {
      setup(sql);
      expect(version(sql)).toBe(0);
      for (const day of [20, 25, 30]) official(sql, day);
      const before = readRoster(sql, "next");
      const review = insights(sql);
      expect(review).toMatchObject({
        revision: 7,
        evidenceVersion: version(sql),
        skaters: 10,
        goalies: 1,
        open: 0,
        locked: 4,
        matchup: null,
        alternative: { from: "L1C", to: "L2C" },
      });
      expect(review?.tradeoffs).toEqual([
        "Compare centers on line 1 and line 2",
        "Better mix of goals and assists",
        "Removing one game changes the comparison",
      ]);
      expect(review?.comparison).toEqual({
        gains: ["Better mix of goals and assists"],
        costs: [],
        caution: "Removing one game changes the comparison",
      });
      expect(review && draftSummary(review)).toBe("2 lines, 2 pairs, 1 goalie");
      expect(review?.lines?.map((l) => l.scoring ?? 0)).toEqual([
        3, 3, 0, 0, 0,
      ]);
      expect(review?.highlights).toContain(
        "Scoring history for 6 of 10 skaters",
      );
      expect(insights(sql)).toEqual(review);
      expect(JSON.stringify(review)).not.toMatch(
        /t-[a-z]|band|rating|tier|personId|score:|trace|training|film/i,
      );
      const key = version(sql);
      sql.exec("UPDATE game_player_stats SET goals=0,assists=0");
      expect(version(sql)).not.toBe(key);
      expect(insights(sql)?.alternative).toBeNull();
      expect(readRoster(sql, "next")).toEqual(before);
      expect(sql.exec("SELECT 1 FROM lineup_model").toArray()).toEqual([]);
    }));
  it("keeps availability on the right line after vacancies and restricts draft details to a coaching seat", () =>
    run((sql) => {
      setup(sql);
      sql.exec(
        "UPDATE roster_slots SET person_id=NULL, rank_used=NULL WHERE game_id='next' AND slot LIKE 'L1%'",
      );
      sql.exec(
        "UPDATE availability SET timing='late' WHERE game_id='next' AND person_id='t-d'",
      );
      const review = insights(sql);
      expect(review && draftReasons(review)).toEqual([
        {
          title: "Line 1",
          facts: ["2 wings open", "1 center open", "2 locked"],
        },
        {
          title: "Line 2",
          facts: [
            "2 to start, 3 to finish",
            "2 locked",
            "3 play where they prefer",
          ],
        },
        { title: "Pair 1", facts: ["2 play where they prefer"] },
        { title: "Pair 2", facts: ["2 play where they prefer"] },
        { title: "Goalie", facts: ["Starting goalie"] },
      ]);
      const as = (seat: boolean) =>
        gamedaySnapshot(
          sql,
          "next",
          "America/Los_Angeles",
          now,
          undefined,
          undefined,
          seat,
        );
      expect(as(false)).not.toHaveProperty("draftInsights");
      expect(as(true).draftInsights).toEqual(review);
    }));
  it("keeps a sensitive exchange for review and moves only after independent games sustain it", () =>
    run((sql) => {
      setup(sql);
      const original = ensureRoster(sql, "next", "test", now);
      for (const day of [20, 25, 30]) official(sql, day);
      const changed = () => ensureRoster(sql, "next", "test", now);
      expect(changed().slots).toEqual(original.slots);
      expect(insights(sql)?.tradeoffs).toContain(
        "Removing one game changes the comparison",
      );
      official(sql, 35);
      expect(insights(sql)?.tradeoffs).not.toContain(
        "Removing one game changes the comparison",
      );
      const next = changed();
      expect(next.slots.find((s) => s.slot === "L1C")?.personId).toBe("t-d");
      expect(next.state).toBe("draft");
      expect(next.publishedSlots).toBeNull();
      expect(changed().revision).toBe(next.revision);
      sql.exec("UPDATE games SET archived_at=1 WHERE status='final'");
      expect(readProjection(sql, "t", "next", true, false)).toBeNull();
      expect(changed().slots).toEqual(original.slots);
      expect(insights(sql)?.alternative).toBeNull();
    }));
  it("keeps missing totals neutral in the model and honors attendance resolutions on both reads", () =>
    run((sql) => {
      setup(sql);
      for (const day of [20, 25, 30, 35, 40]) official(sql, day);
      sql.exec(
        "UPDATE game_player_stats SET goals=NULL, assists=NULL WHERE player_ref='ref-t-a'",
      );
      sql.exec(
        "UPDATE game_player_stats SET assists=NULL WHERE player_ref='ref-t-b'",
      );
      sql.exec(
        "UPDATE game_player_stats SET goalie=1 WHERE player_ref='ref-t-c'",
      );
      sql.exec("UPDATE games SET archived_at=1 WHERE id='g20'");
      sql.exec("UPDATE games SET status='forfeit' WHERE id='g25'");
      sql.exec(`INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at,disagreement,resolved_at)
        VALUES ('g30','t-d','here','confirm','test',0,'sheet-played',1),
          ('g30','t-e','here','confirm','test',0,'sheet-absent',NULL),
          ('g30','t-f','excused','confirm','test',0,'sheet-played',1)`);
      const evidence = readEvidence(sql, "t", new Set());
      const rows = readProjection(sql, "t", "next", true, false)?.production;
      expect(rows?.map((r) => [r.game, r.id])).toEqual([
        ["g30", "t-d"],
        ["g35", "t-d"],
        ["g35", "t-e"],
        ["g35", "t-f"],
        ["g40", "t-d"],
        ["g40", "t-e"],
        ["g40", "t-f"],
      ]);
      expect(evidence.rows.map((r) => [r.gameId, r.personId]).sort()).toEqual(
        rows?.map((r) => [r.game, r.id]),
      );
      recompute(sql, "t", now);
      expect(Object.keys(levelsFor(sql, "t")).sort()).toEqual([
        "t-d",
        "t-e",
        "t-f",
      ]);
      expect(
        Object.keys(pairsFor(sql, "t")).some((k) => k.includes("t-c")),
      ).toBe(false);
    }));
  it("does not age existing ratings on entirely missing sheets and recovers the no-evidence lineup after recomputation", () =>
    run((sql) => {
      setup(sql);
      const original = ensureRoster(sql, "next", "test", now);
      for (const day of [20, 25, 30, 35]) official(sql, day);
      recompute(sql, "t", now);
      const levels = levelsFor(sql, "t");
      expect(Object.keys(levels).length).toBeGreaterThan(0);
      for (const day of [1, 2, 3, 4, 5]) official(sql, day);
      sql.exec(
        "UPDATE game_player_stats SET goals=NULL,assists=NULL WHERE game_ref IN ('g1','g2','g3','g4','g5')",
      );
      expect(recompute(sql, "t", now).changed).toBe(false);
      expect(levelsFor(sql, "t")).toEqual(levels);
      sql.exec("UPDATE games SET archived_at=1 WHERE status='final'");
      recompute(sql, "t", now);
      expect(levelsFor(sql, "t")).toEqual({});
      expect(pairsFor(sql, "t")).toEqual({});
      expect(ensureRoster(sql, "next", "test", now).slots).toEqual(
        original.slots,
      );
    }));
  it("keeps complete official totals when the goal detail section is partial", () =>
    run((sql) => {
      setup(sql);
      official(sql, 20);
      sql.exec(`INSERT INTO game_goals(provider,league_ref,game_ref,seq,league_team_ref,period,scorer_ref,assist1_ref,source)
        VALUES('p','l','g20',1,'mine-t','1','ref-t-a','ref-t-d','league')`);
      const evidence = readEvidence(sql, "t", new Set());
      expect(evidence.rows.find((r) => r.personId === "t-b")).toMatchObject({
        credits: null,
        goals: 1,
      });
      expect(evidence.rows.find((r) => r.personId === "t-e")).toMatchObject({
        credits: null,
        assists: 1,
      });
    }));
  it("counts prior assignments only as familiarity, without scoring a shared goal twice", () =>
    run((sql) => {
      setup(sql);
      for (const day of [20, 25, 30]) official(sql, day);
      sql.exec(
        "UPDATE game_player_stats SET goals=0,assists=1 WHERE player_ref='ref-t-b'",
      );
      recompute(sql, "t", now);
      const before = pairsFor(sql, "t");
      expect(before["F:t-a|t-b"]).toBeGreaterThan(0);
      sql.exec(`INSERT INTO game_goals(provider,league_ref,game_ref,seq,league_team_ref,period,scorer_ref,assist1_ref,source)
        SELECT 'p','l',game_ref,1,'mine-t','1','ref-t-a','ref-t-b','league' FROM games WHERE status='final'`);
      recompute(sql, "t", now);
      expect(pairsFor(sql, "t")).toEqual(before);
      const lookup = pairsFor(sql, "t", ["t-a", "t-b"]);
      sql.exec("UPDATE availability SET timing='early' WHERE person_id='t-a'");
      sql.exec(
        "UPDATE availability SET timing='late',running_late_minutes=30 WHERE person_id='t-b'",
      );
      const filtered = lookup("next", true, "smartmatch");
      expect(filtered.historicalPairs).toEqual({});
      expect(filtered.pairs).toEqual({});
      sql.exec("UPDATE availability SET timing='on_time'");
      expect(lookup("next", false, "smartmatch").historicalPairs).toEqual({
        "F:t-a|t-b": before["F:t-a|t-b"],
      });
    }));
  it("withholds stale goalie seats and drops historical spares, goalies and ambiguous assignments", () =>
    run((sql) => {
      setup(sql);
      official(sql, 20);
      const changed = seats.slice(0, 6).map((s, i) => ({
        ...s,
        slot: ["G1", "S1", "SC1", "UN1", "L1W1", "L1C"][i],
      }));
      sql.exec(
        "UPDATE rosters SET published_slots=? WHERE game_id='g20'",
        JSON.stringify([...changed, { slot: "L1W2", personId: "t-e" }]),
      );
      for (const positional of [true, false])
        expect(
          readProjection(sql, "t", "next", positional, false)?.production.map(
            (r) => r.id,
          ),
        ).toEqual(["t-f"]);
      expect(
        readEvidence(sql, "t", new Set()).rows.map((r) => r.personId),
      ).toEqual(["t-f"]);
      expect(insights(sql)?.goalies).toBe(1);
      sql.exec("UPDATE player_kinds SET kind='goalie' WHERE person_id='t-a'");
      expect(insights(sql)).toBeNull();
      sql.exec(
        "UPDATE player_kinds SET kind='skater' WHERE person_id IN ('t-a','t-k')",
      );
      expect(insights(sql)).toBeNull();
    }));
  it("excludes a pending sheet decision, a conflicting identity and a different league season from both reads", () =>
    run((sql) => {
      setup(sql);
      for (const day of [20, 25, 30]) official(sql, day);
      sql.exec("UPDATE games SET season_ref='older' WHERE id='g20'");
      sql.exec(
        `INSERT INTO league_review(id,team_id,game_id,kind,subject,detail,created_at,updated_at) VALUES('review','t','g25','sheet','g25','{}',0,0)`,
      );
      sql.exec(
        "UPDATE game_player_stats SET person_id='t-c' WHERE player_ref='ref-t-b'",
      );
      sql.exec(
        "UPDATE player_league_links SET conflict='changed' WHERE person_id='t-a'",
      );
      const projection = readProjection(sql, "t", "next", true, false);
      const evidence = readEvidence(sql, "t", new Set());
      const expected = ["t-c", "t-d", "t-e", "t-f"].map((id) => ["g30", id]);
      expect(projection?.production.map((r) => [r.game, r.id])).toEqual(
        expected,
      );
      expect(evidence.rows.map((r) => [r.gameId, r.personId])).toEqual(
        expected,
      );
    }));
  it("rejects archived, noncompetitive, unconfirmed, conflicting, late and stale sheet evidence", () =>
    run((sql) => {
      setup(sql);
      for (const day of [20, 30, 40, 50, 60, 100, -1]) official(sql, day);
      sql.exec("UPDATE games SET archived_at=1 WHERE id='g20'");
      sql.exec("UPDATE games SET kind='scrimmage' WHERE id='g30'");
      sql.exec("UPDATE games SET status='scheduled' WHERE id='g40'");
      sql.exec(
        "UPDATE games SET ends_at=(SELECT starts_at+5 FROM games WHERE id='next') WHERE id='g50'",
      );
      sql.exec(
        "UPDATE player_league_links SET conflict='changed' WHERE person_id='t-a'",
      );
      sql.exec(
        "UPDATE game_player_stats SET goalie=1 WHERE player_ref='ref-t-b'",
      );
      sql.exec(
        "UPDATE game_player_stats SET assists=NULL WHERE player_ref='ref-t-c'",
      );
      sql.exec("INSERT INTO lineup_excluded VALUES ('t-d',0,0)");
      sql.exec(
        "INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at) VALUES ('g60','t-e','no_show','confirm','test',0)",
      );
      const rows = () =>
        readProjection(sql, "t", "next", true, false)?.production;
      expect(rows()).toEqual([
        { id: "t-f", game: "g60", role: "F", age: 60, goals: 0, assists: 0 },
      ]);
      sql.exec("UPDATE rosters SET published_slots=NULL WHERE game_id='g60'");
      expect(rows()).toBeUndefined();
      expect(
        readProjection(sql, "t", "next", false, false)?.production[0]?.role,
      ).toBeNull();
    }));
  it("refreshes a real draft on timing alone while preserving locks, goalies and publications", () =>
    run((sql) => {
      setup(sql);
      const original = ensureRoster(sql, "next", "test", now);
      const late = () =>
        sql.exec(
          "UPDATE availability SET timing='late' WHERE person_id IN ('t-a','t-b')",
        );
      late();
      const next = ensureRoster(sql, "next", "test", now);
      expect(next.slots.find((s) => s.slot === "L1C")?.personId).toBe("t-d");
      expect(next.slots.filter((s) => s.locked || s.position === "G")).toEqual(
        original.slots.filter((s) => s.locked || s.position === "G"),
      );
      expect(next.state).toBe("draft");
      expect(ensureRoster(sql, "next", "test", now).revision).toBe(
        next.revision,
      );
      sql.exec(
        "UPDATE rosters SET state='published',published_slots=? WHERE game_id='next'",
        JSON.stringify(seats),
      );
      const published = readRoster(sql, "next");
      sql.exec("UPDATE availability SET timing='early' WHERE person_id='t-a'");
      insights(sql);
      expect(ensureRoster(sql, "next", "test", now)).toEqual(published);
    }));
  it("uses the latest arrival estimate and honors the rotation switch on a real draft", () =>
    run((sql) => {
      setup(sql);
      const original = ensureRoster(sql, "next", "test", now);
      chooseFactors(sql, "t", "admin", now, 0, ["equalTime"]);
      sql.exec(
        "UPDATE availability SET timing='late',running_late_minutes=5 WHERE person_id IN ('t-a','t-b','t-d','t-e')",
      );
      sql.exec(
        "UPDATE availability SET running_late_minutes=20 WHERE person_id IN ('t-d','t-e')",
      );
      const unchanged = ensureRoster(sql, "next", "test", now);
      expect(unchanged.slots).toEqual(original.slots);
      expect(insights(sql)?.highlights).toEqual([]);
      expect(insights(sql)?.lines?.some((l) => l.rotation)).toBe(false);
      chooseFactors(sql, "t", "admin", now, 1, []);
      const key = version(sql);
      sql.exec(
        "UPDATE availability SET running_late_minutes=5 WHERE person_id IN ('t-d','t-e')",
      );
      expect(version(sql)).not.toBe(key);
      expect(insights(sql)?.alternative).toBeNull();
      sql.exec(
        "UPDATE availability SET running_late_minutes=20 WHERE person_id IN ('t-d','t-e')",
      );
      expect(version(sql)).toBe(key);
      expect(insights(sql)?.alternative).toEqual({ from: "L1C", to: "L2C" });
      expect(
        ensureRoster(sql, "next", "test", now).slots.find(
          (s) => s.slot === "L1C",
        )?.personId,
      ).toBe("t-d");
    }));
  it("abstains for the wrong team, blocked methods, waitlists, stale rosters and closed games", () =>
    run((sql) => {
      setup(sql);
      expect(insights(sql)).not.toBeNull();
      expect(draftInsights(sql, "other", "next", now)).toBeNull();
      expect(
        draftInsights(sql, "t", "next", Date.UTC(2030, 0, 16) / 1000),
      ).toBeNull();
      sql.exec(
        "INSERT INTO team_lineup_method(team_id,method,set_by,set_at) VALUES('t','traditional','test',0)",
      );
      expect(insights(sql)).toBeNull();
      sql.exec(
        "UPDATE team_lineup_method SET method='smartmatch',lineup_enabled=0",
      );
      expect(insights(sql)).toBeNull();
      sql.exec("UPDATE team_lineup_method SET lineup_enabled=1");
      sql.exec("UPDATE availability SET wait_seq=3 WHERE person_id='t-a'");
      expect(insights(sql)).toBeNull();
      sql.exec(
        "UPDATE availability SET wait_seq=NULL,reconfirm=1 WHERE person_id='t-a'",
      );
      expect(insights(sql)).toBeNull();
      sql.exec("UPDATE availability SET reconfirm=0");
      sql.exec(
        "UPDATE rosters SET needs_review=?",
        JSON.stringify([REBUILD_FAILED]),
      );
      expect(insights(sql)).toBeNull();
      sql.exec("UPDATE rosters SET needs_review='[]'");
      expect(insights(sql)).not.toBeNull();
      sql.exec("INSERT INTO server_hone(id,enabled) VALUES(1,0)");
      expect(insights(sql)).toBeNull();
    }));
  it("keeps reviewed exits advisory through disputes, corrections and team exclusions", () =>
    run((sql) => {
      setup(sql);
      ensureRoster(sql, "next", "test", now);
      const baseline = readRoster(sql, "next");
      for (const day of [24, 28, 32]) reviewed(sql, day);
      expect(insights(sql)?.matchup).toBeNull();
      expect(version(sql)).toBe(0);
      enable(sql);
      const current = version(sql);
      expect(current).not.toBe(0);
      const unchanged = () => {
        expect(
          readProjection(sql, "t", "next", true, true)?.signals ?? null,
        ).toBeNull();
        expect(rankingVersion(sql)).toBe(0);
        expect(ensureRoster(sql, "next", "test", now)).toEqual(baseline);
        expect(insights(sql)?.alternative).toBeNull();
      };
      unchanged();
      expect(
        insights(sql)?.lines?.some((l) => l.outlet || l.attack || l.sharedIce),
      ).toBe(false);
      expect(insights(sql)).toMatchObject({
        evidenceVersion: current,
        matchup: {
          pressure: "two",
          games: 3,
          attempts: 12,
          unclear: 0,
          reviewedOnly: true,
        },
        alternative: null,
      });
      for (const change of [
        [
          "UPDATE hone_numbers SET disputed=1 WHERE job='review-24' AND person_id='t-d'",
          "UPDATE hone_numbers SET disputed=0",
        ],
        [
          "UPDATE hone_numbers SET goalie=1 WHERE person_id='t-d'",
          "UPDATE hone_numbers SET goalie=0",
        ],
        [
          "UPDATE games SET status='scheduled' WHERE id='review-32'",
          "UPDATE games SET status='final' WHERE id='review-32'",
        ],
        [
          "UPDATE games SET kind='scrimmage' WHERE id='review-24'",
          "UPDATE games SET kind='game' WHERE id='review-24'",
        ],
        [
          "UPDATE games SET starts_at=ends_at WHERE id='review-24'",
          "UPDATE games SET starts_at=ends_at-3600 WHERE id='review-24'",
        ],
        [
          "UPDATE hone_jobs SET active=0 WHERE id='review-28'",
          "UPDATE hone_jobs SET active=1",
        ],
        [
          "UPDATE hone_reads SET confidence=0.3 WHERE metric='press2'",
          "UPDATE hone_reads SET confidence=0.99",
        ],
        [
          "UPDATE games SET opponent='Other' WHERE id='next'",
          "UPDATE games SET opponent='Wolves' WHERE id='next'",
        ],
        [
          "UPDATE games SET opponent='Other' WHERE id='review-28'",
          "UPDATE games SET opponent='Wolves' WHERE id='review-28'",
        ],
        [
          "UPDATE games SET home=0 WHERE id='review-32'",
          "UPDATE games SET home=NULL WHERE id='review-32'",
        ],
        [
          "UPDATE hone_jobs SET starts_at=starts_at+25*86400 WHERE id='review-24'",
          "UPDATE hone_jobs SET starts_at=starts_at-25*86400 WHERE id='review-24'",
        ],
        [
          "UPDATE games SET ends_at=ends_at+25*86400 WHERE id='review-24'",
          "UPDATE games SET ends_at=ends_at-25*86400 WHERE id='review-24'",
        ],
        [
          "INSERT INTO lineup_excluded VALUES('t-d',0,0)",
          "DELETE FROM lineup_excluded WHERE person_id='t-d'",
        ],
      ] as const) {
        sql.exec(change[0]);
        expect(insights(sql)?.matchup, change[0]).toBeNull();
        expect(version(sql), change[0]).not.toBe(current);
        unchanged();
        sql.exec(change[1]);
        expect(version(sql)).toBe(current);
      }
      sql.exec("UPDATE hone_jobs SET revision=revision+1 WHERE id='review-24'");
      expect(version(sql)).not.toBe(current);
      unchanged();
      sql.exec("UPDATE team_hone SET plus_enabled=0");
      expect(insights(sql)?.matchup).toBeNull();
      expect(version(sql)).toBe(0);
    }));
  it("requires a comparable role and a complete census even when the source covers the full game", () =>
    run((sql) => {
      setup(sql);
      enable(sql);
      for (const day of [24, 28, 32]) reviewed(sql, day);
      sql.exec("UPDATE games SET home=1,season_ref='s',opponent_ref='visitor'");
      sql.exec(
        "UPDATE hone_jobs SET away_ref=?,ends_at=starts_at+3600",
        JSON.stringify(["p", "l", "s", "visitor"]),
      );
      sql.exec(
        "UPDATE rosters SET published_slots=? WHERE state='published'",
        JSON.stringify(seats),
      );
      const events = Array.from({ length: 4 }, (_, i) => ({
        event: `exit-${i}`,
        metric: "press2",
        side: "home",
        result: "met",
      }));
      const observations = ["support", "retrieval"].flatMap((metric, index) =>
        [index + 1, 3].flatMap((number) =>
          Array.from({ length: 6 }, (_, i) => ({
            event: `${metric}-${number}-${i}`,
            side: "home",
            metric,
            number,
            role: "F",
            confirmed: true,
            result: number === 3 ? "miss" : "met",
          })),
        ),
      );
      const measure = (complete: boolean) =>
        sql.exec(
          "UPDATE hone_jobs SET coverage=?",
          JSON.stringify({
            mode: "full",
            complete,
            approved: true,
            sample: "census",
            rubric: "v1",
            strength: "5v5",
            events: [...events, ...observations],
          }),
        );
      const projection = (positional = true) =>
        readProjection(sql, "t", "next", positional, true)?.signals ?? null;
      measure(false);
      expect(projection()).toBeNull();
      const prior = rankingVersion(sql);
      measure(true);
      expect(projection()).toMatchObject({
        games: 3,
        attempts: 12,
        pressure: "two",
        roles: { F: { support: ["t-d"], retrieval: ["t-b"], finish: [] } },
      });
      expect(projection(false)).toBeNull();
      expect(rankingVersion(sql)).not.toBe(prior);
      sql.exec("UPDATE games SET opponent='Other' WHERE id='next'");
      expect(projection()).toBeNull();
      expect(rankingVersion(sql)).toBe(prior);
    }));
  it("abstains when one game dominates or unclear exits defeat coverage", () =>
    run((sql) => {
      setup(sql);
      enable(sql);
      ensureRoster(sql, "next", "test", now);
      const original = readRoster(sql, "next");
      const noChange = () => {
        expect(insights(sql)).toMatchObject({
          matchup: null,
          alternative: null,
        });
        expect(rankingVersion(sql)).toBe(0);
        expect(ensureRoster(sql, "next", "test", now)).toEqual(original);
      };
      for (const day of [24, 28, 32]) reviewed(sql, day);
      const extra = (day: number, count: number, observed: number | null) => {
        for (let i = 0; i < count; i++) {
          const job = `review-${day}`,
            clip = `${job}-extra-${observed}-${i}`,
            start = 100 + i * 10;
          sql.exec(
            `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
             VALUES(?,?,?,'rink',?,?,?,90,?)`,
            clip,
            job,
            clip,
            start,
            start + 9,
            start + 4,
            now + 86400,
          );
          sql.exec(
            `INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at)
             VALUES(?,'home','press2',?,0.99,1,?)`,
            clip,
            observed,
            start + 4,
          );
        }
      };
      sql.exec(
        "DELETE FROM hone_reads WHERE metric='press2' AND clip NOT LIKE 'review-24-%' AND at>4",
      );
      sql.exec(
        "UPDATE hone_reads SET metric='press1' WHERE metric='press2' AND clip NOT LIKE 'review-24-%'",
      );
      extra(24, 6, 1);
      noChange();
      sql.exec("DELETE FROM hone_reads WHERE metric IN ('press1','press2')");
      sql.exec(
        "INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at) SELECT id,'home','press2',1,0.99,1,at FROM hone_clips WHERE id NOT LIKE '%extra%'",
      );
      for (const day of [24, 28, 32]) extra(day, 8, null);
      noChange();
    }));
  it("keys reviewed overlap history to the scheduled start even after a reschedule", () =>
    run((sql) => {
      setup(sql);
      enable(sql);
      for (const day of [3, 6]) {
        const id = `film-${day}`;
        seedGame(sql, "t", id, day, {});
        sql.exec("UPDATE games SET result='W' WHERE id=?", id);
        for (const number of [1, 2])
          sql.exec(
            "INSERT INTO game_film VALUES(?,?,?)",
            id,
            number === 1 ? "t-a" : "t-b",
            JSON.stringify({
              role: "skater",
              number,
              seconds: 500,
              partners: [{ number: 3 - number, seconds: 400 }],
            }),
          );
      }
      const key = version(sql);
      expect(key).not.toBe(0);
      const evidence = pairsFor(sql, "t", ["t-a", "t-b"])(
        "next",
        true,
        "smartmatch",
      );
      expect(evidence.pairs?.["F:t-a|t-b"]).toBeGreaterThan(0);
      expect(evidence.historicalPairs).toEqual({});
      expect(insights(sql)?.highlights).toEqual([]);
      const shared = () => insights(sql)?.lines?.filter((l) => l.sharedIce);
      expect(shared()).toEqual([expect.objectContaining({ slot: "L1W1" })]);
      sql.exec("UPDATE team_hone SET plus_granted=0 WHERE team_id='t'");
      expect(shared()).toEqual([]);
      sql.exec("UPDATE team_hone SET plus_granted=1 WHERE team_id='t'");
      sql.exec("UPDATE availability SET timing='early' WHERE person_id='t-a'");
      sql.exec(
        "UPDATE availability SET timing='late',running_late_minutes=30 WHERE person_id='t-b'",
      );
      expect(
        pairsFor(sql, "t", ["t-a", "t-b"])("next", true, "smartmatch").pairs,
      ).toBeNull();
      expect(shared()).toEqual([]);
      sql.exec(
        "UPDATE availability SET timing='on_time',running_late_minutes=NULL",
      );
      sql.exec(
        "UPDATE games SET starts_at=starts_at-8*86400,ends_at=ends_at-8*86400 WHERE id='next'",
      );
      expect(rankingVersion(sql)).toBe(0);
      expect(version(sql)).not.toBe(key);
      sql.exec(
        "UPDATE games SET starts_at=starts_at+8*86400,ends_at=ends_at+8*86400 WHERE id='next'",
      );
      expect(version(sql)).toBe(key);
    }));
  it("applies team source preferences to the draft version and survives a restart without touching the stored model", async () => {
    const key = await run((sql) => {
      setup(sql);
      enable(sql);
      for (const day of [20, 24, 28]) official(sql, day);
      for (const day of [30, 34, 38]) reviewed(sql, day);
      recompute(sql, "t", now);
      const pairs = pairsFor(sql, "t");
      const original = version(sql);
      chooseFactors(sql, "t", "admin", now, 0, ["matchup"]);
      expect(version(sql)).not.toBe(original);
      expect(insights(sql)?.matchup).toBeNull();
      chooseFactors(sql, "t", "admin", now, 1, factorKeys);
      expect(insights(sql)).toMatchObject({
        alternative: null,
        matchup: null,
        highlights: [],
        tradeoffs: [],
      });
      expect(
        insights(sql)?.lines?.some(
          (l) =>
            l.mixed ||
            l.scoring ||
            l.sharedIce ||
            l.familiar ||
            l.outlet ||
            l.attack,
        ),
      ).toBe(false);
      expect(pairsFor(sql, "t")).toEqual(pairs);
      return version(sql);
    });
    await evictDurableObject(workshop());
    await run((sql) => {
      expect(version(sql)).toBe(key);
      expect(insights(sql)?.alternative).toBeNull();
      expect(readRoster(sql, "next")?.publishedSlots).toBeNull();
    });
  });
});
