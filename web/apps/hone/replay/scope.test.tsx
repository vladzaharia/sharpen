import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Slab } from "../../../../packages/ui/src/slab";
import type { MotionPoint } from "../../../../src/team/coaching/replay-motion";
import {
  printKey,
  printLabel,
  printNumber,
} from "../../../../src/team/coaching/replay-print";
import type { Film } from "../../../../src/team/film-types";
import { nextMoment, reviewEvents } from "./event-filter";
import { type EventsDesk, EventsPanel } from "./events";
import { activeControl, atEvent, gameLog, shiftWindow } from "./game-log";
import { IceMap } from "./ice-map";
import type { Moment } from "./moments";
import { MotionChart } from "./motion-chart";
import { Overview } from "./overview";
import { Player } from "./player";
import { routeData, skatePath } from "./route-data";
import { canUseShifts, mapReview } from "./scope";
import { events, type Jump } from "./timeline";
import type { Way } from "./way";

const blue = printKey(19, 9);
const purple = printKey(85, 11);
const otherKit = printKey(19, 11);
const zero = printKey(0, 9);
const report: Film = {
  number: 19,
  role: "skater",
  url: "",
  shifts: 1,
  seconds: 8,
  longest: 8,
  goalsFor: 1,
  goalsAgainst: 0,
  partners: [],
};
function cue(
  name: string,
  decision: number,
  extra: Partial<Moment> = {},
): Jump {
  return {
    name,
    at: 0,
    stamp: decision,
    end: 10,
    moment: {
      id: name,
      scope: "You",
      key: "touch",
      start: 0,
      end: 10,
      decision,
      matched: true,
      goalie: false,
      hits: 1,
      seen: 1,
      unclear: 0,
      ...extra,
    },
  };
}

const personal = cue("My reception", 2, {
  print: {
    number: 19,
    color: 9,
    seenAt: [1, 3],
    points: [
      [1200, 800],
      [1300, 810],
    ],
  },
  control: [{ start: 1.8, end: 2.2, control: "player" }],
});
const team = cue("Outlet support", 4, {
  scope: "Team",
  control: [{ start: 3, end: 4, control: "ours" }],
});

// The one color the server gives this reader charts for. Nothing: every one.
const server = vi.hoisted((): { only?: number; charted: unknown[] } => ({
  charted: [],
}));
// Only the two already-authorized sets of observations are simulated.
vi.mock("./sightings", async (original) => ({
  ...(await original<typeof import("./sightings")>()),
  useSightings: () => ({
    catalog: new Map([
      [blue, [2]],
      [purple, [2]],
      [otherKit, [2]],
    ]),
    loading: false,
    only: server.only,
  }),
}));
vi.mock("./motion-chart.css?url", () => ({ default: "/chart.css" }));
vi.mock("./surface.css?url", () => ({ default: "/surface.css" }));
vi.mock("../../../offline/signal", async (original) => ({
  ...(await original<typeof import("../../../offline/signal")>()),
  useSignal: () => ({ on: true }),
}));
vi.mock("../../../shell/styles", () => ({ Styles: () => null }));
const opens = vi.hoisted((): { way: Way } => ({ way: "film" }));
vi.mock("./way", async (original) => ({
  ...(await original<typeof import("./way")>()),
  firstWay: () => opens.way,
}));
vi.mock("./route-load", () => ({
  useMotion: (...[, , , key]: unknown[]): { rows: MotionPoint[] } => {
    server.charted.push(key);
    return { rows: [[2_000_000, 1, 40, 15, 0, 0]] };
  },
}));
vi.mock("../../../../packages/ui/src/slab", async (original) => {
  const slab =
    await original<typeof import("../../../../packages/ui/src/slab")>();
  return { ...slab, Slab: vi.fn(slab.Slab) };
});

