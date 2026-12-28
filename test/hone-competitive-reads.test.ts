import { describe, expect, it } from "vitest";
import { Training } from "../src/team/coaching/discord-controls";
import { prep as discordPrep } from "../src/team/coaching/discord-game";
import {
  benchReads,
  briefing,
  firstShift,
  teamReads,
} from "../src/team/coaching/reads";
import type {
  EvidenceGame,
  Finding,
  Metric,
  ScoutProfile,
} from "../src/team/coaching/topics";
import { topics } from "../src/team/coaching/topics";
import type { HoneData, HoneGame } from "../src/team/coaching/view";

const game: HoneGame = {
  id: "next",
  title: "Bears",
  startsAt: 500,
  endsAt: 800,
  opponent: "b",
  unit: [],
  spot: null,
  kind: "game",
  official: null,
};
function read(
  key: Metric,
  hits = 1,
  session?: EvidenceGame["session"],
): Finding {
  const score = { hits, seen: 3, unclear: 1 };
  return {
    key,
    ...score,
    games: [
      {
        id: "past",
        title: "Tigers",
        at: 100,
        session,
        ...score,
        clips: [
          { id: "film", at: 1, angle: "rink", score: 98, matched: !!hits },
        ],
      },
    ],
  };
}
function scout(...findings: Finding[]): ScoutProfile {
  return { id: "b", name: "Bears", played: 2, last: 100, findings };
}
function prep(role?: HoneGame["role"]) {
  return {
    next: { ...game, role },
    evidence: {
      team: [
        read("offside", 0),
        read("touch", 0, "practice"),
        read("press2", 0),
      ],
      personal: [] as Finding[],
      scouts: [scout(read("scout3", 0), read("scout4"), read("scout3"))],
      matchups: [],
      players: [],
    },
  } satisfies Pick<HoneData, "next" | "evidence">;
}

describe("competitive game cues", () => {
  it("keeps known missed attempts with no surviving clip but omits zero risks and personal material", () => {
    const exit = read("press1", 0);
    const printed = read("touch");
    const named = read("support");
    const clock = read("change");
    const a = exit.games[0],
      b = printed.games[0],
      c = named.games[0]?.clips[0],
      d = clock.games[0]?.clips[0];
    if (!a || !b || !c || !d) throw Error("fixture");
    a.clips = [];
    b.print = { number: 0 };
    c.print = { number: 0, color: 8 };
    d.control = [{ start: 1, end: 2, control: "player" }];
    const entries = [
      read("offside", 0),
      read("ownClear", 0),
      read("touch", 0, "practice"),
      read("support", 1, "scrimmage"),
      read("hold"),
      read("scout3"),
      printed,
      named,
      clock,
      exit,
      read("ownClear"),
    ];
    expect(teamReads(entries)).toEqual([exit, read("ownClear")]);
    expect(
      benchReads({ ...prep().evidence, team: entries }).map((r) => r.finding),
    ).toEqual(teamReads(entries));
  });

  it("includes a team goalie cue only from a shared rink decision on the selected date", () => {
    const d = prep("goalie");
    const groups = [
      read("press1"),
      read("touch"),
      read("postSeal", 0),
      read("hold"),
    ];
    const report = { ...d.evidence, personal: [read("reset")], group: groups };
    const keys = (date: string) =>
      benchReads(report, undefined, date).map((r) => r.finding.key);
    expect(keys("past")).toEqual(["press1", "postSeal", "touch"]);
    expect(keys("next")).toEqual([]);
    expect(briefing({ ...d, evidence: report }, false)?.focus?.key).toBe(
      "reset",
    );
    // A Captain's "Not useful" puts the goalie's cue behind the skaters' as well.
    const rated = { ...report, last: ["postSeal" as const] };
    expect(
      benchReads(rated, undefined, "past").map((r) => r.finding.key),
    ).toEqual(["press1", "touch", "postSeal"]);
    report.personal = [];
    expect(briefing({ ...d, evidence: report }, false)?.focus?.key).toBe(
      "postSeal",
    );
    for (const finding of groups) {
      const clip = finding.games[0]?.clips[0];
      if (clip) clip.angle = "goalie";
    }
    expect(keys("past")).toEqual([]);
  });

  it("recounts the competitive dates without discarding or changing the staff report", () => {
    const miss = read("press2", 0);
    const mixed = read("press2", 2, "scrimmage");
    mixed.games.push(...miss.games);
    const original = structuredClone(mixed);
    expect(teamReads([mixed])).toEqual([miss]);
    expect(mixed).toEqual(original);
    mixed.key = "offside";
    expect(teamReads([mixed])).toEqual([]);
    expect(teamReads([{ ...miss, games: [] }])).toEqual([]);
  });

  it("keeps team and opponent cues in bench order, leaving the captain's own report out", () => {
    const d = prep("goalie");
    d.evidence.personal.push(read("goalieSet"));
    const side = scout(
      read("scout1", 1, "practice"),
      read("scout3", 0),
      read("hold"),
      read("scout4"),
      read("scout3"),
    );
    d.evidence.scouts = [side];
    const bench = benchReads(d.evidence, side);
    expect(bench.map((r) => r.finding.key)).toEqual([
      "scout4",
      "press2",
      "scout3",
    ]);
    expect(briefing(d, true)?.focus).toEqual(bench[0]?.finding);
    d.next.opponent = "different";
    expect(briefing(d, true)?.focus).toEqual(bench[1]?.finding);
  });

  it("uses a skater fallback only for a skater and matches the counter to the announced role", () => {
    const d = prep("skater");
    d.evidence.personal = [read("hold"), read("ownClear", 0)];
    expect(briefing(d, false)?.focus?.key).toBe("press2");
    d.next.role = "goalie";
    expect(briefing(d, false)?.focus?.key).toBe("hold");
    d.evidence.personal = [read("touch")];
    expect(briefing(d, false)?.focus?.key).toBe("scout3");
    d.next.kind = "scrimmage";
    expect(briefing(d, false)).toMatchObject({
      role: "skater",
      focus: { key: "touch" },
      counter: undefined,
    });
    d.next.kind = "practice";
    expect(briefing(d, false)?.focus).toBeUndefined();
  });

  it("keeps a verified personal session separate from club choices and skips a zero-risk personal read", () => {
    const d = prep("skater");
    d.evidence.personal.push(
      read("ownClear", 0),
      read("finish", 0, "practice"),
    );
    const brief = briefing(d, false);
    expect(brief?.source).toBe("personal");
    expect(brief?.focus?.key).toBe("finish");
    expect(brief?.team.map((f) => f.key)).toEqual(["press2"]);
    expect(briefing(d, true)?.team.map((f) => f.key)).toEqual(["press2"]);
  });

  it("does not treat unknown, mixed or spare roles as skaters", () => {
    for (const role of [null, undefined]) {
      const d = prep(role);
      d.evidence.personal = [read("scout1")];
      expect(briefing(d, false)).toMatchObject({
        focus: undefined,
        counter: undefined,
        role: undefined,
      });
      d.evidence.personal = [read("hold"), read("touch")];
      expect(briefing(d, false)?.cue).toBeUndefined();
    }
    for (const spot of ["Spare", "Not placed", "Not playing", "Unknown"]) {
      expect(
        firstShift({ ...game, spot }, [read("touch")], []).role,
      ).toBeUndefined();
    }
  });
});

