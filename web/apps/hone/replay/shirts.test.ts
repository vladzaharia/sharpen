import { describe, expect, it, vi } from "vitest";
import type { ReplaySpot } from "../../../../src/team/coaching/replay-format";
import { type Camera, camera } from "./lens";
import { paintShirts } from "./shirts";

function mark(
  number: number | null = 37,
  x = 1919.5,
  y = 1159.5,
): Extract<ReplaySpot, { length: 15 }> {
  return [8317, x, y, 50, 120, null, null, 2, 0, 1, 0, 0, 1, 1, number];
}

function auto(): Camera {
  const view = camera([-1.1, 19.89, 0.73], [44, 12, 54]);
  if (!view) throw new Error("Missing lens");
  return view;
}

const accent = "#00685b";
function draw(
  spots: ReplaySpot[],
  {
    view = null,
    selected,
    width = 768,
    density = 1,
    kits,
  }: {
    view?: Camera | null;
    selected?: ReplaySpot;
    width?: number;
    density?: number;
    kits?: Partial<Record<number, string>>;
  } = {},
) {
  const height = width * (view ? 9 / 16 : 1 / 2);
  const tags: { text: string; x: number; y: number; color: string }[] = [];
  const strokes: string[] = [];
  const ink = {
    canvas: { width: width * density, height: (width * density * 9) / 16 },
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    beginPath() {},
    moveTo() {},
    lineTo() {},
    fills: [] as string[],
    fill() {
      this.fills.push(this.fillStyle);
    },
    arc() {},
    arcTo() {},
    closePath() {},
    font: "",
    fillStyle: "",
    strokeStyle: "",
    stroke() {
      strokes.push(this.strokeStyle);
    },
    measureText: (text: string) => ({ width: 8 * text.length }),
    fillText(text: string, x: number, y: number) {
      tags.push({ text, x, y, color: this.fillStyle });
    },
  };
  paintShirts(
    ink as unknown as CanvasRenderingContext2D,
    spots,
    view,
    width * density,
    height * density,
    density,
    "system-ui",
    accent,
    selected,
    kits,
  );
  return { ink, tags, strokes, labels: tags.map((t) => t.text) };
}