/** The events panel beside a film that stands at its start. */
function panel(desk: Partial<EventsDesk>) {
  return renderToStaticMarkup(
    <EventsPanel
      desk={{
        id: "game-example",
        log,
        groups,
        highlights: undefined,
        eventFilter: "all",
        setEventFilter: vi.fn(),
        observations: undefined,
        showPlayer: true,
        shirt: undefined,
        skater: undefined,
        mine: undefined,
        scope: undefined,
        shift: undefined,
        chooseShift: vi.fn(),
        current: undefined,
        running: false,
        sequenceKey: undefined,
        setQueue: vi.fn(),
        pick: vi.fn(),
        watch: vi.fn(),
        state: { seconds: 0, playing: false },
        ...desk,
      }}
    />,
  );
}

function page(way: Way, selection?: number | null) {
  opens.way = way;
  return renderToStaticMarkup(
    <Player
      id="game-example"
      at={2}
      playerView
      bookmark={{
        game: "game-example",
        at: 2,
        chart: { mode: "heat", selection, marks: false, trail: false },
      }}
      index={{
        version: 1,
        lens: [0, 18, 0],
        seconds: 10,
        parts: [{ index: 0, start: 0, seconds: 10 }],
      }}
      plays={[]}
      jumps={[personal, team]}
      recap={report}
      load={async () => {
        throw Error("Unexpected film request");
      }}
      unavailable={vi.fn()}
    />,
  );
}
/** The rink, the clips beside the film, and everything that happened. */
function player(selection?: number | null) {
  return {
    map: page("heat", selection),
    main: page("film", selection),
    events: page("events", selection),
  };
}

const both = gameLog(events(undefined, undefined, [], [personal, team]), [
  { start: 0, end: 10 },
]);
const seen: MotionPoint[] = [[2_000_000, 1, 40, 15, 0, 0]];
/** The lanes of one jersey, as the sheet beside its map shows them. */
function chart(
  log: ReturnType<typeof gameLog>,
  points: MotionPoint[],
  shirt: number,
  now: number,
  scope?: { start: number; end: number },
) {
  return renderToStaticMarkup(
    <MotionChart
      route={routeData(points, scope, log, shirt)}
      log={log}
      scope={scope}
      seconds={10}
      now={now}
      seek={vi.fn()}
      pick={vi.fn()}
    />,
  );
}

