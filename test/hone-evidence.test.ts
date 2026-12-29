import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { emptyUsage } from "../src/team/coaching/budget-pricing";
import {
  clipLocation,
  evidence,
  reviewEvidence,
  saveEvidence,
  scoutVideos,
} from "../src/team/coaching/evidence";
import { groupFindings } from "../src/team/coaching/reads";
import { replayLocation } from "../src/team/coaching/replays";
import { matchupAdvisory, matchupSignals } from "../src/team/coaching/signals";
import type { Still } from "../src/team/coaching/stills";
import { initPlayKinds } from "../src/team/coaching/storage";
import {
  type Finding,
  type Metric,
  type Side,
  teaching,
} from "../src/team/coaching/topics";
import type { Read, ReviewedClip } from "../src/team/coaching/video-api";
import { honeView } from "../src/team/coaching/view";
import { teamModule } from "../src/team/module";
import { guildId, userId, workshop } from "./helpers";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { seedDivision } from "./strength-fixture";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());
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
  if (own && skatersOnly) {
    sql.exec("UPDATE hone_numbers SET color=14 WHERE job=? AND goalie=0", id);
    clips = clips.map((c) => ({
      ...c,
      reads: c.reads.map((r) => ({ ...r, sweater: 14 })),
      samples: c.samples?.map((s) => ({ ...s, sweater: 14 })),
    }));
    sql.exec(
      "UPDATE hone_jobs SET request=? WHERE id=?",
      JSON.stringify({
        assignment: {
          numbers: [
            { number: 85, color: 14, goalie: false },
            { number: 71, color: 14, goalie: false },
          ],
        },
      }),
      id,
    );
  }
  return deliver(sql, id, clips, own, skatersOnly);
}
function deliver(
  sql: SqlStorage,
  id: string,
  clips: ReviewedClip[],
  own = true,
  skatersOnly = false,
  side: Side = "home",
) {
  return saveEvidence(
    sql,
    {
      job: id,
      maxClips: 20,
      side: own ? side : null,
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

const places = (sql: SqlStorage) =>
  sql
    .exec(
      "SELECT metric,side,kind,playoff,role FROM hone_reads ORDER BY metric,side",
    )
    .toArray()
    .map((r) => Object.values(r).join(" "));

it.each([
  [
    "playoff",
    { "t-a": "L1LW", "t-b": "P1LD" },
    [
      "goalieSet home game 1 goalie",
      "onTime home game 1 unknown",
      "press1 home game 1 defense",
      "press2 away game 1 unknown",
      "press2 home game 1 forward",
    ],
  ],
  // A place without a position, and a player left out of the lineup.
  [
    "game",
    { "t-a": "L1S1" },
    [
      "goalieSet home game 0 goalie",
      "onTime home game 0 unknown",
      "press1 home game 0 unknown",
      "press2 away game 0 unknown",
      "press2 home game 0 unknown",
    ],
  ],
  // Nobody was matched to a sweater.
  [
    "scrimmage",
    {},
    [
      "goalieSet home scrimmage 0 goalie",
      "onTime home scrimmage 0 unknown",
      "press1 home scrimmage 0 unknown",
      "press2 away scrimmage 0 unknown",
      "press2 home scrimmage 0 unknown",
    ],
  ],
  [
    "practice",
    {},
    [
      "goalieSet home practice 0 goalie",
      "onTime home practice 0 unknown",
      "press1 home practice 0 unknown",
      "press2 away practice 0 unknown",
      "press2 home practice 0 unknown",
    ],
  ],
])(
  "marks every play of a %s with its kind and the place announced for it",
  (kind, slots, expected) =>
    run((sql) => {
      const clips = [
        clip(5, [
          read("press2"),
          read("press1", { number: 71 }),
          read("onTime", { number: null }),
          read("goalieSet", { number: 99, unit: undefined }),
          read("press2", { number: null, unit: undefined }, "away"),
        ]),
      ];
      if (kind === "scrimmage" || kind === "practice")
        for (const r of clips[0]?.reads ?? [])
          Object.assign(r, { number: null, unit: undefined });
      session(sql, "game", clips);
      sql.exec("UPDATE hone_jobs SET kind=? WHERE id='game'", kind);
      sql.exec(
        `INSERT INTO rosters(game_id,state,published_slots,updated_at) VALUES('game','published',?1,1)
       ON CONFLICT(game_id) DO UPDATE SET state='published',published_slots=?1`,
        JSON.stringify(
          Object.entries(slots).map(([personId, slot]) => ({ personId, slot })),
        ),
      );
      sql.exec("DELETE FROM hone_clips");
      deliver(sql, "game", clips);
      expect(places(sql)).toEqual(expected);
      // A later change of lines leaves the play as it was.
      sql.exec("UPDATE rosters SET published_slots='[]'");
      expect(places(sql)).toEqual(expected);
      // Plays from before keep only what is certain.
      for (const column of ["kind", "playoff", "role"])
        sql.exec(`ALTER TABLE hone_reads DROP COLUMN ${column}`);
      initPlayKinds(sql);
      initPlayKinds(sql);
      expect(places(sql)).toEqual(
        expected.map((row) => row.replace(/forward|defense/, "unknown")),
      );
    }),
);

it("keeps no place of a player who asked to be forgotten", () =>
  run((sql) => {
    const clips = [
      clip(5, [
        read("press2"),
        read("press1", { number: 71 }),
        read("goalieSet", { number: 99, unit: undefined }),
        read("steer", { number: null, unit: undefined }),
      ]),
    ];
    session(sql, "game", clips);
    sql.exec(
      `INSERT INTO rosters(game_id,state,published_slots,updated_at) VALUES('game','published',?1,1)
       ON CONFLICT(game_id) DO UPDATE SET state='published',published_slots=?1`,
      JSON.stringify([
        { personId: "t-a", slot: "L1LW" },
        { personId: "t-b", slot: "P1LD" },
      ]),
    );
    // A skater and a goalie.
    sql.exec(
      `INSERT INTO lineup_excluded(person_id,at)
       SELECT DISTINCT person_id,1 FROM hone_numbers WHERE job='game' AND number IN (85,99)`,
    );
    sql.exec("DELETE FROM hone_clips");
    deliver(sql, "game", clips);
    expect(places(sql)).toEqual([
      "goalieSet home game 0 unknown",
      "press1 home game 0 defense",
      "press2 home game 0 unknown",
      "steer home game 0 goalie",
    ]);
    // A clip with a disputed sweater is not kept at all.
    sql.exec(
      "UPDATE hone_numbers SET disputed=1 WHERE job='game' AND number=85",
    );
    sql.exec("DELETE FROM hone_clips");
    deliver(sql, "game", clips);
    expect(places(sql)).toEqual([]);
  }));

it("keeps the pictures of a clip only when they fit it", () =>
  run((sql) => {
    const cut = (at: number, stills: Still[]) => ({
      ...clip(at, [read("press2")]),
      stills,
    });
    session(sql, "game", [
      cut(5, [[5, "s", 0, 900]]),
      // Before its start, larger than a small picture may be, and one over the other.
      cut(50, [[1, "s", 0, 900]]),
      cut(90, [[90, "s", 0, 900_000]]),
      cut(130, [
        [130, "s", 0, 900],
        [130, "l", 10, 900],
      ]),
    ]);
    expect(
      sql
        .exec<{ start: number; stills: string | null }>(
          "SELECT start,stills FROM hone_clips WHERE job='game' ORDER BY start",
        )
        .toArray(),
    ).toEqual([
      { start: 5, stills: '[[5,"s",0,900]]' },
      { start: 50, stills: null },
      { start: 90, stills: null },
      { start: 130, stills: null },
    ]);
  }));

describe("group coaching across camera angles", () => {
  const timing = ["none", "before", "after"] as const;
  const times = (f?: Finding) => f?.games[0]?.clips.map((c) => c.at);
  const all = [5, 9, 13, 19, 23];
  const safe = [5, 23];
  const anonymous = { number: null, unit: undefined };
  const rink = (i: number) =>
    clip(i, [read("press2", anonymous), read("scout0", anonymous, "away")]);
  const challenge = (sql: SqlStorage) =>
    sql.exec(
      "UPDATE hone_numbers SET disputed=1 WHERE job='game' AND number=99",
    );

  // The goalie camera covers [10,19). The rink cuts at 5 and 15 show
  // the reviewed lead-in and recovery but neither shows the decision at 14.
  // Only the cuts ending at 10 and starting at 19 are disjoint.
  function angles(sql: SqlStorage, dispute: (typeof timing)[number]) {
    session(sql, "game", []);
    if (dispute === "before") challenge(sql);
    deliver(sql, "game", [
      ...[1, 5, 9, 15, 19].map(rink),
      {
        ...clip(10, [
          read("goalieSet", {
            number: 99,
            unit: undefined,
            sequence: { before: 12.25, after: 17.25 },
          }),
        ]),
        angle: "goalie",
      },
    ]);
    if (dispute === "after") challenge(sql);
    sql.exec(
      `UPDATE hone_jobs SET ends_at=starts_at+3600, coverage='{"replay":{"parts":1,"mapped":true}}' WHERE id='game'`,
    );
  }

  it.each(timing)(
    "uses only disjoint rink decisions for group counts, examples and saved cues (dispute timing %s)",
    (dispute) =>
      run((sql) => {
        angles(sql, dispute);
        const decisions = (person: string, staff = false) => {
          const { report, recall } = reviewEvidence(
            sql,
            "t",
            now,
            person,
            staff,
            rival,
          );
          const group = groupFindings(report);
          const saved = recall?.("team", "press2");
          return {
            group: group.map((f) => [f.key, f.hits, f.seen, times(f)]),
            saved: [saved?.hits, saved?.seen, times(saved)],
          };
        };
        const expected = {
          group: [["press2", 2, 2, safe]],
          saved: [2, 2, safe],
        };
        expect({
          teammate: decisions("t-b"),
          goalie: decisions("t-c"),
          staff: decisions("t-a", true),
        }).toEqual({ teammate: expected, goalie: expected, staff: expected });
      }),
  );

  it("offers unassigned rink reads for team goalie practice and scouts the opposing goalie anonymously", () =>
    run((sql) => {
      session(sql, "rink", [
        clip(5, [
          read("postSeal", anonymous),
          read("scout16", anonymous, "away"),
        ]),
        clip(22, [read("steer", { number: 99, unit: undefined })]),
      ]);
      const { report: team, recall } = reviewEvidence(
        sql,
        "t",
        now,
        "t-a",
        false,
        rival,
      );
      expect(team.team.map((f) => f.key)).toEqual(["postSeal"]);
      expect(recall?.("team", "postSeal")?.seen).toBe(1);
      expect(recall?.("team", "steer")).toBeUndefined();
      expect(team.scouts[0]?.findings[0]?.key).toBe("scout16");
      expect(team.personal).toEqual([]);
      expect(report(sql, false, "t-c").personal.map((f) => f.key)).toEqual([
        "steer",
      ]);
    }));
  it("counts one decision on the game clock across independently reviewed cameras", () =>
    run((sql) => {
      const shot = (i: number) =>
        clip(i, [read("goalieSet", { number: 99, unit: undefined })]);
      session(sql, "primary", [shot(1), shot(6)]);
      session(sql, "second", [{ ...shot(2), angle: "goalie", score: 99 }]);
      sql.exec("UPDATE hone_jobs SET game_id='primary' WHERE id='second'");
      for (const staff of [true, false]) {
        const e = report(sql, staff, "t-c");
        const f = staff ? e.players[0]?.findings[0] : e.personal[0];
        expect(f).toMatchObject({ key: "goalieSet", seen: 2, hits: 2 });
        expect(f?.games[0]?.clips.map((c) => c.angle)).toEqual([
          "goalie",
          "rink",
        ]);
        expect(e.team).toEqual([]);
      }
      sql.exec("UPDATE hone_clips SET score=78 WHERE job='second'");
      for (const staff of [true, false]) {
        const e = report(sql, staff, "t-c");
        const f = staff ? e.players[0]?.findings[0] : e.personal[0];
        expect(f).toMatchObject({ key: "goalieSet", seen: 2, hits: 2 });
        expect(
          f?.games[0]?.clips.find((c) => c.angle === "goalie")?.net,
        ).toEqual({ start: 2, end: 11 });
        expect(e.team).toEqual([]);
      }
      expect(JSON.stringify(report(sql, false, "t-a"))).not.toContain('"net":');
      sql.exec(
        "UPDATE hone_numbers SET disputed=1 WHERE job='second' AND number=99",
      );
      expect(
        report(sql, false, "t-c").personal[0]?.games[0]?.clips.map(
          (c) => c.angle,
        ),
      ).toEqual(["rink", "rink"]);
    }));

  it("deduplicates a near-simultaneous decision using the corrected camera clock", () =>
    run((sql) => {
      const shot = (i: number) =>
        clip(i, [read("goalieSet", { number: 99, unit: undefined })]);
      session(sql, "primary", [shot(1)]);
      session(sql, "second", [{ ...shot(3), angle: "goalie", score: 99 }]);
      sql.exec(
        "UPDATE hone_jobs SET game_id='primary', request=json_object('goalieCamera','player','cameraSyncMs',-250) WHERE id='second'",
      );
      const review = report(sql, false, "t-c").personal[0];
      expect(review).toMatchObject({ hits: 1, seen: 1 });
      expect(review?.games[0]?.clips[0]).toMatchObject({
        at: 6.75,
        net: { start: 2.75, end: 11.75 },
      });
      sql.exec(
        "UPDATE hone_jobs SET request=json_set(request,'$.cameraSyncMs',0) WHERE id='second'",
      );
      expect(report(sql, false, "t-c").personal[0]).toMatchObject({
        hits: 2,
        seen: 2,
      });
    }));

  it("preserves the goalie's own review and staff access until dispute", () =>
    run((sql) => {
      angles(sql, "none");
      const goalie = report(sql, false, "t-c");
      const staff = report(sql, true);
      const marker = goalie.personal[0]?.games[0]?.clips[0];
      expect(marker).toMatchObject({
        angle: "goalie",
        at: 14,
        sequence: { before: 12.25, after: 17.25 },
      });
      expect(staff.players).toEqual([{ id: "t-c", findings: goalie.personal }]);
      expect(report(sql, false, "t-b").personal).toEqual([]);
      const original = (person: string, coach = false) =>
        clipLocation(sql, "t", now, person, coach, rival, marker?.id ?? "");
      expect(original("t-c")?.source).toBe("clip-10");
      expect(original("t-a", true)?.source).toBe("clip-10");
      expect(original("t-b")).toBeNull();
      challenge(sql);
      expect(original("t-c")).toBeNull();
      expect(original("t-a", true)).toBeNull();
      expect(report(sql, false, "t-c").personal).toEqual([]);
      expect(report(sql, true).players).toEqual([]);
    }));

  it.each(timing)(
    "checks team, opponent, clip and replay access on the whole camera window (dispute timing %s)",
    (dispute) =>
      run((sql) => {
        angles(sql, dispute);
        // Check even retained IDs that a particular view no longer lists.
        const stored = sql
          .exec<{ id: string; at: number }>(
            "SELECT id,at FROM hone_clips WHERE angle='rink' ORDER BY at",
          )
          .toArray();
        const access = (person: string, staff = false) => {
          const view = report(sql, staff, person);
          const allowed = (replay: boolean) =>
            stored
              .filter((c) =>
                clipLocation(sql, "t", now, person, staff, rival, c.id, replay),
              )
              .map((c) => c.at);
          return {
            team: times(view.team[0]),
            opponent: times(view.scouts[0]?.findings[0]),
            clip: allowed(false),
            replay: allowed(true),
          };
        };
        const granted = (at: number[]) => ({
          team: at,
          opponent: at,
          clip: at,
          replay: at,
        });
        // A pre-delivery correction can discard unsafe cuts at ingestion.
        if (dispute !== "before")
          expect(access("t-a", true)).toEqual(granted(all));
        expect({ goalie: access("t-c"), teammate: access("t-b") }).toEqual({
          goalie: granted(dispute === "none" ? all : safe),
          teammate: granted(safe),
        });
      }),
  );

  it("keeps group lesson jumps on the safe game even at identical recording times", () =>
    run((sql) => {
      session(sql, "overlap", [
        clip(10, [read("touch", { unit: undefined })]),
        rink(9),
      ]);
      session(sql, "safe", [rink(9)], true, 4);
      const jumps = (personId: string, staff: boolean) => {
        const view = honeView(sql, {
          guildId,
          userId,
          teamId: "t",
          personId,
          staff,
          admin: false,
          review: false,
          now,
        });
        const games = (source: "team" | "opponent") =>
          view.learning?.cards
            .find((c) => c.source === source)
            ?.samples.flatMap((s) => (s.jump ? [s.game] : []));
        return { team: games("team"), opponent: games("opponent") };
      };
      const expected = { team: ["safe"], opponent: ["safe"] };
      expect({
        staff: jumps("t-b", true),
        skater: jumps("t-a", false),
        teammate: jumps("t-b", false),
      }).toEqual({ staff: expected, skater: expected, teammate: expected });
    }));
});

describe("Hone+ reviewed observations", () => {
  it("keeps source times per decision in a skater scrimmage without identifying a player", () =>
    run((sql) => {
      const first = { before: 0, after: 2.1375 };
      const second = { before: 6.1, after: 8.999 };
      const anonymous = { number: undefined, unit: undefined };
      session(
        sql,
        "skate",
        [
          clip(0, [
            read("touch", { ...anonymous, at: 2.1, sequence: first }),
            read("finish", {
              ...anonymous,
              at: 7.21,
              sequence: second,
              observed: false,
              confidence: 0.8,
            }),
            read("change", anonymous),
          ]),
        ],
        true,
        1,
        true,
      );
      sql.exec(
        `UPDATE hone_jobs SET ends_at=starts_at+3600, coverage='{"replay":{"parts":1,"mapped":true}}'`,
      );
      const staff = {
        guildId,
        userId,
        teamId: "t",
        staff: true,
        admin: false,
        review: false,
        now,
      };
      const panel = honeView(sql, staff);
      const marker = (key: Metric) =>
        panel.evidence?.team.find((f) => f.key === key)?.games[0]?.clips[0];
      const shared = {
        id: expect.any(String),
        reel: "game-skate",
        replay: { start: 0, end: 9 },
        angle: "rink",
        score: 86,
      };
      expect(marker("touch")).toStrictEqual({
        ...shared,
        rate: `play:${marker("touch")?.id}.us.touch`,
        at: 2.1,
        matched: true,
        sequence: first,
      });
      expect(marker("finish")).toStrictEqual({
        ...shared,
        rate: `play:${marker("finish")?.id}.us.finish`,
        at: 7.21,
        matched: false,
        sequence: second,
      });
      expect(marker("change")).toStrictEqual({
        ...shared,
        rate: `play:${marker("change")?.id}.us.change`,
        at: 4,
        matched: true,
      });
      expect(panel.evidence?.personal).toEqual([]);
      expect(panel.evidence?.players).toEqual([]);
      expect(panel.replays?.[0]?.id).toBe(shared.reel);
      const id = marker("touch")?.id ?? "";
      expect(replayLocation(sql, staff, id, () => rival)?.seconds).toBe(3600);
      const player = { ...staff, staff: false, personId: "t-a" };
      expect(honeView(sql, player).evidence?.team).toEqual([]);
      expect(replayLocation(sql, player, id, () => rival)).toBeUndefined();
    }));

  it("omits malformed pairs while counting and retaining each ordinary read", () =>
    run((sql) => {
      const invalid: ((at: number) => unknown)[] = [
        (at) => ({ before: false, after: at + 1 }),
        () => null,
        () => "before",
        (at) => [at - 1, at + 1],
        (at) => ({ before: at - 1 }),
        (at) => ({ after: at + 1 }),
        (at) => ({ before: at - 1, after: at + 1, source: "private" }),
        (at) => ({ before: String(at - 1), after: at + 1 }),
        (at) => ({ before: at - 1, after: String(at + 1) }),
        (at) => ({ before: NaN, after: at + 1 }),
        (at) => ({ before: at - 1, after: Infinity }),
        (at) => ({ before: at - 4.01, after: at + 1 }),
        (at) => ({ before: at, after: at + 1 }),
        (at) => ({ before: at + 1, after: at + 2 }),
        (at) => ({ before: at - 1, after: at }),
        (at) => ({ before: at - 2, after: at - 1 }),
        (at) => ({ before: at - 1, after: at + 5 }),
        (at) => ({ before: at - 1, after: at + 5.01 }),
      ];
      session(
        sql,
        "bad-context",
        invalid.map((make, i) => {
          const sequence = make(i * 10 + 4) as Read["sequence"];
          return clip(i * 10, [read("touch", { sequence })]);
        }),
      );
      const finding = report(sql).personal[0];
      expect(finding?.seen).toBe(invalid.length);
      expect(finding?.games[0]?.clips).toHaveLength(invalid.length);
      for (const marker of finding?.games[0]?.clips ?? [])
        expect(marker).not.toHaveProperty("sequence");
      expect(
        sql
          .exec(
            "SELECT 1 FROM hone_reads WHERE before_at IS NOT NULL OR after_at IS NOT NULL",
          )
          .toArray(),
      ).toEqual([]);
    }));

  it("never promotes uncertain, duplicate, off-clock or suppressed reads with context", () =>
    run((sql) => {
      const timed = (start: number, patch: Partial<Read>) =>
        clip(start, [
          read("touch", {
            sequence: { before: start + 2, after: start + 6 },
            ...patch,
          }),
        ]);
      session(sql, "suppressed", [
        clip(0, [read("touch")]),
        timed(1, {}),
        timed(10, { observed: null }),
        timed(20, { confidence: 0.79 }),
        timed(30, { sideConfidence: 0.89 }),
        { ...timed(40, {}), score: 74 },
        timed(-3, {}),
      ]);
      expect(report(sql).personal[0]).toMatchObject({
        hits: 1,
        seen: 1,
        unclear: 2,
      });
      expect(
        sql
          .exec("SELECT at,before_at,after_at FROM hone_reads ORDER BY at")
          .toArray(),
      ).toEqual(
        [4, 14, 24].map((at) => ({ at, before_at: null, after_at: null })),
      );
    }));

  it.each([true, false])(
    "keeps the attributed decision and its original context when the anonymous read comes first = %s",
    (first) =>
      run((sql) => {
        const sequence = { before: 4.5, after: 7.5 };
        const named = clip(0, [read("touch", { at: 5.8, sequence })]);
        const anonymous = {
          ...clip(4, [
            read("touch", { at: 1.8, number: null, unit: undefined }),
            read("finish", { at: 7, number: 71, unit: undefined }),
          ]),
          score: first ? 98 : 78,
        };
        session(sql, "game", first ? [anonymous, named] : [named, anonymous]);
        const team = report(sql, true).team;
        expect(team.find((f) => f.key === "touch")).toMatchObject({
          hits: 1,
          seen: 1,
          games: [{ clips: [{ at: 5.8, score: 86, sequence }] }],
        });
        expect(report(sql).personal[0]?.seen).toBe(1);
        const other = report(sql, false, "t-b");
        expect(other.personal.map((f) => f.key)).toEqual(["finish"]);
        expect(
          other.team.find((f) => f.key === "touch")?.games[0]?.clips,
        ).toEqual([]);
        expect(sql.exec("SELECT count(*) n FROM hone_reads").one().n).toBe(2);
        sql.exec("UPDATE hone_numbers SET disputed=1 WHERE number=85");
        expect(report(sql, true).team.map((f) => f.key)).toEqual(["finish"]);
      }),
  );

  it("uses decision timestamps and a strict two-second window independent of receipt order", () =>
    run((sql) => {
      const anonymous = { number: undefined, unit: undefined };
      const at = (id: string, time: number, patch: Partial<Read> = {}) => ({
        ...clip(0, [read("touch", { at: time, ...patch })]),
        id,
      });
      const clips = [
        at("later", 0.5),
        at("z", 0.3),
        at("a", 0.3),
        at("near", 2.299999, anonymous),
        at("boundary", 2.3, anonymous),
        at("another", 0.2, { number: 71 }),
      ];
      session(sql, "forward", clips);
      session(sql, "reverse", [...clips].reverse());
      for (const job of ["forward", "reverse"])
        expect(
          sql
            .exec(
              "SELECT c.source,r.at,r.jersey FROM hone_clips c JOIN hone_reads r ON r.clip=c.id WHERE c.job=? ORDER BY r.at",
              job,
            )
            .toArray(),
        ).toEqual([
          { source: "another", at: 0.2, jersey: 71 },
          { source: "a", at: 0.3, jersey: 85 },
          { source: "boundary", at: 2.3, jersey: null },
        ]);
    }));

  it("keeps competitive #0 distinct from another skater and ignores unverified copies", () =>
    run((sql) => {
      session(sql, "zero", []);
      sql.exec("UPDATE hone_numbers SET number=0 WHERE number=85");
      const touch = (i: number, number: number, confidence: number) =>
        clip(i, [
          read("touch", {
            at: 6 - i,
            number,
            numberConfidence: confidence,
            unit: undefined,
          }),
        ]);
      deliver(sql, "zero", [
        { ...touch(0, 71, 0.91), score: 100 },
        touch(1, 0, 0.92),
        touch(2, 71, 0.99),
        { ...touch(3, 0, 0.99), score: 95 },
      ]);
      expect(
        sql
          .exec(
            "SELECT c.source,r.jersey FROM hone_clips c JOIN hone_reads r ON r.clip=c.id ORDER BY r.jersey",
          )
          .toArray(),
      ).toEqual([
        { source: "clip-3", jersey: 0 },
        { source: "clip-2", jersey: 71 },
      ]);
      expect(report(sql, true).team[0]?.seen).toBe(2);
      expect(report(sql).personal[0]?.seen).toBe(1);
      expect(report(sql, false, "t-b").personal[0]?.seen).toBe(1);
    }));

  it("does not expose a private decision via a second angle's surviving opponent read", () =>
    run((sql) => {
      const anonymous = { number: null, unit: undefined };
      session(sql, "game", [
        clip(0, [read("touch", { at: 5.8 })]),
        clip(4, [
          read("touch", { ...anonymous, at: 1.8 }),
          read("scout0", anonymous, "away"),
        ]),
        clip(20, [read("scout0", anonymous, "away")]),
      ]);
      const scout = (staff: boolean) =>
        report(sql, staff, "t-b").scouts[0]?.findings[0]?.games[0];
      expect(scout(true)).toMatchObject({
        seen: 2,
        clips: [{ at: 8 }, { at: 24 }],
      });
      const id = scout(true)?.clips[0]?.id ?? "";
      expect(clipLocation(sql, "t", now, "t-a", false, rival, id)?.source).toBe(
        "clip-4",
      );
      for (const disputed of [0, 1]) {
        sql.exec(
          "UPDATE hone_numbers SET disputed=? WHERE number=85",
          disputed,
        );
        expect(scout(false)).toMatchObject({ seen: 2, clips: [{ at: 24 }] });
        expect(clipLocation(sql, "t", now, "t-b", false, rival, id)).toBeNull();
      }
      expect(clipLocation(sql, "t", now, "t-a", false, rival, id)).toBeNull();
    }));

  it("keeps scout decisions grouped by side and metric through retention and storage", () =>
    run((sql) => {
      const best = { ...clip(0, [read("scout0", { number: 0 })]), score: 98 };
      const duplicate = clip(1, [read("scout0", { number: 12 })]);
      const other = clip(1, [read("scout0", {}, "away"), read("scout2")]);
      other.id = "other";
      const candidates = [duplicate, other, best];
      expect(scoutVideos(candidates, 3600)).toEqual([other, best]);
      session(sql, "scout", candidates, false);
      expect(
        sql
          .exec(
            "SELECT c.source,r.side,r.metric,r.jersey FROM hone_clips c JOIN hone_reads r ON r.clip=c.id ORDER BY c.source,r.side",
          )
          .toArray(),
      ).toEqual([
        { source: "clip-0", side: "home", metric: "scout0", jersey: null },
        { source: "other", side: "away", metric: "scout0", jersey: null },
        { source: "other", side: "home", metric: "scout2", jersey: null },
      ]);
    }));

  it("keeps marker context behind the whole clip's permissions, opt-out and expiry", () =>
    run((sql) => {
      const sequence = { before: 2, after: 6 };
      session(sql, "controlled", [
        clip(0, [
          read("touch", { sequence }),
          read("scout0", { sequence }, "away"),
        ]),
      ]);
      const current = report(sql);
      expect(current.personal[0]?.games[0]?.clips[0]?.sequence).toEqual(
        sequence,
      );
      expect(
        current.scouts[0]?.findings[0]?.games[0]?.clips[0]?.sequence,
      ).toEqual(sequence);
      const restricted = report(sql, false, "t-b");
      expect(restricted.team[0]?.games[0]?.clips).toEqual([]);
      expect(restricted.scouts[0]?.findings[0]?.games[0]?.clips).toEqual([]);
      const expiry = now + 30 * 86400;
      const staff = (at: number) =>
        evidence(sql, "t", at, undefined, true, rival);
      expect(staff(expiry - 1).team[0]?.games[0]?.clips[0]?.sequence).toEqual(
        sequence,
      );
      expect(staff(expiry).team[0]?.games[0]).toMatchObject({
        seen: 1,
        clips: [],
      });
      expect(JSON.stringify(staff(expiry))).not.toContain("sequence");
      sql.exec("UPDATE team_hone SET plus_enabled=0");
      expect(staff(now).team).toEqual([]);
      sql.exec("UPDATE team_hone SET plus_enabled=1");
      sql.exec("UPDATE hone_numbers SET disputed=1 WHERE number=85");
      expect(report(sql).personal).toEqual([]);
      expect(staff(now).scouts).toEqual([]);
      expect(staff(now).team).toEqual([]);
    }));

  it("migrates legacy reads and safely resumes a partially applied migration on restart", async () => {
    const migration = "team-0059-reviewed-frames";
    await run((sql) => {
      session(sql, "legacy", [clip(0, [read("touch")])]);
      sql.exec("ALTER TABLE hone_reads DROP COLUMN before_at");
      sql.exec("ALTER TABLE hone_reads DROP COLUMN after_at");
      sql.exec("DELETE FROM _migrations WHERE name=?", migration);
    });
    await evictDurableObject(workshop());
    await runInDurableObject(workshop(), (_, state) => {
      const { sql } = state.storage;
      expect(
        sql
          .exec("SELECT module FROM _migrations WHERE name=?", migration)
          .one(),
      ).toEqual({ module: "team" });
      expect(
        sql
          .exec(
            `SELECT name,type,"notnull" FROM pragma_table_info('hone_reads') WHERE name IN ('before_at','after_at') ORDER BY name`,
          )
          .toArray(),
      ).toEqual([
        { name: "after_at", type: "REAL", notnull: 0 },
        { name: "before_at", type: "REAL", notnull: 0 },
      ]);
      expect(
        sql.exec("SELECT before_at,after_at FROM hone_reads").one(),
      ).toEqual({ before_at: null, after_at: null });
      expect(report(sql).personal[0]?.games[0]?.clips[0]).not.toHaveProperty(
        "sequence",
      );
      sql.exec("UPDATE hone_reads SET before_at=1.25");
      sql.exec("ALTER TABLE hone_reads DROP COLUMN after_at");
      sql.exec("DELETE FROM _migrations WHERE name=?", migration);
    });
    await evictDurableObject(workshop());
    await runInDurableObject(workshop(), (_, state) => {
      const { sql } = state.storage;
      expect(
        sql.exec("SELECT before_at,after_at FROM hone_reads").one(),
      ).toEqual({ before_at: 1.25, after_at: null });
      const marker = () => report(sql).personal[0]?.games[0]?.clips[0];
      expect(marker()).not.toHaveProperty("sequence");
      for (const after of [4, 9, "invalid"]) {
        sql.exec("UPDATE hone_reads SET after_at=?", after);
        expect(marker()).not.toHaveProperty("sequence");
      }
      sql.exec("UPDATE hone_reads SET after_at=6.125");
      sql.exec("DELETE FROM _migrations WHERE name=?", migration);
    });
    await evictDurableObject(workshop());
    await runInDurableObject(workshop(), (_, state) => {
      expect(
        report(state.storage.sql).personal[0]?.games[0]?.clips[0]?.sequence,
      ).toEqual({ before: 1.25, after: 6.125 });
    });
  });

  it("preserves both scout and technique labels", () => {
    const labels = (key: Metric) => [teaching(key, true), teaching(key, false)];
    expect(labels("scout15")).toEqual(["Watch for", "Other look"]);
    expect(labels("touch")).toEqual(["Repeat", "Improve"]);
    expect(labels("goalieSet")).toEqual(["Repeat", "Improve"]);
  });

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
        clip(1, [
          read("touch", { number: null, unit: undefined }),
          read("scout0", {}, "away"),
        ]),
        clip(0, [
          read("touch", { unit: undefined }),
          read("scout0", {}, "away"),
        ]),
        clip(10, [
          read("touch", { number: 71, unit: [71, 85] }),
          read("scout0", {}, "away"),
        ]),
        clip(11, [read("touch", { number: null, unit: undefined })]),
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
          // A returned unassigned goalie makes its entire clip private.
          clip(0, [
            read("goalieSet", { number: 99 }),
            read("finish", { unit: undefined, number: undefined }),
          ]),
          clip(10, [read("touch", { numberConfidence: 0.5 })]),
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
  it("withholds session reports and clips when a legacy link lacks a confirmed sweater", () =>
    run((sql) => {
      session(
        sql,
        "old",
        [clip(0, [read("touch", { unit: undefined })])],
        true,
        1,
        true,
      );
      expect(report(sql).personal[0]?.key).toBe("touch");
      const link = { number: 85, goalie: false, color: 14 };
      for (const numbers of [
        [],
        [null],
        ["broken"],
        [{ ...link, color: undefined }],
        [link, link],
        [{ ...link, goalie: true }],
        [{ ...link, color: "14" }],
        [{ ...link, color: 0 }],
      ]) {
        sql.exec(
          "UPDATE hone_jobs SET request=? WHERE id='old'",
          JSON.stringify({ assignment: { numbers } }),
        );
        expect(report(sql).personal).toHaveLength(0);
        expect(report(sql, true).team).toHaveLength(0);
      }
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

describe("opponent evidence in the visible report", () => {
  const club = JSON.stringify(["p", "l", "s", "visitor"]);
  const us = JSON.stringify(["local", "t"]);
  const scout = (
    metric: Metric,
    observed: boolean | null = true,
    side: Side = "away",
  ) => read(metric, { observed, number: null, unit: undefined }, side);
  const meeting = (day: number) => ({
    id: `game-${day}`,
    title: "Wolves",
    at: now - day * 86400,
  });

  function direct(
    sql: SqlStorage,
    day: number,
    clips: ReviewedClip[],
    side: Side = "home",
  ) {
    const { id, at } = meeting(day);
    const job = `job-${day}`;
    const kind = side === "home" ? "game" : "playoff";
    seedGame(sql, "t", id, day, {});
    sql.exec(
      "UPDATE games SET source='league',season_ref='s',opponent_ref='visitor',home=?,kind=? WHERE id=?",
      Number(side === "home"),
      kind,
      id,
    );
    sql.exec(
      `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
        home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
       VALUES(?,'t',?,?,'own',?,'a','complete',0,0,?,?,?,?,?,?,?,'{}','{}',1)`,
      job,
      id,
      job,
      kind,
      at,
      at + 3600,
      side === "home" ? us : club,
      side === "home" ? club : us,
      side === "home" ? "Our team" : "Wolves",
      side === "home" ? "Wolves" : "Our team",
      side,
    );
    deliver(sql, job, clips, true, false, side);
  }

  it("ranks a repeated scout read above a one-off with two unclear dates, preserving own order and history", () =>
    run((sql) => {
      for (const day of [1, 2, 3]) {
        const one = day === 1;
        const clips = [
          clip(0, [
            scout("scout1", one ? true : null),
            read("touch", { observed: one ? false : null }),
          ]),
        ];
        if (day < 3)
          for (const i of [10, 20, 30, 40])
            clips.push(
              clip(i, [
                scout("scout4", i === 10),
                read("finish", { observed: i !== 10 }),
              ]),
            );
        session(sql, `day-${day}`, clips, true, day);
      }
      for (const staff of [false, true]) {
        const view = report(sql, staff);
        expect(view.team.map((f) => f.key)).toEqual(["touch", "finish"]);
        expect(
          view.scouts[0]?.findings.map(
            ({ key, hits, seen, unclear, games }) => [
              key,
              hits,
              seen,
              unclear,
              games.length,
            ],
          ),
        ).toEqual([
          ["scout4", 2, 8, 0, 2],
          ["scout1", 1, 1, 2, 3],
        ]);
      }
    }));

  it("shows a goalie tendency in the opponent preview without widening playback", () =>
    run((sql) => {
      session(sql, "opponent", [
        ...[0, 10, 20].map((i) =>
          clip(i, [scout("scout1"), scout("scout2"), scout("scout3")]),
        ),
        clip(40, [scout("scout16", false), scout("scout17")]),
      ]);
      for (const staff of [false, true]) {
        const findings = report(sql, staff).scouts[0]?.findings;
        expect(findings?.slice(0, 3).map((f) => f.key)).toEqual([
          "scout1",
          "scout2",
          "scout17",
        ]);
        const promoted = findings?.[2];
        expect(promoted?.hits).toBe(1);
        expect(promoted?.games[0]?.clips).toHaveLength(staff ? 1 : 0);
      }
    }));

  it.each([false, true])(
    "keeps a newly promoted topic outside its former film grant (staff %s)",
    (staff) =>
      run((sql) => {
        const limit = staff ? 10 : 3;
        for (const day of [1, 2, 3]) {
          const clips = [clip(0, [scout("scout0", day === 1 ? true : null)])];
          if (day < 3) {
            // These topics clear either cutoff. The last slot changes from
            // the one-off to the two-game observation when unclear dates drop.
            clips.push(
              clip(
                10,
                Array.from({ length: limit - 1 }, (_, i) =>
                  scout(`scout${i + 1}` as Metric),
                ),
              ),
            );
            for (const i of [20, 30, 40, 50])
              clips.push(clip(i, [scout("scout10", i === 20)]));
          }
          // A private cut on an established topic also creates a shared projection.
          if (day === 1) clips.push(clip(60, [read("touch"), scout("scout1")]));
          session(sql, `scope-${day}`, clips, true, day);
        }
        const id = sql
          .exec<{ id: string }>(
            "SELECT id FROM hone_clips WHERE job='scope-1' AND source='clip-20'",
          )
          .one().id;
        const side = report(sql, staff).scouts[0];
        const promoted = side?.findings.find((f) => f.key === "scout10");
        expect(promoted).toMatchObject({ hits: 2, seen: 8 });
        expect(clipLocation(sql, "t", now, "t-a", staff, rival, id)).toBeNull();
        expect(promoted?.games.flatMap((g) => g.clips)).toEqual([]);
        expect(
          side?.group
            ?.find((f) => f.key === "scout10")
            ?.games.flatMap((g) => g.clips),
        ).toEqual([]);
        expect(side?.findings[0]?.games[0]?.clips.map((c) => c.at)).toEqual([
          14, 64,
        ]);
        expect(side?.group?.[0]?.games[0]?.clips.map((c) => c.at)).toEqual([
          14,
        ]);
      }),
  );

  it("adds only the missing direct dates, including a classified miss and an away playoff", () =>
    run((sql) => {
      direct(sql, 1, [clip(0, [scout("scout1"), scout("scout4")])]);
      direct(sql, 3, [clip(0, [scout("scout1", false, "home")])], "away");
      direct(sql, 4, [clip(0, [scout("scout1", null)])]);
      const match = {
        id: club,
        name: "Wolves",
        findings: [],
        units: [],
        meetings: [meeting(1), meeting(3)],
      };
      expect(report(sql, true).matchups).toStrictEqual([match]);
      expect(evidence(sql, "t", now, "t-a", false, club).matchups).toEqual([]);
      direct(sql, 2, [
        clip(0, [
          scout("scout1"),
          read("touch", { number: null, unit: undefined }),
        ]),
      ]);
      const current = report(sql, true);
      expect(current.matchups).toStrictEqual([
        { ...match, findings: current.team },
      ]);
      expect(current.team[0]?.games.map((g) => g.id)).toEqual(["game-2"]);
      sql.exec("UPDATE hone_clips SET expires=0");
      expect(report(sql, true).matchups[0]?.meetings).toStrictEqual(
        match.meetings,
      );
      sql.exec("UPDATE team_hone SET plus_granted=0");
      expect(report(sql, true).matchups).toEqual([]);
    }));

  it("requires a confirmed club or league identity, even for identical names, times or team labels", () =>
    run((sql) => {
      const plays = [clip(0, [scout("scout4")])];
      session(sql, "manual", plays, true, 1);
      session(sql, "external", plays, false, 1);
      sql.exec(
        "UPDATE hone_jobs SET home_ref=?,home_name='Our team',away_ref=? WHERE id='external'",
        us,
        club,
      );
      expect(report(sql, true).scouts).toHaveLength(2);
      expect(report(sql, true).matchups).toEqual([]);
      sql.exec("UPDATE teams SET name='Wolves' WHERE id='u'");
      sql.exec("UPDATE games SET opponent_team_id='u' WHERE id='manual'");
      const local = JSON.stringify(["club", "u"]);
      sql.exec("UPDATE hone_jobs SET away_ref=? WHERE id='manual'", local);
      expect(report(sql, true).matchups).toStrictEqual([
        {
          id: local,
          name: "Wolves",
          findings: [],
          units: [],
          meetings: [{ ...meeting(1), id: "manual" }],
        },
      ]);
      sql.exec("UPDATE teams SET archived_at=1 WHERE id='u'");
      expect(report(sql, true).matchups).toEqual([]);
    }));

  it("withholds dates outside the visible metric and game limits, with no new film grants", () =>
    run((sql) => {
      direct(sql, 11, [clip(0, [scout("scout9")])]);
      direct(sql, 12, [clip(0, [scout("scout10")])]);
      const withheld = sql
        .exec<{ id: string }>("SELECT id FROM hone_clips")
        .toArray();
      for (let day = 1; day <= 10; day++)
        direct(sql, day, [
          clip(
            0,
            Array.from({ length: 10 }, (_, i) => scout(`scout${i}` as Metric)),
          ),
        ]);
      const view = report(sql, true);
      expect(view.scouts[0]?.findings).toHaveLength(10);
      for (const { id } of withheld)
        expect(
          clipLocation(sql, "t", now, undefined, true, club, id),
        ).toBeNull();
      expect(view.matchups[0]?.meetings).toStrictEqual(
        Array.from({ length: 10 }, (_, i) => meeting(i + 1)),
      );
    }));

  it.each([
    "UPDATE games SET home=0 WHERE id='game-1'",
    "UPDATE games SET opponent_ref='same-name' WHERE id='game-1'",
    "UPDATE games SET team_id='u' WHERE id='game-1'",
    "UPDATE games SET archived_at=1 WHERE id='game-1'",
    "UPDATE hone_jobs SET home_ref='u'",
    "UPDATE hone_jobs SET our_side=NULL",
    "UPDATE hone_jobs SET active=0",
    "UPDATE hone_jobs SET team_id='u'",
    "UPDATE hone_jobs SET state='failed'",
    "UPDATE hone_reads SET observed=NULL",
  ])("withdraws a meeting after %s", (change) =>
    run((sql) => {
      direct(sql, 1, [clip(0, [scout("scout2")])]);
      expect(report(sql, true).matchups).toHaveLength(1);
      sql.exec(change);
      expect(report(sql, true).matchups).toEqual([]);
    }),
  );

  it("excludes our own league identity, noncompetitive sessions and ambiguous game IDs", () =>
    run((sql) => {
      const clips = [clip(0, [scout("scout4")])];
      for (const day of [1, 2, 3, 4]) direct(sql, day, clips);
      sql.exec("UPDATE games SET opponent_ref='mine-t' WHERE id='game-1'");
      sql.exec(
        "UPDATE hone_jobs SET away_ref=? WHERE id='job-1'",
        JSON.stringify(["p", "l", "s", "mine-t"]),
      );
      for (const [i, kind] of ["practice", "scrimmage"].entries()) {
        sql.exec("UPDATE games SET kind=? WHERE id=?", kind, `game-${i + 2}`);
        sql.exec(
          "UPDATE hone_jobs SET kind=? WHERE id=?",
          kind,
          `job-${i + 2}`,
        );
      }
      // A standalone job's display ID can collide with a different scheduled game.
      session(sql, "game-4", clips, false, 4);
      sql.exec("UPDATE hone_jobs SET away_ref=? WHERE id='game-4'", club);
      expect(report(sql, true).scouts[0]?.findings[0]?.seen).toBe(2);
      expect(report(sql, true).matchups).toEqual([]);
    }));
});

describe("strength beside skating", () => {
  it("is staff's alone and needs the opponent's division", () =>
    run((sql) => {
      seedDivision(sql, ["p", "l", "s", "d"], ["A", "mine-t", "C", "D"]);
      const of = (ref: string, staff: boolean) =>
        evidence(
          sql,
          "t",
          now,
          "t-a",
          staff,
          JSON.stringify(["p", "l", "s", ref]),
        );
      expect(of("A", true).strength?.teams[0]?.lead?.word).toBe(
        "Stronger so far",
      );
      expect(of("A", true).strength?.ours?.rows.length).toBeGreaterThan(0);
      expect(of("A", false)).not.toHaveProperty("strength");
      sql.exec("UPDATE league_teams SET division='' WHERE league_team_ref='A'");
      expect(of("A", true).strength?.teams).toEqual([]);
    }));
});
