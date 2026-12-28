import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Evidence } from "../../../../src/team/coaching/evidence";
import type { ReplayIndex } from "../../../../src/team/coaching/replay-format";
import { validGoals } from "../../../../src/team/coaching/replay-goals";
import {
  type ReplayHighlight,
  validHighlights,
} from "../../../../src/team/coaching/replay-highlights";
import {
  type ReplayPlay,
  validPlays,
} from "../../../../src/team/coaching/replay-plays";
import { printKey } from "../../../../src/team/coaching/replay-print";
import type { Scrimmage } from "../../../../src/team/coaching/scrimmage-types";
import type {
  ClipMarker,
  ControlWindow,
  Finding,
} from "../../../../src/team/coaching/topics";
import { type EventsDesk, EventsPanel } from "./events";
import {
  activeControl,
  atEvent,
  duringShifts,
  gameLog,
  jumpId,
  shiftDetail,
  shiftSeries,
  shiftWindow,
  within,
} from "./game-log";
import { moments } from "./moments";
import { routeData } from "./route-data";
import { events, ranges, validIndex } from "./timeline";

vi.mock("../../../offline/signal", () => ({
  useSignal: () => ({ on: true }),
}));
vi.mock("../../../shell/styles", () => ({ Styles: () => null }));

const movie = {
  id: "reel",
  game: "fixture",
  opponent: "Visitors",
  startsAt: 1,
  seconds: 60,
};
const blue = { number: 0, color: 9 };
const shirt = printKey(0, 9);
const index: ReplayIndex = {
  version: 1,
  seconds: movie.seconds,
  parts: [0, 1, 2].map((index) => ({ index, start: index * 20, seconds: 20 })),
};

function sample(
  start: number,
  end: number,
  control: ControlWindow["control"] = "player",
): ControlWindow {
  return { start, end, control };
}
function clip(
  id: string,
  control: ControlWindow[],
  extra?: Partial<ClipMarker>,
): ClipMarker {
  return {
    id,
    at: 10.8,
    reel: movie.id,
    replay: { start: 8, end: 17 },
    angle: "rink",
    score: 90,
    matched: true,
    control,
    ...extra,
  };
}
function finding(key: Finding["key"], ...clips: ClipMarker[]): Finding {
  const totals = { hits: clips.length, seen: clips.length, unclear: 0 };
  return {
    key,
    ...totals,
    games: [{ id: movie.game, at: 1, title: "Game", ...totals, clips }],
  };
}
function projected(report: Partial<Evidence>, staff = false) {
  const evidence = {
    team: [],
    personal: [],
    players: [],
    scouts: [],
    matchups: [],
    ...report,
  };
  return moments({ plus: true, evidence }, movie, staff);
}
function logFor(report: Partial<Evidence>, staff = false, source = index) {
  return gameLog(
    events(undefined, undefined, [], projected(report, staff)),
    ranges(source),
  );
}