describe("same game in Discord and Rally", () => {
  // Exercise the real Discord builders on a projected view. There is no live
  // league and the empty SQL result suppresses the optional standings block.
  function message(d: ReturnType<typeof prep>, staff: boolean) {
    const c: Training = Object.create(Training.prototype);
    const actor = {
      teamId: "00000000-0000-4000-8000-000000000001",
      guildId: "100000000000000001",
      personId: "p",
      staff,
    };
    const sql = { exec: () => ({ toArray: () => [] }) };
    Object.assign(c, {
      actor,
      context: {
        i: {},
        core: { storage: { sql, kv: { get: () => undefined } } },
      },
      data: { ...d, now: 250, name: "Otters", hone: true, plus: true },
    });
    return JSON.stringify(discordPrep(c).data);
  }

  it("uses the same skater fallback, exercise and counter on both surfaces", () => {
    const d = prep("skater");
    const player = message(d, false);
    expect(briefing(d, false)?.source).toBe("team");
    expect(player).toContain(topics.press2.action);
    expect(player).toContain("1.3s");
    expect(player).toContain(topics.scout4.action);
    expect(player.split(topics.scout3.action)).toHaveLength(2);
    expect(player).toContain(`**${topics.scout3.name}** · 1 of 3`);
    const staff = message(d, true);
    expect(staff).toContain(topics.press2.action);
    expect(staff).not.toContain(topics.press2.observed);
    for (const result of [staff, player]) {
      expect(result).not.toContain(topics.touch.name);
      expect(result).not.toContain(topics.offside.name);
    }
    d.next.role = null;
    expect(message(d, false)).not.toContain("Practice a drill");
    d.next.role = "goalie";
    const goalie = message(d, false);
    expect(goalie).toContain("7.3g");
    expect(goalie).not.toContain(topics.scout4.action);
    expect(goalie).not.toContain(topics.press2.name);
  });

  it("withholds mixed private counts on older reports and accepts an explicit group count", () => {
    const d = prep("skater");
    d.evidence.scouts = [];
    const me = read("press2", 0);
    const f = me.games[0];
    if (!f) throw Error("Missing game");
    f.clips = [];
    d.evidence.personal.push(me);
    expect(briefing(d, true)?.focus).toBeUndefined();
    expect(briefing(d, false)?.source).toBe("personal");
    const teammate = {
      ...d,
      evidence: {
        ...d.evidence,
        personal: [],
        players: [{ id: "other", findings: [me] }],
      },
    };
    expect(briefing(teammate, true)?.focus).toBeUndefined();
    expect(briefing(teammate, false)?.focus).toBeUndefined();
    const group = [read("press2", 2)];
    const current = { ...d, evidence: { ...d.evidence, group } };
    expect(briefing(current, true)?.focus).toEqual(group[0]);
    expect(briefing(current, false)?.focus).toEqual(me);
  });

  it("respects an empty group projection even if the same metric is available to staff and its subject", () => {
    const d = prep("skater");
    d.evidence.scouts = [];
    d.evidence.personal = [read("press2", 0)];
    const scoped = { ...d, evidence: { ...d.evidence, group: [] } };
    expect(briefing(scoped, true)?.focus).toBeUndefined();
    expect(message(scoped, true)).not.toContain(topics.press2.name);
    expect(briefing(scoped, false)?.source).toBe("personal");
    expect(message(scoped, false)).toContain(topics.press2.name);
    expect(briefing({ ...scoped, plus: false }, false)).toBeUndefined();
    expect(briefing({ ...scoped, hone: false }, true)).toBeUndefined();
  });
});