describe("Comparing jerseys in Player view", () => {
  const empty = (
    catalog: Map<number, number[]>,
    extra: { hint?: number; shirt?: number; points?: [] } = {},
  ) =>
    renderToStaticMarkup(
      <IceMap
        findPuck={async () => null}
        showPuck={false}
        paths={[]}
        log={both}
        seconds={10}
        catalog={catalog}
        loading={false}
        mode="trail"
        now={0}
        seek={vi.fn()}
        pick={vi.fn()}
        choose={vi.fn()}
        {...extra}
      />,
    );
  const buttons = (map: string) => map.match(/<button/g)?.length ?? 0;

  it("says a film without positions has none yet, with nothing to press", () => {
    const map = empty(new Map(), { hint: 19 });
    expect(map).toContain("<p>No positions yet</p>");
    expect(buttons(map)).toBe(0);
  });

  it("says nobody is picked and offers the pick", () => {
    const map = empty(new Map([[purple, [2]]]), { hint: printNumber(purple) });
    expect(map).toContain("<p>No jersey picked</p>");
    expect(map).toContain(printLabel(purple));
    expect(map).toContain("Pick a jersey");
    expect(buttons(map)).toBe(2);
  });

  it("names the number that has no positions and offers one way on", () => {
    const map = empty(new Map([[purple, [2]]]), { hint: 19 });
    expect(map).toContain("<p>No positions for #19</p>");
    expect(buttons(map)).toBe(1);
    expect(map).not.toMatch(/Pick a jersey, now|Follow/);
  });

  it("says the same on the ice for a picked jersey with none", () => {
    const map = empty(new Map([[purple, [2]]]), { shirt: purple, points: [] });
    expect(map).toContain('class="hone-rink__sheet"');
    expect(map).toContain(`<p>No positions for #${printNumber(purple)}</p>`);
  });

  it.each([purple, otherKit])(
    "keeps personal events off the map of shirt %i",
    (key) => {
      const { map, main, events } = player(key);
      const view = mapReview(both, seen, key, false);
      const lanes = chart(view.log, view.points ?? [], key, 2);
      expect(lanes).not.toContain('data-mark="player"');
      expect(lanes.match(/data-mark="cue"/g)).toHaveLength(1);
      expect(lanes).toContain('data-mark="ours"');
      expect(map).toContain(`Pick a jersey, now ${printLabel(key)}`);
      expect(map).not.toContain("Video estimates");
      expect(main).toContain("My reception");
      expect(events).toContain("Puck, 2");
      expect(main).toContain("Outlet support");
    },
  );

  it("restores the grounded jersey on return without borrowing the manual selection", () => {
    for (const selected of [undefined, blue]) {
      const { map, main } = player(selected);
      expect(main).toContain("Video estimates · #19 · Blue");
      expect(map).toContain("Pick a jersey, now #19 · Blue");
    }
    const view = mapReview(both, seen, blue, false);
    const lanes = chart(view.log, view.points ?? [], blue, 2);
    expect(lanes).toContain('data-mark="player"');
    expect(lanes).toContain('data-mark="personal"');
    expect(player(null).main).toContain("Video estimates · #19");
  });

  it("does not assign a report color using #0, a saved choice or a different player's print", () => {
    const shift = (grounded?: number, comparing?: number) =>
      renderToStaticMarkup(
        <Overview
          report={{ ...report, number: 0 }}
          scope={{ start: 0, end: 5 }}
          shift={0}
          goals={[]}
          grounded={grounded}
          comparing={comparing}
        />,
      );
    expect(shift()).toContain("Shift 1 · #0");
    expect(shift(blue)).not.toContain("Blue");
    expect(shift(undefined, zero)).toBe("");
    expect(shift(blue, blue)).toBe("");
    expect(shift(zero, 0)).toBe("");
    expect(shift(zero, 85)).toBe("");
    expect(shift(zero, printKey(0, 11))).toBe("");
    expect(shift(zero, zero)).toContain("Shift 1 · #0 · Blue");
    expect(shift(zero)).toContain("Shift 1 · #0 · Blue");
  });

  it("rejects unknown, conflicting and malformed prints without restoring disputed control", () => {
    const items = [
      cue("Blue", 2, {
        print: { number: 0, color: 9 },
        control: [{ start: 1, end: 4, control: "player" }],
      }),
      cue("Purple", 3, {
        print: { number: 0, color: 11 },
        control: [{ start: 2, end: 3, control: "player" }],
      }),
      cue("Unknown", 5, {
        print: { number: 0 },
        control: [{ start: 5, end: 6, control: "player" }],
      }),
      cue("Missing", 6),
      cue("Malformed", 7, { print: { number: 100, color: 8 } }),
      cue("Opponent", 8, { scope: "Against visitors" }),
    ];
    const log = gameLog(
      [{ id: "moments", name: "Moments", items }],
      [{ start: 0, end: 10 }],
    );
    const scoped = mapReview(log, undefined, zero, false).log;
    expect(scoped.entries.filter((j) => j.moment).map((j) => j.name)).toEqual([
      "Blue",
      "Opponent",
    ]);
    expect(scoped.controls.map((c) => [c.start, c.end])).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(activeControl(scoped.controls, 2.5)).toBeUndefined();
    expect(activeControl(log.controls, 2.5)?.control).toBe("player");
    expect(mapReview(log, [], 0, false).log.controls).toEqual([]);
  });
});

describe("A reader who is given charts of one color alone", () => {
  it("is not offered one of another sweater, and it is not asked for", () => {
    server.only = 9;
    server.charted = [];
    const ours = page("heat", blue);
    expect(ours).toContain(`Pick a jersey, now ${printLabel(blue)}`);
    expect(server.charted).toContain(blue);
    server.charted = [];
    const theirs = page("heat", purple);
    expect(theirs).not.toContain("Pick a jersey, now");
    expect(server.charted).not.toContain(purple);
    server.only = 0;
    server.charted = [];
    expect(page("heat", blue)).not.toContain("Pick a jersey, now");
    expect(server.charted).not.toContain(blue);
    server.only = undefined;
  });
});