describe("Reviewed puck control", () => {
  it("counts a clip once across views but preserves different coaching decisions on it", () => {
    const c = clip("carry", [sample(10, 11)], { print: blue });
    const personal = finding("touch", c);
    const support = finding("support", {
      ...c,
      control: [sample(10, 11, "ours")],
    });
    const report = {
      personal: [personal],
      team: [personal, support],
      matchups: [{ id: "v", name: "Visitors", findings: [support], units: [] }],
    };
    const log = logFor(report);
    expect(log.entries.map(jumpId)).toEqual([
      "control-10",
      "carry/touch",
      "carry/support",
    ]);
    expect(log.controls).toEqual([{ ...sample(10, 11), shirt }]);
    expect(
      log.entries.find((e) => e.moment?.key === "touch")?.moment?.print,
    ).toEqual(blue);
    expect(logFor(report, true).controls).toEqual([sample(10, 11, "ours")]);
  });

  it("does not infer a carrier from bench, scout, teammate or unprinted reads", () => {
    const c = clip("carry", [sample(10, 11), sample(11, 12, "loose")], {
      print: blue,
    });
    const report: Partial<Evidence> = {
      personal: [finding("touch", { ...c, id: "unprinted", print: undefined })],
      players: [{ id: "someone", findings: [finding("finish", c)] }],
      team: [finding("support", c)],
      scouts: [
        {
          id: "v",
          name: "Visitors",
          played: 1,
          last: 1,
          findings: [finding("scout2", c)],
        },
      ],
      matchups: [
        {
          id: "v",
          name: "Visitors",
          findings: [finding("press2", c)],
          units: [],
        },
      ],
    };
    for (const staff of [true, false]) {
      const log = logFor(report, staff);
      expect(log.controls).toEqual([sample(11, 12, "loose")]);
      expect(
        log.entries.some((j) => j.moment?.print || j.moment?.key === "finish"),
      ).toBe(false);
    }
  });

  it("splits at contradictions, joins exact neighbors and leaves every unreviewed gap empty", () => {
    const a = finding(
      "touch",
      clip("mine", [sample(10, 11), sample(11, 12)], { print: blue }),
    );
    const b = finding(
      "support",
      clip("team", [
        sample(9.5, 10.5, "ours"),
        sample(10.5, 10.75, "theirs"),
        sample(11.5, 12.5, "contested"),
        sample(12.500001, 13, "contested"),
      ]),
    );
    const { controls } = logFor({ personal: [a], team: [b] });
    expect(controls).toEqual([
      sample(9.5, 10, "ours"),
      { ...sample(10, 10.5), shirt },
      { ...sample(10.75, 11.5), shirt },
      sample(12, 12.5, "contested"),
      sample(12.500001, 13, "contested"),
    ]);
    for (const t of [0, 10.5, 10.749999, 11.5, 11.999999, 12.5, 13]) {
      expect(activeControl(controls, t)).toBeUndefined();
    }
    for (const row of controls)
      expect(activeControl(controls, row.start)).toEqual(row);
  });

  it("drops the shirt only where personal prints disagree, regardless of view order", () => {
    const a = finding("touch", clip("a", [sample(10, 11)], { print: blue }));
    for (const print of [
      { number: 0, color: 4 },
      { number: 7, color: 9 },
      { number: 0 },
    ]) {
      const b = finding(
        "returning",
        clip("b", [sample(10.2, 10.8)], { print }),
      );
      for (const personal of [
        [a, b],
        [b, a],
      ]) {
        expect(logFor({ personal }).controls).toEqual([
          { ...sample(10, 10.2), shirt },
          sample(10.2, 10.8),
          { ...sample(10.8, 11), shirt },
        ]);
      }
    }
  });

  it("keeps a personal clock without a map attribution when its color is unknown", () => {
    for (const color of [undefined, 0, 1.5, -1, 17]) {
      const c = clip("mine", [sample(10, 11)], { print: { number: 0, color } });
      const log = logFor({ personal: [finding("touch", c)] });
      expect(log.controls).toEqual([sample(10, 11)]);
      const route = routeData(
        [[10800000, 1, 0, 0, 0, 0]],
        undefined,
        log,
        shirt,
      );
      expect(route.held).toEqual([]);
      expect(route.decisions).toEqual([]);
    }
  });

  it("rejects bad or partial samples instead of extending their claim to nearby retained footage", () => {
    const source: ReplayIndex = {
      ...index,
      parts: [
        { index: 0, start: 7, seconds: 4 },
        { index: 2, start: 11.000001, seconds: 8 },
      ],
    };
    expect(validIndex(source)).toBe(true);
    const c = clip(
      "cut",
      [
        sample(7.999999, 8.3),
        sample(8, 8.4),
        sample(9, 9),
        sample(10, 9),
        sample(Number.NaN, 10),
        sample(10.5, 11.5),
        sample(11.000001, 12),
        sample(12, Number.POSITIVE_INFINITY),
        sample(16.5, 17),
        sample(16.5, 17.000001, "theirs"),
      ],
      { print: blue },
    );
    expect(
      logFor({ personal: [finding("touch", c)] }, false, source).controls,
    ).toEqual([
      { ...sample(8, 8.4), shirt },
      { ...sample(11.000001, 12), shirt },
      { ...sample(16.5, 17), shirt },
    ]);
  });

  it("retains an exact last sample on the manifest's microsecond clock", () => {
    const source: ReplayIndex = {
      ...index,
      parts: [{ index: 0, start: 10.1, seconds: 1.2 }],
    };
    expect(validIndex(source)).toBe(true);
    const c = clip(
      "edge",
      [sample(10.8, 11.3), sample(11.1, 11.300001, "loose")],
      { print: blue },
    );
    expect(
      logFor({ personal: [finding("touch", c)] }, false, source).controls,
    ).toEqual([{ ...sample(10.8, 11.3), shirt }]);
  });

  it("never lets a malformed number turn into a different sweater's #0", () => {
    const c = clip("carry", [sample(10, 11)], {
      print: { number: 100, color: 8 },
    });
    const log = logFor({ personal: [finding("touch", c)] });
    const route = routeData([[10800000, 1, 0, 0, 0, 0]], undefined, log, shirt);
    expect({ held: route.held.length, cues: route.decisions.length }).toEqual({
      held: 0,
      cues: 0,
    });
  });

  it("puts decisions and control on the current print only, including #0", () => {
    const mine = clip("personal", [sample(10.8, 11.2)], { print: blue });
    const other = clip("other", [sample(11.2, 11.6, "ours")], { print: blue });
    const log = logFor({
      personal: [finding("touch", mine)],
      team: [finding("support", other)],
    });
    const path = (key: number) =>
      routeData(
        [
          [10799999, 1, 0, 0, 0, 0],
          [10800000, 2, 0, 0, 0, 0],
          [11200000, 3, 0, 0, 0, 0],
        ],
        undefined,
        log,
        key,
      );
    expect(path(shirt).held.map((p) => p[0])).toEqual([10800000]);
    expect(path(shirt).decisions.map(({ j }) => j.moment?.id)).toEqual([
      "personal/touch",
    ]);
    for (const key of [printKey(0), printKey(0, 4), printKey(9, 9)]) {
      expect(path(key).held).toEqual([]);
      expect(path(key).decisions).toEqual([]);
    }
  });
});

