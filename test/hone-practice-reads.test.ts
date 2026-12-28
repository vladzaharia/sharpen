import { describe, expect, it } from "vitest";
import {
  decisionExample,
  exampleFor,
  hasReview,
  lessons,
  positionView,
  profileKey,
  profiles,
  recordingDates,
  sample,
  trainingPosition,
} from "../src/team/coaching/practice-reads";
import type {
  EvidenceGame,
  Finding,
  Metric,
} from "../src/team/coaching/topics";
import type { HoneData, Recap } from "../src/team/coaching/view";
import { filmPlan } from "../src/team/film-plan";
import { exercise } from "../src/training/away/session";
import { previewDrill } from "../src/training/practice";
import { relatedSkill, skills, stages } from "../src/training/skills";
import { goaliePace, summaries, validSetup } from "../src/training/summary";

function row(
  id: string,
  at: number,
  session?: EvidenceGame["session"],
): EvidenceGame {
  return {
    id,
    at,
    title: "Falcons",
    hits: 2,
    seen: 4,
    unclear: 1,
    session,
    clips: [true, false].map((matched, i) => ({
      id: id + i,
      matched,
      at: 10 + i,
      score: 1,
      angle: "rink",
    })),
  };
}
function read(key: Metric, hits = 2): Finding {
  return {
    key,
    hits,
    seen: 4,
    unclear: 1,
    games: [row("friendly", 500, "scrimmage"), { ...row("league", 400), hits }],
  };
}
function recap(role: Recap["role"], personId: string): Recap {
  return {
    title: "Falcons",
    name: "Lee",
    official: null,
    role,
    personId,
    gameId: role,
    startsAt: 1,
    kind: "game",
    seconds: 190,
    longest: 80,
    number: 9,
    shifts: 3,
    partners: [],
    goalsFor: 0,
    goalsAgainst: 0,
    url: "",
    drill: role === "goalie" ? 31 : 16,
    plan: filmPlan([]),
  };
}
function data(): HoneData {
  const self = { id: "one", name: "Lee", number: "0" };
  const teammate = { id: "two", name: "Lee", number: "0" };
  return {
    name: "Team",
    team: "t",
    plus: true,
    hone: true,
    now: 600,
    last: null,
    next: null,
    practice: {
      self,
      roster: [self, teammate],
      revision: 1,
      favorites: [],
      plan: null,
      shared: [],
      log: [],
      priorities: [],
    },
    evidence: {
      personal: [read("onTime"), read("hold")],
      team: [read("press2")],
      players: [
        { id: "one", findings: [read("onTime"), read("hold")] },
        { id: "two", findings: [read("reset")] },
      ],
      scouts: [],
      matchups: [],
    },
    reviews: [recap("skater", "one"), recap("goalie", "two")],
  };
}
describe("coaching from reviewed opportunities", () => {
  it("finds a second position's reviews without changing the player's training or borrowing a teammate’s history", () => {
    const d = data();
    d.practice.position = "goalie";
    d.evidence = undefined;
    const original = JSON.stringify(d);
    expect(hasReview(d, "skater")).toBe(true);
    expect(hasReview(d, "goalie")).toBe(false);
    expect(
      positionView(d, false).reviews?.some((r) => r.personId === "one"),
    ).toBe(false);
    expect(JSON.stringify(d)).toBe(original);
    d.reviews = [{ ...recap("skater", "one"), gameId: "scrimmage-2030-01-06" }];
    expect(hasReview(d, "skater")).toBe(false);
    d.evidence = data().evidence;
    expect(hasReview(d, "goalie")).toBe(true);
    d.plus = false;
    expect(hasReview(d, "skater")).toBe(false);
    expect(hasReview(d, "goalie")).toBe(false);
  });

  it("includes open ice in skater reviews even before the first coaching observation", () => {
    const d = data();
    d.evidence = undefined;
    d.reviews = [];
    d.replays = [
      {
        id: "i",
        kind: "practice",
        sessionId: "d".repeat(32),
        game: "g",
        startsAt: 1,
        seconds: 80,
        opponent: "Stick and Puck",
        myNumber: 0,
        myColor: 9,
      },
    ];
    expect(hasReview(d, "skater")).toBe(true);
    expect(hasReview(d, "goalie")).toBe(false);
    d.hone = false;
    expect(hasReview(d, "skater")).toBe(false);
  });

  it("shows both faceoffs on a doubleheader and keeps single days short in Pacific time", () => {
    const first = Date.UTC(2026, 11, 9, 19) / 1000;
    const second = first + 21600;
    const next = first + 86400;
    const label = recordingDates([second, next, first, next]);
    expect(label(first)).toMatch(/^11:00\sAM, Wed Dec 9, 2026$/);
    expect(label(second)).toMatch(/^5:00\sPM, Wed Dec 9, 2026$/);
    expect(label(next)).toBe("Thu Dec 10, 2026");
  });

  it("opens TrainAway for the upcoming position or the member's last recorded role", () => {
    const d = data();
    expect(trainingPosition(d, false)).toBe("skater");
    d.reviews?.push({ ...recap("goalie", "one"), startsAt: 3 });
    expect(trainingPosition(d, false)).toBe("goalie");
    expect(trainingPosition(d, true)).toBe("skater");
    d.next = {
      id: "next",
      kind: "game",
      title: "Next game",
      startsAt: 1000,
      endsAt: 4600,
      opponent: "Away",
      role: "skater",
      spot: "Left wing",
      unit: [],
      official: null,
    };
    expect(trainingPosition(d, false)).toBe("skater");
    d.next = null;
    d.reviews = [recap("goalie", "two")];
    expect(trainingPosition(d, false)).toBe("skater");
    if (d.evidence) d.evidence.personal = [read("hold")];
    expect(trainingPosition(d, false)).toBe("goalie");
    if (d.evidence)
      d.evidence.personal.push({
        ...read("onTime"),
        games: [row("earlier", 100)],
      });
    expect(trainingPosition(d, false)).toBe("goalie");
    expect(trainingPosition({ ...d, hone: false }, false)).toBe("skater");
  });
  it("keeps personal, team and captain audiences separate, even for the same display name", () => {
    const d = data();
    const player = profiles(d, false);
    expect(player.map(profileKey)).toEqual(["personal", "team"]);
    expect(player[0]?.reviews.map((r) => r.personId)).toEqual(["one"]);
    expect(player[1]?.reviews).toEqual([]);
    const staff = profiles(d, true);
    expect(staff.map(profileKey)).toEqual(["team", "player-one", "player-two"]);
    expect(new Set(staff.map((p) => p.label)).size).toBe(3);
    expect(staff[1]?.label).toContain("#0");
    expect(profiles({ ...d, plus: false }, true)).toEqual([]);
    expect(profiles({ ...d, hone: false }, false)).toEqual([]);
  });
  it("keeps goalie evidence tied to a recorded role, not a current lineup", () => {
    const d = data();
    const mine = profiles(d, false, true);
    expect(mine.map(profileKey)).toEqual(["personal"]);
    expect(mine[0]?.findings.map((f) => f.key)).toEqual(["hold"]);
    expect(mine[0]?.reviews).toEqual([]);
    const coach = profiles(d, true, true);
    expect(coach.map(profileKey)).toEqual(["player-one", "player-two"]);
    expect(coach[1]?.reviews.map((r) => r.role)).toEqual(["goalie"]);
    if (!d.evidence) throw new Error("Missing sample");
    d.evidence.personal = [read("onTime")];
    expect(profiles(d, false, true)).toEqual([]);
  });
  it("separates dated samples and never substitutes a different recording after removal", () => {
    const p = profiles(data(), false)[0];
    if (!p) throw new Error("No report");
    const all = sample(p);
    expect(all.dates.map((d) => d.id)).toEqual([
      "friendly",
      "league",
      "skater",
    ]);
    const f = all.findings[0];
    if (!f) throw new Error("No finding");
    expect(exampleFor(f)).toEqual({ game: "league", watch: "league1" });
    const selected = sample(p, "friendly").findings[0];
    if (!selected) throw new Error("No finding");
    expect(exampleFor(selected)).toEqual({
      game: "friendly",
      watch: "friendly1",
    });
    expect(selected).toMatchObject({ hits: 2, seen: 4, unclear: 1 });
    expect(sample(p, "gone")).toMatchObject({
      date: undefined,
      findings: [],
      recap: undefined,
    });
    expect(sample(p, "skater")).toMatchObject({
      findings: [],
      recap: { role: "skater" },
    });
  });
  it("offers only competitive group choices while keeping session evidence in the right profile", () => {
    const d = data();
    if (!d.evidence) throw Error("Missing evidence");
    const practice = read("touch");
    practice.games = [row("session", 600, "practice")];
    d.evidence.team.unshift(practice, read("ownClear", 0));
    d.evidence.personal.unshift(practice);
    d.evidence.players[0]?.findings.unshift(practice);
    for (const staff of [false, true]) {
      const list = profiles(d, staff);
      const team = list.find((p) => p.subject.kind === "team");
      const personal = list.find(
        (p) => profileKey(p) === (staff ? "player-one" : "personal"),
      );
      if (!team || !personal) throw Error("Missing profiles");
      expect(team.findings.map((f) => f.key)).toEqual(["press2"]);
      expect(sample(team).dates.map((g) => g.id)).toEqual(["league"]);
      expect(sample(personal, "session").findings.map((f) => f.key)).toEqual([
        "touch",
      ]);
    }
  });

  it("requires a real risk and preserves successful technique examples in the same context", () => {
    for (const key of ["offside", "ownClear", "touch", "hold"] as const) {
      const f = read(key);
      const g = f.games[1];
      if (!g) throw Error("Missing game");
      const risk = key === "offside" || key === "ownClear";
      if (risk) g.clips.reverse();
      expect(decisionExample(f)?.clip.matched).toBe(risk);
      g.clips = g.clips.filter((clip) => clip.matched !== risk);
      if (risk) {
        expect(exampleFor(f)).toBeUndefined();
        expect(decisionExample(f, "league")).toBeUndefined();
      } else {
        expect(exampleFor(f)).toEqual({ game: "league", watch: "league0" });
      }
      expect(decisionExample(f, "friendly")?.row.id).toBe("friendly");
      expect(decisionExample(f, "removed")).toBeUndefined();
    }
    expect(exampleFor(read("offside", 0))).toBeUndefined();
    expect(exampleFor(read("touch", 4))).toEqual({
      game: "league",
      watch: "league0",
    });
    expect(exampleFor(read("scout3"))).toEqual({
      game: "league",
      watch: "league0",
    });
  });

  it("teaches errors and successful reads in the right direction without counting a missing clip as a miss", () => {
    for (const key of ["offside", "ownClear"] as const) {
      expect(exampleFor(read(key))).toEqual({
        game: "league",
        watch: "league0",
      });
      const ranked = lessons([read("onTime", 4), read(key, 1), read("scout3")]);
      expect(ranked.map(({ missed }) => missed)).toEqual([1, 0]);
      expect(lessons([read(key, 0)])[0]?.missed).toBe(0);
    }
    const f = read("hold");
    for (const g of f.games) if (!g.session) g.clips = [];
    expect(exampleFor(f)).toBeUndefined();
    expect(lessons([f])[0]).toMatchObject({
      setup: { detail: "2g", i: 44 },
      missed: 2,
    });
    expect(lessons([read("reset")])[0]).toMatchObject({
      setup: { detail: "3g", i: 51 },
    });
  });
});
describe("on-ice skill progressions", () => {
  it("covers every drill with explicit setups and a matching off-ice role", () => {
    expect(new Set(skills.map((s) => s.id)).size).toBe(skills.length);
    for (const goalie of [false, true]) {
      const paths = skills.filter((s) => s.goalie === goalie);
      expect(paths.length).toBeGreaterThanOrEqual(30);
      expect(new Set(paths.map((p) => p.title)).size).toBe(paths.length);
      expect(
        new Set(
          paths.map((p) =>
            stages(p)
              .map((s) => `${s.i}.${s.detail}`)
              .join("/"),
          ),
        ).size,
      ).toBe(paths.length);
    }
    const covered = new Set<number>();
    for (const s of skills) {
      expect(s.steps.length).toBeGreaterThan(1);
      expect(exercise(s.away)?.role).toBe(s.goalie ? "goalie" : "skater");
      const entries = stages(s);
      expect(new Set(entries.map((p) => p.i + p.detail)).size).toBe(
        entries.length,
      );
      for (const step of entries) {
        covered.add(step.i);
        expect(validSetup(step.i, step.count, step.net), s.title).toBe(true);
        const x = previewDrill(step.i, step);
        expect(x?.selectedCount).toBe(step.count);
        expect(x?.selectedGoalie).toBe(s.goalie);
        expect(relatedSkill(step.i, step.net)?.goalie).toBe(s.goalie);
        if (s.goalie) expect(goaliePace(step.i)).toBeTruthy();
      }
    }
    expect(covered).toEqual(new Set(summaries.keys()));
  });
});