const shifts: Jump[] = [
  { shift: 0, at: 1, end: 2, name: "Shift 1 · #0" },
  { shift: 1, at: 2.1, end: 3, name: "Shift 2 · #0" },
  { shift: 2, at: 4, end: 4.4, name: "Shift 3 · #0" },
];
const print = { number: 0, color: 9 };
const groups = [
  { id: "shifts", name: "Shifts", items: shifts },
  {
    id: "moments",
    name: "Moments",
    items: [
      cue("Later decision", 3.5, {
        print,
        control: [
          { start: 0.5, end: 2.5, control: "player" },
          { start: 2.5, end: 4.2, control: "ours" },
          { start: 4.4, end: 5, control: "theirs" },
        ],
      }),
      cue("Turn", 2.1, { print }),
      cue("Other jersey", 2.2, { print: { number: 1, color: 9 } }),
      cue("Support", 4, { scope: "Team" }),
    ],
  },
  {
    id: "goals",
    name: "Goals",
    items: [
      { goal: true as const, at: 0, stamp: 1, name: "Early goal" },
      { goal: true as const, at: 1.8, stamp: 2, name: "Later goal" },
    ],
  },
];
const log = gameLog(
  groups,
  [{ start: 0, end: 10 }],
  [
    { kind: "shot", before: 1.9, at: 2.8, after: 3.1 },
    { kind: "pass", before: 2.8, at: 3, after: 3.2 },
  ],
);
const points: MotionPoint[] = [
  0.9, 1, 1.7, 1.9, 2, 2.1, 2.3, 3, 3.5, 4, 4.4,
].map((t) => [Math.round(t * 1e6), 7, 0, 0, 1, 1]);

