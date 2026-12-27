import type { MouseEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Button } from "../../../../packages/ui/src";
import type { ReplayTick } from "../../../../src/team/coaching/replay-format";
import type {
  ClipMarker,
  Finding,
  JerseyPoints,
} from "../../../../src/team/coaching/topics";
import { decoderOffset, sameExposure } from "./clock";
import { JerseyFrames, jerseyFrames, personalJersey } from "./jersey-frames";
import { type Camera, camera, focusCamera, videoMesh } from "./lens";
import { moments } from "./moments";
import { mountSurface, pausedMarks, type ReplayFocus } from "./surface";

vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("./jersey-frames.css?url", () => ({ default: "/jersey-frames.css" }));
vi.mock("./lens", async (original) => ({
  ...(await original<typeof import("./lens")>()),
  videoMesh: vi.fn(),
}));
vi.mock("../../../../packages/ui/src", async (original) => {
  const ui = await original<typeof import("../../../../packages/ui/src")>();
  return { ...ui, Button: vi.fn(ui.Button) };
});

const spans = [{ start: 0, end: 90 }];
const seenAt: [number, number] = [35.2, 35.6];
const blue = { number: 0, color: 9, seenAt };
const points: JerseyPoints = [
  [1720, 986],
  [1951, 910],
];