const session: Scrimmage = {
  date: "2030-01-06",
  startsAt: movie.startsAt,
  endsAt: movie.startsAt + movie.seconds,
  rink: "Rink",
  opponent: movie.opponent,
  offensive: 50,
  myNumber: 0,
  skaters: [
    {
      number: 0,
      role: "skater",
      url: "",
      seconds: 15,
      shifts: 2,
      longest: 10,
      goalsFor: 1,
      goalsAgainst: 0,
      partners: [],
      shiftStarts: [10, 30],
      shiftSeconds: [5, 10],
      estimatedEdges: 1,
    },
  ],
  goals: [
    { at: 29.25, watchAt: 14, forTeam: false },
    { at: 10.75, watchAt: 0, forTeam: true, onIce: [0, 8], unmatched: 1 },
  ],
};
const play: ReplayPlay = {
  start: 4,
  end: 19,
  title: "First pass",
  focus: "Outlet",
  cue: "Look up",
  counter: "Close the lane",
  limit: "One angle",
  drill: 1,
  count: 2,
  rep: "Switch roles",
  steps: [6, 12, 17].map((seconds) => ({
    seconds,
    title: "Pass",
    read: "Pressure",
    action: "Move",
    marks: [],
  })),
};
function highlight(kind: ReplayHighlight["kind"], at: number): ReplayHighlight {
  return { kind, at, before: at - 1, after: at + 1 };
}
const highlights = [
  highlight("shot", 7),
  highlight("pass", 10),
  highlight("goal", 15),
  highlight("contact", 20),
];
function timeline() {
  const coaching = projected({
    personal: [
      finding(
        "touch",
        clip("catch", [sample(9.6, 10.3), sample(14.2, 15.1)], { print: blue }),
      ),
    ],
  });
  const groups = events(session, "0", [play], coaching);
  const log = gameLog(groups, ranges(index), highlights);
  return { log, groups };
}

