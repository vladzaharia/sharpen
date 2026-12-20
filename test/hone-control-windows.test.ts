import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { emptyUsage } from "../src/team/coaching/budget-pricing";
import { evidence, saveEvidence } from "../src/team/coaching/evidence";
import type { Finding, Metric, Side } from "../src/team/coaching/topics";
import type {
  ControlSample,
  Read,
  ReviewedClip,
} from "../src/team/coaching/video-api";
import { teamModule } from "../src/team/module";
import { guildId, nextId, userId, workshop } from "./helpers";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const now = Date.UTC(2030, 0, 15, 20) / 1000;
const rival = JSON.stringify(["name", "wolves"]);
const actor = { id: userId, name: "Skater", roles: [], permissions: "0" };
const db = (fn: (sql: SqlStorage) => void) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.transactionSync(() => fn(state.storage.sql)),
  );

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());
beforeEach(async () => {
  vi.setSystemTime(now * 1000);
  await workshop().bootstrap(guildId);
  await db((sql) => {
    seedTeam(sql, "t");
    seedTeam(sql, "u");
    sql.exec(
      "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES ('t',1,1,1),('u',1,1,1)",
    );
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,'t-a','[]')",
      userId,
    );
  });
});

function control(
  start: number,
  end: number,
  number = 0,
  sweater?: number,
): ControlSample {
  return { start, end, control: "home", number, visible: [number], sweater };
}
function clip(
  id: string,
  samples: ControlSample[],
  read: Partial<Read> = {},
  options: Partial<ReviewedClip> = {},
): ReviewedClip {
  return {
    id,
    angle: "rink",
    start: 0,
    end: 8,
    at: 4,
    score: 91,
    samples,
    reads: [
      {
        metric: "touch",
        side: "home",
        at: 4,
        observed: true,
        confidence: 0.8,
        sideConfidence: 0.9,
        number: 0,
        numberConfidence: 0.92,
        ...read,
      },
    ],
    ...options,
  };
}
type Kind = "game" | "playoff" | "scrimmage" | "practice";
function game(
  sql: SqlStorage,
  clips: ReviewedClip[],
  kind: Kind = "game",
  side: Side | null = "home",
  job = "cut",
) {
  const session = kind === "scrimmage" || kind === "practice";
  const home = side === "home";
  if (side && job === "cut") {
    seedGame(sql, "t", "date", 1, {});
    sql.exec(
      "UPDATE games SET kind=?,home=? WHERE id='date'",
      kind,
      Number(home),
    );
  }
  const links = !side
    ? []
    : session
      ? [
          { number: 0, goalie: false, color: 14 },
          { number: 0, goalie: false, color: 4 },
        ]
      : [
          { number: 0, goalie: false, color: 0 },
          { number: 27, goalie: false, color: 0 },
          { number: 31, goalie: true, color: 0 },
        ];
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
    home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
    VALUES(?1,'t',?2,?1,?3,?4,'owner','complete',?5,?5,?6,?6+3600,?7,?8,?9,?10,?11,?12,'{}',1,'{"replay":{"parts":2,"mapped":true}}')`,
    job,
    side ? "date" : null,
    side ? "own" : "medium",
    kind,
    now,
    now - 86400,
    !side ? "bears" : home ? "t" : rival,
    side === "away" ? "t" : rival,
    side === "away" ? "Wolves" : "Blue",
    side === "away" ? "Blue" : "Wolves",
    side,
    JSON.stringify({ assignment: { expectedSide: side, numbers: links } }),
  );
  for (const [i, link] of links.entries())
    sql.exec(
      "INSERT INTO hone_numbers(job,person_id,number,goalie,color) VALUES(?,?,?,?,?)",
      job,
      link.goalie ? "t-c" : i ? "t-b" : "t-a",
      link.number,
      Number(link.goalie),
      link.color,
    );
  saveEvidence(
    sql,
    {
      job,
      seconds: 3600,
      maxClips: 192,
      side,
      skatersOnly: kind === "scrimmage",
      practice: kind === "practice",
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
const report = (sql: SqlStorage, person = "t-a", staff = false) =>
  evidence(sql, "t", now, person, staff, rival);
const marker = (findings: Finding[], key: Metric = "touch") =>
  findings.find((f) => f.key === key)?.games[0]?.clips[0];

describe("Control at the reviewed frames", () => {
  it("bounds personal and shared states to the same private clip without changing clocks or counts", () =>
    db((sql) => {
      game(sql, [
        clip(
          "review",
          [
            control(0.000123, 1.000123),
            { start: 1.000123, end: 2, control: "away" },
            { start: 2, end: 2.5, control: "loose" },
            { start: 2.5, end: 3, control: "contested" },
            { start: 3, end: 4, control: "unknown" },
            control(5, 6, 27),
          ],
          { observed: false },
        ),
      ]);
      const shared = [
        { start: 0.000123, end: 1.000123, control: "ours" },
        { start: 1.000123, end: 2, control: "theirs" },
        { start: 2, end: 2.5, control: "loose" },
        { start: 2.5, end: 3, control: "contested" },
        { start: 5, end: 6, control: "ours" },
      ];
      const mine = report(sql);
      expect(marker(mine.personal)).toMatchObject({
        replay: { start: 0, end: 8 },
        reel: "game-cut",
        print: { number: 0 },
        matched: false,
      });
      expect(marker(mine.personal)?.control).toStrictEqual([
        { start: 0.000123, end: 1.000123, control: "player" },
        ...shared.slice(1),
      ]);
      expect(marker(mine.team)?.control).toStrictEqual(shared);
      expect(mine.personal).toMatchObject([{ seen: 1, hits: 0 }]);
      expect(mine.times).toMatchObject([
        {
          clock: { home: 2000, away: 1000, unknown: 1000, elapsed: 5000 },
          players: [{ id: "t-a", control: 1000 }],
        },
      ]);
      const bench = report(sql, "t-b", true);
      expect(marker(bench.team)?.control).toStrictEqual(shared);
      expect(marker(bench.players[0]?.findings ?? [])?.control).toStrictEqual(
        shared,
      );
      expect(marker(bench.matchups[0]?.findings ?? [])?.control).toStrictEqual(
        shared,
      );
      const teammate = report(sql, "t-b");
      expect(teammate.personal).toEqual([]);
      expect(teammate.team[0]?.games[0]?.clips).toEqual([]);
      sql.exec("UPDATE hone_jobs SET coverage=NULL");
      const plain = report(sql);
      expect(marker(plain.personal)).not.toHaveProperty("control");
      expect(plain.times).toStrictEqual(mine.times);
    }));

  it("uses the confirmed side for playoff footage, including team-only decisions", () =>
    db((sql) => {
      game(
        sql,
        [
          clip(
            "away",
            [
              { ...control(0, 1), control: "away" },
              control(1, 2),
              { start: 3, end: 4, control: "away" },
            ],
            { side: "away", number: null },
          ),
        ],
        "playoff",
        "away",
      );
      const result = report(sql, "t-b");
      expect(result.personal).toEqual([]);
      expect(marker(result.team)?.control).toStrictEqual([
        { start: 0, end: 1, control: "ours" },
        { start: 1, end: 2, control: "theirs" },
        { start: 3, end: 4, control: "ours" },
      ]);
    }));

  it("cuts disagreement out of each original interval, including another camera and a second recording", () =>
    db((sql) => {
      game(sql, [
        clip("original", [control(1, 2), control(3, 4)]),
        clip("opposite", [{ start: 1.25, end: 1.75, control: "away" }], {
          metric: "finish",
        }),
        clip(
          "other-player",
          [control(3.1, 3.4, 27)],
          { metric: "change", number: 27 },
          { sourceOnly: true },
        ),
        clip("no-clock", [], { metric: "support" }),
      ]);
      game(
        sql,
        [
          clip(
            "alternate",
            [{ start: 3.75, end: 4.5, control: "unknown" }, control(5, 6)],
            { metric: "retrieval" },
          ),
        ],
        "game",
        "home",
        "second",
      );
      const mine = report(sql);
      expect(marker(mine.personal)?.control).toStrictEqual([
        { start: 1, end: 1.25, control: "player" },
        { start: 1.75, end: 2, control: "player" },
        { start: 3, end: 3.1, control: "player" },
        { start: 3.1, end: 3.4, control: "ours" },
        { start: 3.4, end: 3.75, control: "player" },
      ]);
      expect(marker(mine.personal, "finish")).not.toHaveProperty("control");
      expect(marker(mine.personal, "support")).not.toHaveProperty("control");
      expect(marker(mine.personal, "retrieval")).toMatchObject({
        reel: "game-second",
        control: [{ start: 5, end: 6, control: "player" }],
      });
      expect(marker(report(sql, "t-b").personal, "change")).not.toHaveProperty(
        "control",
      );
      expect(mine.times?.[0]?.players[0]?.control).toBe(1950);
    }));

  it("preserves a gap even when conflicting boundaries round to the same millisecond", () =>
    db((sql) => {
      game(sql, [
        clip("first", [control(1, 1.500123)]),
        clip("second", [{ start: 1.500122, end: 2, control: "away" }], {
          metric: "finish",
        }),
      ]);
      const mine = report(sql);
      expect(marker(mine.personal)?.control).toEqual([
        { start: 1, end: 1.500122, control: "player" },
      ]);
      expect(marker(mine.personal, "finish")?.control).toEqual([
        { start: 1.500123, end: 2, control: "theirs" },
      ]);
      expect(mine.times?.[0]?.clock.elapsed).toBe(1000);
    }));

  it("keeps unknown, uncorroborated, source-only and out-of-window samples off the reel", () =>
    db((sql) => {
      game(sql, [
        clip("unknown", [{ start: 0, end: 1, control: "unknown" }]),
        clip("long", [control(1, 2.201)], { metric: "change" }),
        clip(
          "source",
          [control(3, 4)],
          { metric: "support" },
          { sourceOnly: true },
        ),
        clip("other", [control(5, 6, 27)], { metric: "finish" }),
        clip("missing", [control(6, 7)], {
          metric: "retrieval",
          observed: null,
        }),
        clip("outside", [control(7.1, 8.1)], { metric: "returning" }),
      ]);
      const mine = report(sql);
      for (const key of ["touch", "change", "support", "returning"] as const) {
        expect(marker(mine.personal, key)).toBeDefined();
        expect(marker(mine.personal, key)).not.toHaveProperty("control");
      }
      expect(marker(mine.personal, "support")).not.toHaveProperty("replay");
      expect(marker(mine.personal, "retrieval")).toBeUndefined();
      expect(marker(mine.personal, "finish")?.control).toStrictEqual([
        { start: 5, end: 6, control: "ours" },
      ]);
    }));

  it("never puts control on a scouting clip or a goalie camera", () =>
    db((sql) => {
      game(
        sql,
        [
          clip("scouted", [control(2, 3)], {
            side: "away",
            metric: "scout0",
            number: null,
          }),
        ],
        "game",
        null,
        "other",
      );
      const scout = report(sql, "t-a", true).scouts[0]?.findings ?? [];
      expect(marker(scout, "scout0")?.replay).toBeDefined();
      expect(marker(scout, "scout0")).not.toHaveProperty("control");
      game(sql, [
        clip(
          "net",
          [control(2, 3)],
          { metric: "hold", number: 31 },
          { angle: "goalie" },
        ),
      ]);
      const goalie = marker(report(sql, "t-c").personal, "hold");
      expect(goalie?.angle).toBe("goalie");
      expect(goalie).not.toHaveProperty("control");
    }));

  it("caps fragmented samples at twenty windows without closing the withheld gaps", () =>
    db((sql) => {
      const other = Array.from({ length: 22 }, (_, i) =>
        clip(
          `angle-${i}`,
          [{ start: (2 * i + 1) / 50, end: (2 * i + 2) / 50, control: "away" }],
          { metric: "finish", at: 2 + i * 2 },
          { sourceOnly: true, end: 50 },
        ),
      );
      game(sql, [clip("main", [control(0, 1)]), ...other]);
      const result = report(sql);
      expect(marker(result.personal)?.control).toStrictEqual(
        Array.from({ length: 20 }, (_, i) => ({
          start: (2 * i) / 50,
          end: (2 * i + 1) / 50,
          control: "player",
        })),
      );
      expect(result.times?.[0]?.players[0]?.control).toBe(560);
    }));

  it("withdraws the windows alone if a saved series is malformed or escapes the reviewed cut", () =>
    db((sql) => {
      game(sql, [clip("first", [control(1, 2)])]);
      for (const damaged of [
        "{",
        "{}",
        "[null]",
        JSON.stringify([control(-1, 0)]),
        JSON.stringify([control(7.1, 8.1)]),
        JSON.stringify([control(1, 2), control(1.1, 2.1)]),
        JSON.stringify([{ ...control(1, 2), control: "invalid" }]),
        JSON.stringify([{ ...control(1, 2), visible: "0" }]),
      ]) {
        sql.exec("UPDATE hone_clips SET samples=?", damaged);
        const m = marker(report(sql).personal);
        expect(m?.reel).toBe("game-cut");
        expect(m).not.toHaveProperty("control");
      }
    }));
});

describe("Private control grants", () => {
  it("refuses contradictory ownership across recordings of the same game", () =>
    db((sql) => {
      game(sql, [clip("early", [control(0, 1)])]);
      game(sql, [clip("late", [control(5, 6)])], "game", "home", "second");
      const cuts = () => report(sql).personal[0]?.games[0]?.clips;
      expect(cuts()?.map((c) => c.control?.[0]?.control)).toEqual([
        "player",
        "player",
      ]);
      sql.exec(
        "UPDATE hone_numbers SET person_id='t-d' WHERE number=0 AND job='second'",
      );
      for (const person of ["t-a", "t-d"]) {
        const conflicting = report(sql, person);
        expect(conflicting.times).toBeUndefined();
        expect(marker(conflicting.personal)).not.toHaveProperty("control");
      }
      sql.exec(
        "UPDATE hone_numbers SET disputed=1 WHERE job='second' AND number=0",
      );
      expect(cuts()).toMatchObject([
        {
          reel: "game-cut",
          control: [{ start: 0, end: 1, control: "player" }],
        },
      ]);
    }));

  it("projects only the matching color when the same cut contains both #0s", () =>
    db((sql) => {
      const cut = clip("two", [control(1, 2, 0, 14), control(3, 4, 0, 4)], {
        sweater: 14,
      });
      cut.reads.push(
        ...clip("other", [], { metric: "change", sweater: 4 }).reads,
      );
      game(sql, [cut], "scrimmage");
      const blue = marker(report(sql).personal);
      const red = marker(report(sql, "t-b").personal, "change");
      expect(blue?.id).toBe(red?.id);
      expect(blue?.control).toStrictEqual([
        { start: 1, end: 2, control: "player" },
      ]);
      expect(red?.control).toStrictEqual([
        { start: 3, end: 4, control: "player" },
      ]);
    }));

  it("separates two #0s by confirmed sweater through eviction and suppresses conflicts for both", async () => {
    await db((sql) => {
      game(
        sql,
        [
          clip("light", [control(2, 3, 0, 14)], { sweater: 14 }),
          clip("red", [control(2.75, 3.75, 0, 4)], { sweater: 4 }),
          clip("other", [control(4, 5, 0, 4)], {
            sweater: 14,
            metric: "finish",
          }),
          clip("no-color", [control(5, 6)], { sweater: 14, metric: "change" }),
        ],
        "scrimmage",
      );
    });
    await evictDurableObject(workshop());
    await db((sql) => {
      const light = report(sql),
        red = report(sql, "t-b");
      expect(marker(light.personal)?.control).toStrictEqual([
        { start: 2, end: 2.75, control: "player" },
      ]);
      expect(marker(red.personal)?.control).toStrictEqual([
        { start: 3, end: 3.75, control: "player" },
      ]);
      expect(marker(light.personal, "finish")).not.toHaveProperty("control");
      expect(marker(light.personal, "change")).not.toHaveProperty("control");
      expect(light.team).toEqual([]);
      expect(red.team).toEqual([]);
      expect(report(sql, "t-c").personal).toEqual([]);
      const bench = report(sql, "t-c", true);
      expect(bench.players).toHaveLength(2);
      expect(JSON.stringify(bench.team)).not.toContain('"control":');
      expect(JSON.stringify(bench.players)).not.toContain('"control":');
      sql.exec(
        "UPDATE hone_jobs SET request=json_remove(request,'$.assignment.numbers[0]')",
      );
      expect(report(sql).personal).toEqual([]);
      expect(marker(report(sql, "t-b").personal)?.control).toStrictEqual([
        { start: 2.75, end: 3.75, control: "player" },
      ]);
    });
  });

  it("does not publish practice, invalid receipts, withdrawn or expired markers", () =>
    db((sql) => {
      game(
        sql,
        [clip("practice", [control(2, 3, 0, 14)], { sweater: 14 })],
        "practice",
      );
      expect(marker(report(sql).personal)).not.toHaveProperty("control");
      sql.exec("UPDATE games SET kind='scrimmage'");
      sql.exec("UPDATE hone_jobs SET kind='scrimmage'");
      expect(marker(report(sql).personal)?.control).toHaveLength(1);
      for (const coverage of [
        { replay: { parts: "1", mapped: true } },
        { replay: { parts: 0, mapped: true } },
        {},
      ]) {
        sql.exec("UPDATE hone_jobs SET coverage=?", JSON.stringify(coverage));
        expect(marker(report(sql).personal)).not.toHaveProperty("control");
      }
      sql.exec(
        `UPDATE hone_jobs SET coverage='{"replay":{"parts":1,"mapped":true}}'`,
      );
      sql.exec("UPDATE hone_clips SET expires=?", now);
      expect(report(sql).personal[0]?.games[0]?.clips).toEqual([]);
      sql.exec("UPDATE hone_jobs SET state='withdrawn',active=0");
      expect(report(sql).personal).toEqual([]);
    }));

  it("rechecks the actual Workshop grant, attendance and versioned dispute", async () => {
    await db((sql) =>
      game(
        sql,
        [clip("light", [control(2, 3, 0, 14)], { sweater: 14 })],
        "scrimmage",
      ),
    );
    const panel = async () => {
      const { result } = await workshop().honePanel(actor, "player", "t");
      if (!result || !("evidence" in result) || !result.evidence)
        throw Error("Expected private panel");
      return {
        marker: result.evidence.personal[0]?.games[0]?.clips[0],
        version: result.reviewVersions?.date,
      };
    };
    const first = await panel();
    expect(first.marker?.control).toStrictEqual([
      { start: 2, end: 3, control: "player" },
    ]);
    expect(
      await workshop().honePanel({ ...actor, id: nextId() }, "player", "t"),
    ).toMatchObject({ denied: true });
    expect(await workshop().honePanel(actor, "player", "u")).toMatchObject({
      denied: true,
    });
    expect(await workshop().honePanel(actor, "gameday", "t")).toMatchObject({
      denied: true,
    });
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0");
    });
    expect(
      (await workshop().honePanel(actor, "player", "t")).result,
    ).not.toHaveProperty("evidence");
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=1");
      sql.exec(
        "INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at) VALUES('date','t-a','no_show','confirm','test',0)",
      );
    });
    expect((await panel()).marker).toBeUndefined();
    await db((sql) => {
      sql.exec("UPDATE attendance SET status='here'");
    });
    const current = await panel();
    expect(current.marker).toStrictEqual(first.marker);
    expect(
      await workshop().honePanel(actor, "player", "t", {
        action: "dispute",
        game: "date",
        version: current.version,
        requestId: crypto.randomUUID(),
      }),
    ).toMatchObject({ result: { evidence: { personal: [] } } });
    await evictDurableObject(workshop());
    expect((await panel()).marker).toBeUndefined();
  });
});