describe("Reviewed jersey frames", () => {
  it("preselects only one available, positioned personal jersey on this replay", () => {
    const catalog = new Map([
      [900, [35.2]],
      [400, [35.2]],
      [996, [9]],
    ]);
    const marker = {
      scope: "You",
      start: 30,
      end: 38,
      print: { number: 0, color: 9, points, seenAt },
    };
    const mine = { moment: marker };
    const mapped = { number: 0, color: 9 };
    // The recording's own chart can locate this player even with no
    // individually reviewed play. Selecting another skater must not.
    expect(personalJersey([], catalog, 0, mapped)).toBe(900);
    expect(personalJersey([], catalog, undefined, mapped)).toBeUndefined();
    expect(personalJersey([], catalog, 96, mapped)).toBeUndefined();
    expect(personalJersey([], catalog, 0, { number: 0 })).toBeUndefined();
    expect(
      personalJersey([], catalog, 0, { number: 0, color: 0 }),
    ).toBeUndefined();
    expect(personalJersey([], new Map([[900, []]]), 0, mapped)).toBeUndefined();
    expect(
      personalJersey([mine], catalog, 0, { number: 0, color: 11 }),
    ).toBeUndefined();
    expect(personalJersey([mine], catalog, 0)).toBe(900);
    expect(personalJersey([mine, mine], catalog)).toBe(900);
    expect(personalJersey([mine], catalog, 96)).toBeUndefined();
    expect(personalJersey([mine], new Map())).toBeUndefined();
    expect(personalJersey([], catalog, 96)).toBeUndefined();
    for (const moment of [
      { ...marker, scope: "Team" },
      { ...marker, end: 35.6 },
      { ...marker, print: { ...marker.print, color: undefined } },
      { ...marker, print: { ...marker.print, points: undefined } },
      { ...marker, print: { ...marker.print, number: 100 } },
    ])
      expect(personalJersey([{ moment }], catalog)).toBeUndefined();
    for (const print of [
      { ...marker.print, color: 4 },
      { ...marker.print, number: 96 },
      { ...marker.print, color: 4, points: undefined },
    ]) {
      const rival = { moment: { ...marker, print } };
      expect(personalJersey([rival, mine], catalog)).toBeUndefined();
      expect(personalJersey([mine, rival], catalog)).toBeUndefined();
      expect(
        personalJersey(
          [mine, { moment: { ...rival.moment, scope: "Team" } }],
          catalog,
        ),
      ).toBe(900);
    }
  });
  it("keeps reused numbers distinct across kits and makes no color claim when omitted", () => {
    expect(jerseyFrames(blue, spans)).toEqual({
      label: "#0 · Blue",
      times: seenAt,
    });
    expect(jerseyFrames({ ...blue, color: 1 }, spans)?.label).toBe(
      "#0 · White",
    );
    expect(jerseyFrames({ number: 0, seenAt }, spans)?.label).toBe("#0");
    expect(jerseyFrames({ number: 99, color: 16, seenAt }, spans)?.label).toBe(
      "#99 · Lime",
    );
  });

  it("rejects malformed numbers and supplied invalid colors without falling back to a bare number", () => {
    for (const number of [
      -1,
      100,
      900,
      1.5,
      NaN,
      Infinity,
      "0",
      null,
      false,
      undefined,
    ])
      expect(
        jerseyFrames({ ...blue, number } as ClipMarker["print"], spans),
      ).toBeUndefined();
    for (const color of [-1, 0, 17, 9.5, NaN, Infinity, "9", null, false])
      expect(
        jerseyFrames({ ...blue, color } as ClipMarker["print"], spans),
      ).toBeUndefined();
  });

  it("requires exactly two finite, ordered game times", () => {
    expect(jerseyFrames(undefined, spans)).toBeUndefined();
    for (const pair of [
      undefined,
      null,
      [],
      [0],
      [0, 1, 2],
      "01",
      ["0", 1],
      [0, null],
      [-1, 1],
      [NaN, 1],
      [0, NaN],
      [-Infinity, 1],
      [0, Infinity],
      [2, 2],
      [2, 1],
    ])
      expect(
        jerseyFrames({ ...blue, seenAt: pair } as ClipMarker["print"], spans),
      ).toBeUndefined();
  });

  it("accepts 400 ms despite decimal subtraction error and rejects one microsecond less", () => {
    for (const first of [0, 35.2, 74.123456]) {
      const times: [number, number] = [first, first + 0.4];
      expect(jerseyFrames({ ...blue, seenAt: times }, spans)?.times).toEqual(
        times,
      );
      expect(
        jerseyFrames({ ...blue, seenAt: [first, first + 0.399999] }, spans),
      ).toBeUndefined();
    }
  });

  it("requires both citations inside the same half-open span without clamping or crossing a cut", () => {
    const [start, end] = seenAt;
    expect(
      jerseyFrames(blue, [
        { start: 0, end: 1 },
        { start, end: end + 1e-6 },
      ])?.times,
    ).toEqual(seenAt);
    for (const windows of [
      [],
      [{ start, end }],
      [{ start: start + 1e-6, end: 40 }],
      [
        { start, end: 35.4 },
        { start: 35.4, end: 40 },
      ],
      [
        { start, end: 35.4 },
        { start: 35.400001, end: 40 },
      ],
      [{ start: -1, end: 40 }],
      [{ start, end: Infinity }],
      [{ start: NaN, end: 40 }],
    ])
      expect(jerseyFrames(blue, windows)).toBeUndefined();
  });

  it("preserves the order of both native torso points, including the outermost pixels", () => {
    const corners: JerseyPoints = [
      [3839, 1919],
      [0, 0],
    ];
    expect(jerseyFrames({ ...blue, points: corners }, spans)).toEqual({
      label: "#0 · Blue",
      times: seenAt,
      points: corners,
    });
  });

  it("drops both pins when either point is damaged and keeps the reviewed times", () => {
    for (const bad of [
      [],
      [points[0]],
      [...points, points[0]],
      [null, points[1]],
      [points[0], [1]],
      [[-1, 0], points[1]],
      [[3840, 0], points[1]],
      [points[0], [0, 1920]],
      [points[0], [0, -1]],
      [points[0], [1, 0.5]],
      [[NaN, 0], points[1]],
      [[0, "1"], points[1]],
    ]) {
      const frames = jerseyFrames(
        { ...blue, points: bad } as ClipMarker["print"],
        spans,
      );
      expect(frames).toEqual({ label: "#0 · Blue", times: seenAt });
      expect(frames?.points).toBeUndefined();
    }
  });

  it("carries a citation only on this viewer's personal moment in the matching reel", () => {
    const movie = {
      id: "reel",
      game: "game",
      startsAt: 1,
      opponent: "Visitors",
      seconds: 90,
    };
    const clip: ClipMarker = {
      id: "sample",
      at: 35.4,
      angle: "rink",
      score: 90,
      matched: true,
      replay: { start: 34, end: 38 },
      reel: movie.id,
      print: { ...blue, points },
    };
    const totals = { hits: 1, seen: 1, unclear: 0 };
    const finding = (key: Finding["key"]): Finding => ({
      key,
      ...totals,
      games: [
        { id: movie.game, at: 1, title: "Game", ...totals, clips: [clip] },
      ],
    });
    const data = {
      plus: true,
      evidence: {
        personal: [finding("touch")],
        team: [finding("support")],
        players: [],
        matchups: [],
        scouts: [
          {
            id: "away",
            name: "Visitors",
            played: 1,
            last: 1,
            findings: [finding("scout0")],
          },
        ],
      },
    };
    const prints = (staff: boolean) =>
      moments(data, movie, staff).map((j) => j.moment?.print);
    expect(prints(false)).toEqual([clip.print, undefined, undefined]);
    expect(prints(true)).toEqual([undefined, undefined, undefined]);
    expect(moments({ ...data, plus: false }, movie)).toEqual([]);
    expect(moments(data, { ...movie, id: "replacement" })).toEqual([]);
  });
});