describe("During shifts", () => {
  it("retains general plays on the action clock with their original lead-in", () => {
    const plays = events(
      undefined,
      undefined,
      [
        {
          start: 0,
          end: 5,
          title: "Outlet",
          focus: "Pressure",
          cue: "Check the wall",
          counter: "Close the lane",
          limit: "One angle",
          drill: 1,
          count: 2,
          rep: "Switch roles",
          steps: [0.5, 2.2, 3.5].map((seconds) => ({
            seconds,
            title: "Outlet",
            read: "Pressure",
            action: "Pass",
            marks: [],
          })),
        },
      ],
      [],
    );
    const original = gameLog([...groups, ...plays], [{ start: 0, end: 10 }]);
    const view = mapReview(original, points, purple, true);
    const jump = view.log.entries.find((j) => j.play);
    expect(jump).toBe(plays[0]?.items[0]);
    expect(jump).toMatchObject({ at: 0, stamp: 2.2, end: 5 });
  });

  it("leaves a chosen shift with the whole game, and keeps the kind", () => {
    const change = vi.fn();
    const choose = vi.fn();
    vi.mocked(Slab).mockClear();
    panel({
      eventFilter: "coach",
      setEventFilter: change,
      shift: 0,
      scope: shiftWindow(shifts[0], 10),
      chooseShift: choose,
    });
    const whose = vi
      .mocked(Slab)
      .mock.calls.find(([props]) => props.label === "Whose")?.[0];
    expect(whose?.value).toBe("ice");
    vi.stubGlobal("document", { hidden: true });
    whose?.onChange("ice");
    expect(change).toHaveBeenLastCalledWith("ice+coach");
    expect(choose).not.toHaveBeenCalled();
    whose?.onChange("game");
    expect(change).toHaveBeenLastCalledWith("coach");
    expect(choose).toHaveBeenCalledWith(undefined);
    vi.unstubAllGlobals();
  });

  it("marks the event that the film is at", () => {
    const lit = (seconds: number, current?: string) =>
      panel({ current, state: { seconds, playing: true } })
        .split("<li")
        .filter((row) => row.includes("aria-current"));
    expect(lit(0)).toHaveLength(0);
    const last = log.entries.findLast((e) => !e.control && !e.shift);
    expect(lit(10)).toHaveLength(1);
    expect(lit(10)[0]).toContain(last?.name);
  });

  it("uses the selected shifts for the heat map and chart on the full game clock", () => {
    const view = mapReview(log, points, zero, true);
    const html = renderToStaticMarkup(
      <IceMap
        {...view}
        shirt={zero}
        seconds={10}
        catalog={new Map([[zero, [1]]])}
        loading={false}
        mode="heat"
        now={2.05}
        seek={vi.fn()}
        pick={vi.fn()}
        choose={vi.fn()}
      />,
    );
    expect(html).toContain("6 positions");
    const lanes = chart(view.log, view.points ?? [], zero, 2.05);
    expect(lanes).toContain('viewBox="0 0 10 32"');
    expect(lanes).toContain('data-mark="player" style="left:10%;width:10%"');
    expect(lanes).not.toContain('aria-current="time"');
    expect(lanes).not.toContain('data-mark="theirs"');
    expect(lanes.match(/data-mark="cue"/g)).toHaveLength(1);
    expect(lanes.match(/data-mark="highlight"/g)).toHaveLength(1);
  });

  it("requires the viewer to choose between both colors of a matching jersey", () => {
    const { map } = player(null);
    const buttons = map.split('aria-label="Matching jerseys"')[1];
    expect(buttons).toContain("#19 · Blue");
    expect(buttons).toContain("#19 · Purple");
    expect(buttons).not.toContain("#85");
    expect(player(blue).map).not.toContain("Matching jerseys");
  });

  it("advances between coaching decisions in the same shift and sweater filter", () => {
    const cue2 = cue("New read", 6, { print: personal.moment?.print });
    const other = cue("Other", 5, {
      print: { number: 19, color: 11, seenAt: [4, 5] },
    });
    const sample = gameLog(
      events(undefined, undefined, [], [personal, team, other, cue2]),
      [{ start: 0, end: 10 }],
    );
    const here: MotionPoint[] = [
      [2000000, 1, 40, 15, 0, 0],
      [5000000, 1, 40, 15, 0, 0],
      [6000000, 1, 40, 15, 0, 0],
    ];
    const first = "My reception";
    expect(nextMoment(reviewEvents(sample, "all"), first)?.moment?.id).toBe(
      team.moment?.id,
    );
    expect(nextMoment(reviewEvents(sample, "mine"), first)?.moment?.id).toBe(
      "Other",
    );
    expect(
      nextMoment(reviewEvents(sample, "all", { start: 2, end: 4 }), first),
    ).toBeUndefined();
    expect(
      nextMoment(reviewEvents(sample, "visible", undefined, here, blue), first)
        ?.moment?.id,
    ).toBe("New read");
    expect(
      nextMoment(
        reviewEvents(sample, "visible", undefined, here, otherKit),
        first,
      ),
    ).toBeUndefined();
    expect(
      nextMoment(
        reviewEvents(sample, "visible", undefined, undefined, blue),
        first,
      ),
    ).toBeUndefined();
  });

  it("keeps the main shift timeline independent of the mapped jersey except for In view", () => {
    const render = (eventFilter: string, shirt: number) =>
      panel({ eventFilter, observations: points, shirt });
    const ice = render("ice", purple);
    expect(ice).toContain("My shifts");
    expect(ice).toContain("Shift 1");
    expect(ice).toContain("Turn");
    expect(ice).toContain("Other jersey");
    expect(ice).not.toContain("Later decision");
    expect(ice).not.toContain("Later goal");
    expect(render("ice+puck", purple)).toContain("You controlled the puck");
    const visible = render("visible", purple);
    expect(visible).toContain("#85 · Purple in view");
    expect(visible).not.toContain("Turn");
    expect(visible).toContain("Support");
    expect(render("visible+puck", purple)).not.toContain(
      "You controlled the puck",
    );
    expect(render("visible", zero)).toContain("Later decision");
  });

  it("applies only to a timeline with usable boundaries, outside a single shift or study", () => {
    expect(canUseShifts(log)).toBe(true);
    expect(canUseShifts(log, shiftWindow(shifts[0], 10))).toBe(false);
    expect(canUseShifts(log, undefined, true)).toBe(false);
    expect(canUseShifts({ ...log, shifts: [] })).toBe(false);
    expect(
      canUseShifts({ ...log, shifts: [{ name: "Unknown", shift: 0, at: 0 }] }),
    ).toBe(false);
    const full = mapReview(log, points, zero, false);
    expect(full.points).toBe(points);
    expect(full.log.controls).toEqual(log.controls);
    expect(full.log.entries.some((j) => j.name === "Later decision")).toBe(
      true,
    );
  });

  it("clips partial controls across gaps even when the citing decision is outside every shift", () => {
    const view = mapReview(log, points, zero, true).log;
    const intervals = [
      ["player", 1, 2],
      ["player", 2.1, 2.5],
      ["ours", 2.5, 3],
      ["ours", 4, 4.2],
    ];
    expect(view.controls.map((c) => [c.control, c.start, c.end])).toEqual(
      intervals,
    );
    expect(
      view.entries
        .filter((j) => j.control)
        .map((j) => [j.control, j.at, j.end]),
    ).toEqual(intervals);
    expect(view.entries.filter((j) => !j.control).map(atEvent)).toEqual([
      1, 2.1, 2.8, 4,
    ]);
    expect(view.goals).toMatchObject([{ at: 0, stamp: 1 }]);
    expect(activeControl(view.controls, 1)?.shirt).toBe(zero);
    for (const t of [0.999999, 2, 2.099999, 3, 4.2, 4.4])
      expect(activeControl(view.controls, t)).toBeUndefined();
    expect(activeControl(log.controls, 2)?.shirt).toBe(zero);
    expect(
      mapReview(log, points, purple, true).log.controls.map((c) => c.control),
    ).toEqual(["ours", "ours"]);
  });

  it("breaks paths at short gaps, keeps isolated sightings and never rewrites the full route", () => {
    const original = structuredClone(points);
    const view = mapReview(log, points, zero, true);
    const route = routeData(view.points ?? [], undefined, view.log, zero);
    expect(route.dots.map((p) => p[0] / 1e6)).toEqual([
      1, 1.7, 1.9, 2.1, 2.3, 4,
    ]);
    expect(route.held.map((p) => p[0] / 1e6)).toEqual([1, 1.7, 1.9, 2.1, 2.3]);
    expect(route.decisions.map(({ j }) => j.name)).toEqual(["Turn"]);
    expect(route.runs.map((r) => r.num)).toEqual([1, 2, 2, 1]);
    expect(skatePath(route.rows, 2.3).map((p) => p[0])).toEqual([
      2100000, 2300000,
    ]);
    expect(route.rows.at(-1)?.slice(4)).toEqual([0, 0]);
    expect(points).toEqual(original);
    expect(mapReview(log, undefined, zero, true).points).toBeUndefined();
  });

  it("unions overlapping and touching windows and cuts even a one-microsecond gap", () => {
    const samples: MotionPoint[] = [
      [0, 1, 0, 0, 0, 1],
      [200000, 1, 10, 0, 1, 1],
      [400000, 1, 20, 0, 1, 1],
      [600000, 1, null, null, 1, 0],
    ];
    const overlaps = [
      { shift: 0, name: "One", at: 0, end: 0.2 },
      { shift: 1, name: "Two", at: 0.2, end: 0.45 },
      { shift: 2, name: "Three", at: 0.3, end: 0.5 },
      { shift: 3, name: "Four", at: 0.500001, end: 0.600001 },
    ];
    const view = mapReview({ ...log, shifts: overlaps }, samples, zero, true);
    expect(view.points).toEqual([
      samples[0],
      samples[1],
      [400000, 1, 20, 0, 1, 0],
      [600000, 1, null, null, 0, 0],
    ]);
  });
});
