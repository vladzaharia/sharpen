import type { MouseEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Button } from "../../../../packages/ui/src";
import type { MotionPoint } from "../../../../src/team/coaching/replay-motion";
import { printKey } from "../../../../src/team/coaching/replay-print";
import type { ReplayPuckPath } from "../../../../src/team/coaching/replay-puck";
import type { ControlWindow } from "../../../../src/team/coaching/topics";
import { gameLog, type Log } from "./game-log";
import type { Moment } from "./moments";
import { MotionChart } from "./motion-chart";
import { routeData } from "./route-data";
import type { Jump, Window } from "./timeline";

vi.mock("./motion-chart.css?url", () => ({ default: "/motion-chart.css" }));
vi.mock("../../../../packages/ui/src", async (original) => {
  const ui = await original<typeof import("../../../../packages/ui/src")>();
  return { ...ui, Button: vi.fn(ui.Button) };
});

const shirt = printKey(0, 9);
const points: MotionPoint[] = [
  [10_000_000, 1, 0, 0, 0, 1],
  [10_200_000, 1, 120, 90, 1, 0],
  [10_400_000, 1, null, null, 0, 0],
  [12_000_001, 1, -400, 8, 0, 0],
  [14_000_000, 2, 500, 200, 0, 0],
];
const frame = { start: 10, end: 14 };
const shift: Jump = { name: "Shift 1", shift: 0, at: 10, end: 14 };
const goal: Jump = { name: "Goal for", at: 0, stamp: 11, goal: true };
const play: Jump = {
  at: 8,
  stamp: 13,
  end: 16,
  name: "First pass",
  play: {
    start: 8,
    end: 16,
    title: "First pass",
    focus: "Outlet",
    cue: "Look up",
    counter: "Close the lane",
    limit: "One angle",
    drill: 1,
    count: 2,
    rep: "Switch roles",
    steps: [],
  },
};
function cue(
  id: string,
  decision: number,
  changes: Partial<Moment> = {},
): Jump {
  const moment: Moment = {
    id,
    start: 5,
    end: 18,
    decision,
    scope: "You",
    key: "touch",
    matched: true,
    goalie: false,
    hits: 1,
    seen: 1,
    unclear: 0,
    print: { number: 0, color: 9 },
    ...changes,
  };
  return {
    name: id,
    at: moment.start,
    stamp: decision,
    end: moment.end,
    moment,
  };
}
function log(items: Jump[], at: number[] = []) {
  return gameLog(
    [{ id: "plays", name: "Plays", items }],
    [{ start: 0, end: 20 }],
    at.map((t) => ({ kind: "pass", at: t, before: t - 1, after: t + 1 })),
  );
}

function render({
  rows = points,
  data = log([]),
  scope,
  now = 10,
  seconds = 20,
  paths,
  key = shirt,
}: {
  rows?: MotionPoint[];
  data?: Log;
  scope?: Window;
  now?: number;
  seconds?: number;
  paths?: ReplayPuckPath[];
  key?: number;
} = {}) {
  vi.mocked(Button).mockClear();
  const seek = vi.fn<(t: number) => void>(),
    pick = vi.fn<(j: Jump) => void>();
  const findPuck = vi.fn<(t: number) => void>();
  const route = routeData(rows, scope, data, key);
  const html = renderToStaticMarkup(
    <MotionChart
      findPuck={findPuck}
      paths={paths}
      route={route}
      log={data}
      scope={scope}
      now={now}
      seconds={seconds}
      seek={seek}
      pick={pick}
    />,
  );
  function click(name: string, x?: number, hit?: number) {
    const handler = vi
      .mocked(Button)
      .mock.calls.find(([p]) => p["aria-label"] === name)?.[0].onClick;
    if (!handler) throw Error(`Missing ${name}`);
    handler({
      detail: x === undefined ? 0 : 1,
      clientX: x === undefined ? 0 : 100 + x * 400,
      target:
        hit === undefined
          ? undefined
          : { closest: () => ({ dataset: { jump: String(hit) } }) },
      currentTarget: {
        querySelector: () => ({
          getBoundingClientRect: () => ({ left: 100, width: 400 }),
        }),
      },
    } as unknown as MouseEvent<HTMLButtonElement>);
  }
  return { html, seek, pick, click, findPuck };
}