describe("Jersey frame controls", () => {
  it("keeps fractional clip seeks on the requested microsecond after decoder truncation", () => {
    const target = decoderOffset(37.4 - 35, 4.008);
    const head = Math.floor(target * 1e6) / 1e6;
    expect(head).toBe(2.4);
    expect(sameExposure(35 + head, 37.4)).toBe(true);
    expect(sameExposure(37.399999, 37.4)).toBe(false);
    expect(decoderOffset(0, 4.008)).toBe(0);
    expect(decoderOffset(0.5, 0.5000002)).toBe(0.5);
  });
  it("renders two visible, named clocks and freezes only the exact requested exposure", () => {
    const times: [number, number] = [61.123456, 61.523456];
    const frames = jerseyFrames({ ...blue, seenAt: times, points }, spans);
    if (!frames) throw Error("Expected a reviewed pair");
    const freeze = vi.fn();
    vi.mocked(Button).mockClear();
    const html = renderToStaticMarkup(
      <JerseyFrames frames={frames} freeze={freeze} />,
    );
    expect(html).toMatch(/<fieldset\b[^>]*aria-label="Jersey frames"/);
    expect(html).toContain(">Jersey #0 · Blue<");
    expect(html).not.toMatch(/aria-current|<video|<a\b/);
    expect(freeze).not.toHaveBeenCalled();
    const buttons = vi.mocked(Button).mock.calls;
    expect(buttons).toHaveLength(2);
    for (const [i, stamp] of ["1:01.1", "1:01.5"].entries()) {
      const props = buttons[i]?.[0];
      expect(html).toContain(`>${stamp}<`);
      expect(props?.["aria-label"]).toBe(`Show #0 · Blue at ${stamp}`);
      if (!props?.onClick || props.disabled)
        throw Error("Missing jersey action");
      props.onClick({} as MouseEvent<HTMLButtonElement>);
    }
    expect(freeze.mock.calls).toEqual([[times[0]], [times[1]]]);
  });

  it("marks just the selected step even when a neighboring frame displays the same timestamp", () => {
    const frames = jerseyFrames({ number: 0, seenAt: [0, 61] }, spans);
    if (!frames) throw Error("Expected a reviewed pair");
    for (const current of [0, 61, 0.02, 60.99, undefined]) {
      const html = renderToStaticMarkup(
        <JerseyFrames frames={frames} current={current} freeze={vi.fn()} />,
      );
      const selected =
        html.match(/<button\b[^>]*aria-current="step"[^>]*>[^<]*/g) ?? [];
      if (current === 0 || current === 61) {
        expect(selected).toHaveLength(1);
        expect(selected[0]).toContain(current === 0 ? ">0:00" : ">1:01");
      } else expect(selected).toHaveLength(0);
    }
  });
});