describe("jersey readings", () => {
  it("samples the film's true color of a sweater where the record has one", () => {
    const white = mark();
    white[8] = 1;
    const { ink, labels } = draw([white], { kits: { 1: "#4d8bba" } });
    expect(ink.fills).toContain("#4d8bba");
    expect(ink.fills).not.toContain("#ffffff");
    expect(labels).toEqual(["#37"]);
  });

  it("shows a distinct sweater sample for each numbered color and no sample when unknown", () => {
    const one = mark(0, 1300);
    const two = mark(0, 2200);
    one[8] = 11;
    two[8] = 14;
    const result = draw([one, two]);
    expect(result.labels).toEqual(["#0 Light blue", "#0 Purple"]);
    expect(result.ink.fills.filter((v) => v !== "black").sort()).toEqual([
      "#80d9ff",
      "#9b6ad7",
    ]);
    expect(draw([mark(0)]).ink.fills).toEqual(["black"]);
  });

  it("ignores missing numbers, weak contacts and legacy IDs even on selection", () => {
    const weak = mark(8);
    weak[7] = 1;
    const refused = mark(12);
    refused[7] = 0;
    const legacy: ReplaySpot = [
      23,
      1920,
      960,
      50,
      100,
      null,
      null,
      2,
      0,
      1,
      0,
      0,
    ];
    for (const s of [
      legacy,
      weak,
      refused,
      ...[null, -1, 3.5, 100, Infinity, NaN].map((n) => mark(n)),
    ]) {
      const { ink, labels } = draw([s], { selected: s });
      expect(labels).toEqual([]);
      expect(ink.save).not.toHaveBeenCalled();
    }
    expect(draw([]).labels).toEqual([]);
  });

  it("uses only this measurement, including zero on a return after missing samples", () => {
    const spot = mark(0);
    spot[9] = 0;
    spot[12] = 3;
    spot[13] = 0;
    expect(draw([spot]).labels).toEqual(["#0"]);
    expect(draw([mark(null)], { selected: spot }).labels).toEqual([]);
    expect(draw([mark(99)]).labels).toEqual(["#99"]);
    expect(draw([mark(7)]).labels).toEqual(["#7"]);
  });

  it("uses the picture origin and scales the Pano drawing just once", () => {
    const spot = mark(0);
    const normal = draw([spot]);
    const { tags, ink } = draw([spot], { density: 2 });
    expect(tags).toEqual(normal.tags);
    expect(tags[0]?.x).toBe(384);
    expect(tags[0]?.y).toBeLessThan(208);
    expect(ink.scale).toHaveBeenCalledWith(2, 2);
    expect(ink.font).toBe("700 14px system-ui");
    expect(ink.save).toHaveBeenCalledTimes(1);
    expect(ink.restore).toHaveBeenCalledTimes(1);
  });

  it("projects the helmet separately from the skates in a tilted Auto view", () => {
    const view = auto();
    const s = mark(12, 2640, 1020);
    const [tag] = draw([s], { view, width: 1280, density: 2 }).tags;
    const head = view.project(s[1], s[2] - s[4]);
    const feet = view.project(s[1], s[2]);
    if (!head || !feet || !tag) throw new Error("Missing projected reading");
    expect(Math.abs(head[0] - feet[0]) * 1280).toBeGreaterThan(1);
    expect(Math.abs(tag.x - head[0] * 1280)).toBeLessThanOrEqual(0.25);
    expect(tag.y).toBeLessThan(head[1] * 720);
    expect(draw([mark(5, 400, 1020)], { view }).labels).toEqual([]);
  });

  it("anchors the selected Auto number beneath its ring when the far lane is busy", () => {
    const view = auto();
    const [u, v] = view.uv(0.5, 0.6);
    const skater = mark(22, u * 3840 - 0.5, v * 1920 - 0.5);
    for (const width of [320, 768, 1150]) {
      const h = (width * 9) / 16;
      const { tags } = draw([skater], { view, width, selected: skater });
      expect(tags).toHaveLength(1);
      expect(tags[0]?.x).toBe(width / 2);
      expect(tags[0]?.y).toBeGreaterThan(h * 0.6 + 15);
      expect(tags[0]?.y).toBeLessThan(h - 12);
    }
    const [a, b] = view.uv(0.5, 0.88);
    const bottom = mark(null, a * 3840 - 0.5, b * 1920 - 0.5);
    bottom[0]++;
    const { tags } = draw([skater, bottom], {
      view,
      width: 768,
      selected: skater,
    });
    expect(tags).toHaveLength(1);
    expect(tags[0]?.y).toBeLessThan(((768 * 9) / 16) * 0.6);
  });

  it("reserves the outlined team accent for the exact selected object", () => {
    const s = mark(7);
    const other = mark(51, 1400);
    other[0]++;
    const { tags, strokes } = draw([other, s], { selected: s });
    expect(strokes).toEqual(["white", accent]);
    expect(tags[0]).toMatchObject({ text: "#7", color: "white" });
    expect(tags[1]?.color).not.toEqual(tags[0]?.color);
    expect(draw([s], { selected: mark(7) }).strokes).toEqual([]);
  });

  it("drops ambiguous boxes and never covers an unlabelled body", () => {
    const s = mark();
    for (const y of [1150, 960]) {
      const other = mark(null, 1930, y);
      other[0]++;
      other[7] = 0;
      expect(draw([s, other], { selected: s }).labels).toEqual([]);
    }
  });

  it("leaves room for a neighboring skate ring and the Pano zoom control", () => {
    const s = mark();
    const other = mark(null, 2020, 815);
    other[0]++;
    expect(draw([s, other]).labels).toEqual([]);
    other[9] = 0;
    other[12] = 0;
    expect(draw([s, other]).labels).toEqual(["#37"]);
    other[1] = s[1] + 130;
    other[2] = 939;
    expect(draw([s, other]).labels).toEqual([]);
  });

  it("keeps a single centered tag in a tight pair, with selection first", () => {
    const s = mark(9);
    const beside = mark(23, s[1] + 120);
    beside[0]++;
    for (const pair of [
      [s, beside],
      [beside, s],
    ]) {
      expect(draw(pair).labels).toEqual(["#9"]);
      expect(draw(pair, { selected: beside }).labels).toEqual(["#23"]);
    }
  });

  it("skips clipped tags, the floating control, source edges and tiny contacts", () => {
    for (const [x, y] of [
      [45, 1050],
      [3790, 1050],
      [1900, 220],
      [180, 350],
      [1920, 1919],
    ]) {
      expect(draw([mark(0, x, y)]).labels).toEqual([]);
    }
    const small = mark(0);
    small[4] = 32;
    expect(draw([small]).labels).toEqual([]);
    small[4] = 0;
    expect(draw([small]).labels).toEqual([]);
  });

  it("keeps the stop control clear in Auto", () => {
    const view = auto();
    const [u, v] = view.uv(0.9, 0.14);
    const s = mark(77, u * 3840 - 0.5, v * 1920 - 0.5 + 120);
    expect(draw([s], { view }).labels).toEqual(["#77"]);
    expect(draw([s], { view, selected: s }).labels).toEqual([]);
  });

  it("bounds clutter across screen sizes without reordering the input", () => {
    for (const [width, count, limit] of [
      [320, 8, 4],
      [820, 14, 9],
      [1280, 14, 12],
    ] as const) {
      const spots = Array.from({ length: count }, (_, i) => {
        const s = mark(i, ((i + 0.5) * 3840) / count);
        s[0] += i;
        return s;
      });
      const original = structuredClone(spots);
      const selected = spots[1];
      const { labels } = draw(spots, { width, selected, density: 2 });
      expect(labels).toHaveLength(limit);
      expect(labels[0]).toBe("#1");
      expect(spots).toEqual(original);
      expect(
        draw(spots.toReversed(), { width, selected, density: 2 }).labels,
      ).toEqual(labels);
    }
  });
});