describe("Jersey timeline", () => {
  it("opens measured puck movement independently of jersey sightings, control, and play decisions", () => {
    const paths: ReplayPuckPath[] = [10, 11.000001].map((at) =>
      Array.from({ length: 5 }, (_, i) => [
        Math.round(at * 1e6) + i * 200000,
        1400 + i * 20,
        980,
        30 * i,
        10,
      ]),
    );
    const { html, click, seek, pick, findPuck } = render({
      paths,
      now: 10.799999,
    });
    expect(html).toContain('aria-label="Puck paths"');
    expect(html).not.toContain('aria-label="Puck control"');
    click("Puck paths");
    click("Puck paths", 0.5, 1);
    expect(findPuck.mock.calls).toEqual([[10], [11.000001]]);
    expect(seek).not.toHaveBeenCalled();
    expect(pick).not.toHaveBeenCalled();
    expect(
      render({ paths, scope: { start: 10.8, end: 11.000001 } }).html,
    ).not.toContain('aria-label="Puck paths"');
  });
  it("labels the interactive rows, keeps the clock out of the live region and omits empty lanes", () => {
    const { html } = render({ scope: frame, now: 11 });
    expect(html).toContain('href="/motion-chart.css"');
    expect(html).toContain('aria-label="Jersey timeline"');
    expect(html).toContain('aria-label="Jersey sightings"');
    expect(html).toContain('aria-keyshortcuts="ArrowLeft ArrowRight Home End"');
    expect(html).toContain('role="status" aria-atomic="true"></span>');
    expect(html).toContain("Selection");
    expect(html).toContain("left:25%");
    expect(html).not.toMatch(
      /Puck control|Game moments|Coaching moments|Fit marks|Shift/,
    );
  });

  it("clips to the actual play, highlight or decision bounds on the absolute clock", () => {
    const scope = { start: 10.2, end: 12.000001 };
    const { html, seek, click } = render({
      scope,
      now: scope.end,
      data: log([shift], [10.2, 12.000001]),
    });
    expect(html).toContain("Selection");
    expect(html).toContain("0:10.2");
    expect(html).toContain("0:12.000001");
    expect(html).not.toContain("<b style=");
    expect(html.match(/data-mark="highlight"/g)).toHaveLength(1);
    click("Jersey sightings", 0);
    click("Jersey sightings", 1);
    expect(seek.mock.calls).toEqual([[10.2], [10.4]]);
  });

  it("draws linked runs only as far as the final measured frame, including broken links and camera-only sightings", () => {
    const { html } = render({ scope: frame });
    expect(html).toContain('d="M0 26v4M0 28H0.2M0.4 26v4M2.000001 26v4"');
    expect(html).toContain('d="M0 12v4M0.2 11v4M2.000001 16v4"');
    expect(html).not.toContain("0:14.2");
  });

  it("uses measured microseconds for clicks and keyboard activation, even across gaps", () => {
    const { click, seek, pick } = render({ scope: frame, now: 12.000001 });
    for (const x of [0, 0.04, 0.1, 0.3, 0.55, 1, undefined])
      click("Jersey sightings", x);
    expect(seek.mock.calls.flat()).toEqual([
      10, 10.2, 10.4, 10.4, 12.000001, 12.000001, 12.000001,
    ]);
    expect(pick).not.toHaveBeenCalled();
  });

  it("keeps an isolated camera observation seekable without assigning rink coordinates", () => {
    const { html, seek, click } = render({
      rows: [[0, 1, null, null, 0, 0]],
      now: 0,
    });
    expect(html).toContain('d="M0 26v4"');
    expect(html).toContain('d=""');
    click("Jersey sightings");
    expect(seek).toHaveBeenCalledWith(0);
  });

  it("offers the fit control only for clustered evidence in a full game", () => {
    const sparse = render({ seconds: 3600 }).html;
    expect(sparse).toContain("Fit marks");
    expect(sparse).toContain('aria-pressed="true"');
    expect(render({ scope: frame }).html).not.toContain("Fit marks");
    expect(render({ data: log([goal], [1, 19]) }).html).not.toContain(
      "Fit marks",
    );
  });

  it("does not invent positions for an empty, expired or invalid selection", () => {
    const data = log([goal]);
    expect(render({ rows: [], data }).html).toBe("");
    for (const scope of [
      { start: 10, end: 10 },
      { start: 15, end: 25 },
      { start: 12, end: 10 },
    ])
      expect(render({ data, scope }).html).toBe("");
    expect(render({ seconds: NaN }).html).toBe("");
  });

  it("keeps 30,000 exact observations in two SVG paths and one interactive row", () => {
    const rows = Array.from(
      { length: 30000 },
      (_, i): MotionPoint => [200000 * i, 1, 0, 0, 1, 1],
    );
    const { html, click, seek } = render({ rows, seconds: 6000 });
    expect(html.match(/<path /g)).toHaveLength(2);
    expect(html.match(/<button /g)).toHaveLength(1);
    expect(html).toContain('viewBox="0 0 6000 32"');
    click("Jersey sightings", 0.5);
    click("Jersey sightings", 1);
    expect(seek.mock.calls.flat()).toEqual([3000, 5999.8]);
  });
});