describe("Game timeline", () => {
  it("keeps the unidentified count when no jersey could be read on a goal", () => {
    const goal = { at: 0, forTeam: true, unmatched: 2, onIce: [] };
    const groups = events({ ...session, goals: [goal] }, undefined, [], []);
    const { goals } = gameLog(groups, ranges(index));
    expect(goals).toMatchObject([
      { stamp: 0, detail: "On ice, 2 unidentified" },
    ]);
  });

  it("keeps a scored goal and a video observation at that same instant independently selectable", () => {
    const groups = events(session, undefined, [], []);
    const items = [highlight("goal", 10.75)];
    expect(validHighlights(items, index)).toBe(true);
    const log = gameLog(groups, ranges(index), items);
    expect(log.goals.map(jumpId)).toEqual(
      gameLog(groups, ranges(index)).goals.map(jumpId),
    );
    expect(new Set(log.entries.map(jumpId)).size).toBe(log.entries.length);
  });

  it("keeps distinct authored plays with a common lead-in independently selectable", () => {
    const plays = [
      play,
      { ...play, title: "Second pass", steps: play.steps.slice(1) },
    ];
    expect(validPlays(plays, movie.seconds)).toBe(true);
    const log = gameLog(events(undefined, undefined, plays, []), ranges(index));
    expect(log.entries.map(atEvent)).toEqual([12, 17]);
    const ids = log.entries.map(jumpId);
    expect(new Set(ids).size).toBe(2);
    const rebuilt = gameLog(
      events(session, "0", plays, []),
      ranges(index),
      highlights,
    );
    expect(
      within(rebuilt, { start: 15, end: 18 })
        .filter((e) => e.play)
        .map(jumpId),
    ).toEqual([ids[1]]);
  });

  it("orders every source by event time, independent of playback lead-in or end", () => {
    expect(validPlays([play], movie.seconds)).toBe(true);
    expect(validHighlights(highlights, index)).toBe(true);
    const { log } = timeline();
    expect(log.entries.map(atEvent)).toEqual([
      7, 9.6, 10, 10, 10.75, 10.8, 12, 14.2, 15, 20, 29.25, 30,
    ]);
    expect(log.entries.filter((e) => e.highlight).map((e) => e.name)).toEqual([
      "Shot",
      "Completed pass",
      "Goal on video",
      "Contact to review",
    ]);
    expect(log.entries.find((e) => e.moment)).toMatchObject({
      at: 8,
      stamp: 10.8,
      end: 17,
    });
    expect(log.entries.find((e) => e.play)).toMatchObject({
      at: 4,
      stamp: 12,
      end: 19,
    });
    expect(log.goals).toMatchObject([
      {
        at: 0,
        stamp: 10.75,
        name: "Goal for, 1–0",
        detail: "On ice, #0, #8, 1 unidentified",
      },
      { at: 14, stamp: 29.25, name: "Goal against, 1–1" },
    ]);
    expect(new Set(log.entries.map(jumpId)).size).toBe(log.entries.length);
  });

  it("clips control to the first shift but selects all other events by their actual instant", () => {
    const { log } = timeline();
    const scope = shiftWindow(log.shifts[0], movie.seconds);
    expect(scope).toEqual({ start: 10, end: 15 });
    const selected = within(log, scope);
    expect(selected.map(atEvent)).toEqual([10, 10, 10, 10.75, 10.8, 12, 14.2]);
    expect(selected.filter((e) => e.control)).toMatchObject([
      { at: 10, end: 10.3, shirt, detail: "0:10.0–0:10.3" },
      { at: 14.2, end: 15, shirt, detail: "0:14.2–0:15.0" },
    ]);
    expect(selected.filter((e) => e.goal).map((e) => e.at)).toEqual([0]);
    expect(
      selected.filter((e) => e.highlight).map((e) => e.highlight?.kind),
    ).toEqual(["pass"]);
    expect(within(log, { start: 10.3, end: 14.2 }).some((e) => e.control)).toBe(
      false,
    );
    expect(
      within(log)
        .filter((e) => e.control)
        .map((e) => [e.at, e.end]),
    ).toEqual([
      [9.6, 10.3],
      [14.2, 15.1],
    ]);
  });

  it("only offers continuous playback for ordered shifts with complete footage", () => {
    const { shifts } = timeline().log,
      spans = ranges(index);
    const out = shiftSeries(shifts, spans);
    expect(out).toEqual([
      { start: 10, end: 15 },
      { start: 30, end: 40 },
    ]);
    expect(
      shiftSeries(shifts, [
        { start: 10, end: 15 },
        { start: 30, end: 40 },
      ]),
    ).toEqual(out);
    expect(shiftSeries(shifts.slice(0, 1), spans)).toBeUndefined();
    expect(shiftSeries(shifts.slice().reverse(), spans)).toBeUndefined();
    expect(
      shiftSeries(
        shifts.map((s) => ({ ...s, at: 10 })),
        spans,
      ),
    ).toBeUndefined();
    expect(
      shiftSeries(shifts, [{ start: 10, end: 39.999999 }]),
    ).toBeUndefined();
    expect(
      shiftSeries(shifts, [
        { start: 10, end: 30 },
        { start: 30.5, end: 40 },
      ]),
    ).toBeUndefined();
  });
  it("collects the entire night's shifts on the recorded action clock, with clipped control", () => {
    const { log } = timeline();
    const selected = duringShifts(log);
    expect(selected.map(atEvent)).toEqual([10, 10, 10.75, 10.8, 12, 14.2]);
    expect(selected.filter((j) => j.control).map((j) => [j.at, j.end])).toEqual(
      [
        [10, 10.3],
        [14.2, 15],
      ],
    );
    expect(selected.map((j) => j.shift)).toEqual(Array(6).fill(undefined));
    expect(log.shifts.map((j) => shiftDetail(log, j))).toEqual([
      "0:05 long, 1 goal for, 3 moments",
      "0:10 long",
    ]);
    // Use the score clock, even when the earlier watch link is outside.
    expect(
      shiftDetail(log, { at: 29, end: 30, shift: 0, name: "Shift 1" }),
    ).toBe("1 goal against");
    expect(
      shiftDetail(log, { at: 10, end: 29.25, shift: 0, name: "Shift 1" }),
    ).not.toContain("against");
    const extra = {
      ...log.shifts[0],
      name: "Overlap",
      shift: 1,
      at: 12,
      end: 16,
    };
    const merged = duringShifts({
      ...log,
      shifts: [...log.shifts.slice(0, 1), extra],
    });
    expect(merged.map(atEvent)).toEqual([10, 10, 10.75, 10.8, 12, 14.2, 15]);
    expect(new Set(merged.map(jumpId)).size).toBe(merged.length);
    expect(log.shifts[0]?.end).toBe(15);
  });
  it("renders the shift timeline using event clocks without repeating shift rows", () => {
    const { log, groups } = timeline();
    const html = renderToStaticMarkup(
      <EventsPanel
        desk={
          {
            id: "reel",
            groups,
            log,
            scope: shiftWindow(log.shifts[0], movie.seconds),
            shift: 0,
            eventFilter: "all",
            state: { seconds: 0, playing: false },
          } as unknown as EventsDesk
        }
      />,
    );
    expect(html).toContain("Watch shift, 0:10–0:15");
    expect(html).toContain("1 estimated start or end");
    expect(html).toContain("Goal for, 1–0");
    expect(html).toContain("First pass");
    expect(html).toContain("0:12");
    expect(html).not.toContain("0:04");
    expect(html).not.toContain("0:08");
    expect(html).not.toContain("0:00");
    expect(html).not.toContain("Goal against");
    expect(html).not.toContain("Goal on video");
    expect(html).not.toContain("Contact to review");
  });

  it("shows the goals of a league game in the same row, and never beside those set by hand", () => {
    const found = [
      { at: 0, stamp: 8, forTeam: true, score: "1–0" },
      { at: 5, stamp: 30, forTeam: false },
    ];
    expect(validGoals(found, 60)).toBe(true);
    for (const wrong of [
      null,
      [...found].reverse(),
      [{ ...found[0], at: 9 }],
      [{ ...found[0], stamp: 60 }],
      [{ ...found[0], score: "won" }],
      [{ ...found[0], forTeam: undefined }],
    ])
      expect(validGoals(wrong, 60)).toBe(false);
    const { goals } = gameLog(
      events(undefined, undefined, [], [], found),
      ranges(index),
    );
    expect(goals).toEqual([
      { at: 0, stamp: 8, forTeam: true, goal: true, name: "Goal for, 1–0" },
      { at: 5, stamp: 30, forTeam: false, goal: true, name: "Goal against" },
    ]);
    expect(goals.map(jumpId)).toEqual(["goal-8", "goal-30"]);
    expect(events(session, undefined, [], [], found)).toEqual(
      events(session, undefined, [], []),
    );
  });

  it("shows a goal of the sheet and the one seen on the film as one row, with the clip of the one seen", () => {
    const found = [
      { at: 0, stamp: 20, forTeam: true, score: "1–0" },
      { at: 10, stamp: 35, forTeam: false, score: "1–1" },
    ];
    const seen = (at: number, kind: ReplayHighlight["kind"] = "goal") =>
      ({ kind, before: at - 1, at, after: at + 1 }) as ReplayHighlight;
    const log = (highlights: ReplayHighlight[]) =>
      gameLog(
        events(undefined, undefined, [], [], found),
        ranges(index),
        highlights,
      );
    const both = log([seen(12), seen(18), seen(34, "shot"), seen(51)]);
    expect(both.entries.map((e) => [e.name, atEvent(e), jumpId(e)])).toEqual([
      ["Goal on video", 12, "highlight-goal-12"],
      ["Goal for, 1–0", 18, "highlight-goal-18"],
      ["Shot", 34, "highlight-shot-34"],
      ["Goal against, 1–1", 35, "goal-35"],
      ["Goal on video", 51, "highlight-goal-51"],
    ]);
    expect(both.goals).toEqual(both.entries.filter((e) => e.goal));
    expect(both.goals[0]?.highlight).toEqual(seen(18));
    // The clip can come up to 15 seconds after the goal, and goes to the nearer one.
    expect(log([seen(29), seen(50)]).goals.map(atEvent)).toEqual([20, 29]);
    expect(log([seen(50)]).goals.map(atEvent)).toEqual([20, 50]);
    // One seen is one goal, also where two of the sheet lie around it.
    expect(log([seen(19)]).entries.map((e) => [e.name, !!e.highlight])).toEqual(
      [
        ["Goal for, 1–0", true],
        ["Goal against, 1–1", false],
      ],
    );
  });

  it("only offers shifts for the selected jersey and caps the last window at the movie end", () => {
    for (const number of [undefined, "8"]) {
      const log = gameLog(events(session, number, [], []), ranges(index));
      expect(log.shifts).toEqual([]);
      expect(log.goals).toHaveLength(2);
    }
    const { log } = timeline();
    expect(log.shifts.map((s) => s.name)).toEqual([
      "Shift 1, #0",
      "Shift 2, #0",
    ]);
    expect(shiftWindow(log.shifts[1], 33)).toEqual({ start: 30, end: 33 });
    expect(shiftWindow(log.shifts[1], 30)).toBeUndefined();
    expect(shiftWindow(log.goals[0], 60)).toBeUndefined();
    for (const end of [undefined, 9, 10]) {
      expect(
        shiftWindow({ name: "Shift", shift: 0, at: 10, end }, 60),
      ).toBeUndefined();
    }
  });
});