describe("Paused jersey inspection", () => {
  const wide = camera([-1.099375, 19.887729, 0.726473], [0, 18, 60]);
  if (!wide) throw Error("Expected a covered panorama");
  const focus: ReplayFocus = {
    seconds: 35.2,
    marks: [{ x: 1720, y: 986 }],
    framing: "jersey",
  };

  it("pins only the paused citation while ordinary lesson marks retain their timing tolerance", () => {
    expect(pausedMarks(focus, focus.seconds, true)).toEqual(focus.marks);
    expect(pausedMarks(focus, focus.seconds, false)).toEqual([]);
    for (const sign of [-1, 1]) {
      expect(pausedMarks(focus, focus.seconds + sign * 0.5e-6, true)).toEqual(
        focus.marks,
      );
      expect(pausedMarks(focus, focus.seconds + sign * 1e-6, true)).toEqual([]);
      const adjacent = focus.seconds + sign / 30;
      expect(pausedMarks(focus, adjacent, true)).toEqual([]);
      expect(pausedMarks({ ...focus, framing: "net" }, adjacent, true)).toEqual(
        focus.marks,
      );
    }
  });

  it("centers the reviewed torso from native pixels even when already visible or far from Auto", () => {
    expect(focusCamera(wide, focus.marks)).toBe(wide);
    for (const mark of [
      ...focus.marks,
      { x: 560, y: 900 },
      { x: 3280, y: 900 },
    ]) {
      const shot = focusCamera(wide, [mark], "jersey");
      if (!shot) throw Error("Expected a safe close-up");
      expect(shot.pose[2]).toBeCloseTo(26, 0);
      const center = shot.project(mark.x, mark.y);
      expect(center?.[0]).toBeCloseTo(0.5, 6);
      expect(center?.[1]).toBeCloseTo(0.5, 6);
      let margin = Infinity;
      for (const edge of [0, 1])
        for (let i = 0; i <= 32; i++)
          for (const [u, v] of [shot.uv(edge, i / 32), shot.uv(i / 32, edge)])
            margin = Math.min(margin, u, v, 1 - u, 1 - v);
      expect(margin).toBeGreaterThan(0);
    }
  });

  it("falls back to the full panorama at an unsafe edge instead of showing a different torso", () => {
    for (const mark of [
      { x: 0, y: 959 },
      { x: 3839, y: 959 },
      { x: 1919, y: 1919 },
    ])
      expect(focusCamera(wide, [mark], "jersey")).toBeNull();
  });

  it("does not choose one skater for a close-up when several marks are present", () => {
    expect(focusCamera(wide, [], "jersey")).toBe(wide);
    expect(
      focusCamera(
        wide,
        [
          { x: 1830, y: 908 },
          { x: 2120, y: 950 },
        ],
        "jersey",
      ),
    ).toBe(wide);
  });

  it("draws an unnumbered bracket only on the cited panorama frame, never on a flat backup", () => {
    vi.stubGlobal("window", { devicePixelRatio: 1 });
    vi.stubGlobal("getComputedStyle", () => ({
      color: "white",
      fontFamily: "sans-serif",
    }));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    const ctx = {
      canvas: { width: 640, height: 360 },
      save() {},
      beginPath() {},
      rect() {},
      clip() {},
      translate() {},
      moveTo() {},
      scale() {},
      measureText: (text: string) => ({ width: 8 * text.length }),
      arcTo() {},
      closePath() {},
      arc() {},
      fill() {},
      stroke() {},
      restore() {},
      lineTo: vi.fn(),
      ellipse: vi.fn(),
      fillText: vi.fn(),
      clearRect: vi.fn(),
    };
    const canvas = () =>
      Object.assign(new EventTarget(), {
        clientWidth: 640,
        clientHeight: 360,
        getContext: () => ctx,
      }) as unknown as HTMLCanvasElement;
    const draw = vi.fn<(view: Camera | null, w: number, h: number) => void>();
    const clear = vi.fn();
    vi.mocked(videoMesh).mockReturnValueOnce({
      draw,
      clear,
      upload: () => true,
      dispose() {},
    });
    const video = Object.assign(new EventTarget(), {
      src: "blob:example",
      currentSrc: "blob:example",
      currentTime: 0,
      readyState: 2,
      paused: true,
      videoWidth: 3840,
      videoHeight: 1920,
    }) as HTMLVideoElement;
    const tick: ReplayTick = [
      0,
      18,
      60,
      90,
      [[1, 1720, 986, 80, 110, null, null, 2, 9, 0, 0, 0, 0, 0, 0]],
    ];
    const surface = mountSurface(canvas(), canvas(), vi.fn());
    if (!surface) throw Error("Expected a replay surface");
    try {
      surface.configure({ lens: wide.lens, overlay: true, focus });
      clear.mockClear();
      surface.frame(video, focus.seconds, tick);
      expect(draw.mock.calls.at(-1)?.[0]?.pose[2]).toBeCloseTo(26, 0);
      expect(ctx.lineTo).toHaveBeenCalled();
      expect(ctx.ellipse).not.toHaveBeenCalled();
      expect(ctx.fillText).not.toHaveBeenCalled();

      ctx.lineTo.mockClear();
      ctx.clearRect.mockClear();
      surface.frame(video, focus.seconds + 1 / 30, tick);
      expect(ctx.clearRect).toHaveBeenCalled();
      expect(draw.mock.calls.at(-1)?.[0]?.pose[2]).toBe(60);
      // Nobody is picked and the stop is over: every skater stays bare.
      expect(ctx.lineTo).not.toHaveBeenCalled();
      expect(ctx.ellipse).not.toHaveBeenCalled();
      expect(ctx.fillText).not.toHaveBeenCalled();

      Object.assign(video, { videoWidth: 1280, videoHeight: 720 });
      surface.frame(video, focus.seconds, null, true);
      expect(draw.mock.calls.at(-1)?.[0]).toBeNull();
      expect(ctx.lineTo).not.toHaveBeenCalled();
      expect(ctx.fillText).not.toHaveBeenCalled();
      expect(clear).not.toHaveBeenCalled();
    } finally {
      surface.dispose();
      vi.unstubAllGlobals();
    }
  });
});