describe("Reviewed moments on the game clock", () => {
  it("uses a one-based shift title, maps the event instant, and returns the original jump with its lead-in", () => {
    const data = log(
      [shift, goal, play, { ...goal, stamp: 14 }],
      [10, 13.5, 14],
    );
    const { click, html, pick, seek } = render({ scope: frame, data });
    expect(html).toContain("Shift 1");
    expect(html).not.toContain("Selection");
    expect(html).toContain('data-mark="goal" style="left:25%"');
    expect(html).toContain('data-mark="cue" style="left:75%"');
    click("Game moments", 0);
    click("Game moments", 0.25);
    click("Game moments", 1);
    click("Coaching moments", 0.75);
    expect(pick.mock.calls.map(([j]) => j.stamp ?? j.at)).toEqual([
      10, 11, 13.5, 13,
    ]);
    expect(pick.mock.calls[1]?.[0]).toBe(goal);
    expect(pick.mock.calls[3]?.[0]).toBe(play);
    expect(seek).not.toHaveBeenCalled();
  });

  it("treats camera highlights, team cues and another print as context, with only the personal decision on this mapped shirt", () => {
    const own = cue("Mine", 10.05);
    const team = cue("Team pass", 10.1, { scope: "Team" });
    const different = cue("Other", 10.2, { print: { number: 0, color: 4 } });
    const camera = cue("Camera only", 10.4);
    const data = log([own, team, different, camera], [10.05]);
    const { html, click, pick } = render({ scope: frame, data });
    const plot = html.split('class="rm-key"')[0] ?? "";
    expect(plot.match(/data-mark="personal"/g)).toHaveLength(1);
    expect(plot.match(/data-mark="cue"/g)).toHaveLength(3);
    expect(plot.match(/data-mark="highlight"/g)).toHaveLength(1);
    expect(html).toContain("Your cue");
    click("Coaching moments", 0.0125);
    expect(pick).toHaveBeenCalledWith(own);
    expect(
      render({ scope: frame, data, key: printKey(1, 9) }).html,
    ).not.toContain("Your cue");
  });

  it("carries only clipped reviewed control, excluding both touching neighbors, with distinct symbols", () => {
    const control: ControlWindow[] = [
      { start: 9, end: 10, control: "loose" },
      { start: 9.5, end: 10.25, control: "player" },
      { start: 10.25, end: 10.5, control: "ours" },
      { start: 10.6, end: 10.7, control: "theirs" },
      { start: 10.700001, end: 11, control: "loose" },
      { start: 13.9, end: 15, control: "contested" },
      { start: 14, end: 16, control: "player" },
    ];
    const data = log([cue("Touch", 10, { control })]);
    const { html, click, pick, seek } = render({ data, scope: frame });
    for (const name of ["You", "Ours", "Theirs", "Loose", "Battle"])
      expect(html).toContain(`>${name}</span>`);
    expect(html).toContain('data-mark="player" style="left:0%;width:6.25%"');
    for (const x of [0, 0.06249975, 0.0625, 0.15, 0.17500025, 1])
      click("Puck control", x);
    expect(pick.mock.calls.map(([j]) => [j.control, j.at, j.end])).toEqual([
      ["player", 10, 10.25],
      ["player", 10, 10.25],
      ["ours", 10.25, 10.5],
      ["theirs", 10.6, 10.7],
      ["loose", 10.700001, 11],
      ["contested", 13.9, 14],
    ]);
    expect(seek).not.toHaveBeenCalled();
  });

  it("keeps a goal set by hand and a video goal individually tappable at the same clock", () => {
    const data = gameLog(
      [
        {
          id: "score",
          name: "Goals",
          items: [{ ...goal, eventId: "by-hand" }],
        },
      ],
      [frame],
      [{ kind: "goal", at: 11, before: 10.75, after: 11.5 }],
    );
    const { html, click, pick } = render({ data, scope: frame });
    expect(html).toContain('data-jump="0" data-mark="goal" style="left:25%"');
    expect(html).toContain(
      'data-jump="1" data-mark="videoGoal" style="left:25%"',
    );
    click("Game moments", 0.25, 1);
    click("Game moments", 0.25, 0);
    expect(pick.mock.calls.map(([j]) => j.name)).toEqual([
      "Goal on video",
      "Goal for",
    ]);
  });

  it("shows the current puck state only inside a measured half-open interval", () => {
    const control: ControlWindow[] = [
      { start: 9, end: 10.5, control: "ours" },
      { start: 10.500001, end: 11.5, control: "theirs" },
      { start: 11.5, end: 12, control: "contested" },
      { start: 13, end: 15, control: "loose" },
    ];
    const data = log([cue("Team", 10, { scope: "Team", control })]);
    function current(now: number) {
      return render({ data, scope: frame, now }).html.match(
        /data-mark="(\w+)" aria-current="time"/,
      )?.[1];
    }
    expect(current(9.999999)).toBeUndefined();
    expect(current(10)).toBe("ours");
    expect(current(10.499999)).toBe("ours");
    expect(current(10.5)).toBeUndefined();
    expect(current(10.500001)).toBe("theirs");
    expect(current(11.5)).toBe("contested");
    expect(current(12)).toBeUndefined();
    expect(current(13.999999)).toBe("loose");
    expect(current(14)).toBeUndefined();
  });

  it("keeps the original viewer's puck interval separate from a selected opponent", () => {
    const mine = cue("My catch", 10, {
      control: [{ start: 10, end: 10.5, control: "player" }],
    });
    const data = log([mine]);
    const { html, click, pick } = render({ data, key: printKey(0, 4) });
    expect(html).not.toContain("Your cue");
    click("Puck control");
    expect(pick.mock.calls[0]?.[0]).toMatchObject({ control: "player", shirt });
  });

  it("never paints a disputed or unreviewed gap as possession", () => {
    const a = cue("Team A", 10, {
      scope: "Team",
      control: [{ start: 10, end: 11, control: "ours" }],
    });
    const b = cue("Team B", 10, {
      scope: "Team",
      control: [{ start: 10.25, end: 10.75, control: "theirs" }],
    });
    const { html } = render({ scope: frame, data: log([a, b]) });
    expect(html).toContain('data-mark="ours" style="left:0%;width:6.25%"');
    expect(html).toContain('data-mark="ours" style="left:18.75%;width:6.25%"');
    expect(html).not.toContain('data-mark="theirs"');
  });
});
