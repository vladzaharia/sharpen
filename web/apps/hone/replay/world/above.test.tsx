import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  type Head,
  type Loaded,
  type PartName,
  sentHead,
  unpackPart,
} from "../../../../../src/team/coaching/record/form";
import { openRecord } from "../../../../../src/team/coaching/record/judge";
import madeUp from "../../../../../test/fixtures/record/made-up.json";
import { Above, type AboveProps } from "./above";
import { looks } from "./load";
import { apart, ease, playPart, type Skater, scene } from "./seen";

const head = sentHead(madeUp.head as unknown as Head);
const loaded: Loaded = {};
for (const [name, files] of Object.entries(madeUp.files)) {
  const minutes: Record<number, unknown> = {};
  for (const [n, text] of Object.entries(files))
    minutes[Number(n)] = await unpackPart(
      name as PartName,
      Uint8Array.from(atob(text as string), (c) => c.charCodeAt(0)).buffer,
      head,
    );
  loaded[name as PartName] = minutes;
}
const record = openRecord(head, loaded);
const look = looks({
  head,
  paths: loaded.paths?.[0],
  numbers: [
    [1, 18, 1, 0, 699, 99],
    [3, 44, 6, 0, 699, 60],
  ],
  figures: "all",
  today: "all",
});
const props: AboveProps = {
  record,
  head,
  now: 20,
  playing: false,
  choose: () => {},
  look,
  figures: "all",
  moved: [],
  move: () => {},
};
// Wide enough that the part opened on holds both goalies too.
const wide = { w: 1400, h: 356 };
const draw = (more: Partial<AboveProps> = {}) =>
  renderToStaticMarkup(<Above size={wide} {...props} {...more} />);
const count = (markup: string, what: RegExp) =>
  [...markup.matchAll(new RegExp(what, "g"))].length;

describe("the view from above", () => {
  it("draws a sweater for everybody on the record, with its number", () => {
    const page = draw();
    expect(count(page, /data-s="/)).toBe(record.present(20).ids.length);
    expect(page).toContain(">18</text>");
    // Read, but not surely: still in full colour.
    expect(page).toContain('fill="#0b1013">44</text>');
    // The official stands outside the part opened on: no button for him there.
    expect(count(page, /data-id="/)).toBe(record.present(20).ids.length - 1);
  });

  it("offers nothing to drag while the film plays", () => {
    expect(draw({ playing: true })).not.toContain("hone-world__grab");
  });

  it("opens on the play, and names the stage", () => {
    const page = draw();
    const scale = Number(page.match(/scale\(([\d.]+)\)/)?.[1]);
    expect(scale).toBeGreaterThan(wide.h / 89);
    expect(page).toContain('aria-label="The rink from above"');
    expect(page).toContain(">Whole rink</button>");
  });

  it("draws a player hollow who was not seen", () => {
    const at = 30.5;
    expect(record.show(1, at)?.as).toBe("hollow");
    expect(draw({ now: at })).toContain('data-hollow="true"');
    expect(draw({ now: 20 })).not.toContain("data-hollow");
  });

  it("counts who is on the ice and not drawn", () => {
    expect(record.show(1, 47)).toBeNull();
    expect(draw({ now: 47 })).toContain("1 hidden");
    expect(draw({ now: 20 })).not.toMatch(/\d hidden/);
  });

  it("marks the chosen player and draws his last six seconds", () => {
    const page = draw({ chosen: 1 });
    expect(page).toContain("data-chosen");
    expect(page).toContain("hone-world__trail");
  });

  it("shows speeds only while paused and only where figures allow", () => {
    const speeds = (more: Partial<AboveProps>) =>
      count(draw({ ours: "a", ...more }), /data-tag="mph"/);
    expect(speeds({})).toBeGreaterThan(1);
    // Never a speed while our side is not known, whatever figures allow.
    expect(speeds({ ours: null, figures: "all", mine: 1 })).toBe(0);
    expect(speeds({ playing: true })).toBe(0);
    expect(speeds({ figures: [] })).toBe(0);
    expect(speeds({ figures: [1] })).toBe(1);
    const own = scene({ ...props, ours: "a", mine: 1 }).tags;
    expect(own.every((tag) => look(tag.id, 20).side === "a")).toBe(true);
    expect(own.find((tag) => tag.id === 1)?.mine).toBe(true);
  });

  it("widens after a move until the player and the lines are whole", () => {
    const stage = { w: 390, h: 300 };
    // Down against the boards, far from where he was.
    const page = draw({ size: stage, moved: [{ id: 1, at: [12, 1] }] });
    const [, ox = 0, oy = 0, by = 0] = (
      page.match(/translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)/) ?? []
    ).map(Number);
    const inside = (x: number, y: number, room: number) => {
      const [px, py] = [ox + x * by, oy + y * by];
      expect(px).toBeGreaterThanOrEqual(room);
      expect(px).toBeLessThanOrEqual(stage.w - room);
      expect(py).toBeGreaterThanOrEqual(room);
      expect(py).toBeLessThanOrEqual(stage.h - room);
    };
    const found = scene({
      ...props,
      moved: [{ id: 1, at: [12, 1] }],
    });
    const him = found.skaters.find((one) => one.id === 1);
    expect(him).toBeDefined();
    if (him) inside(him.x, him.y, 16);
    expect(found.lanes.length).toBeGreaterThan(0);
    for (const lane of found.lanes)
      for (const end of [lane.from, lane.end]) inside(end[0], end[1], 0);
  });

  it("shows the outline, the feet and the lines after a move", () => {
    const moved = [{ id: 1, at: [40, 20] as [number, number] }];
    const page = draw({ moved });
    expect(page).toContain('data-ghost="1"');
    expect(page).toContain('data-tag="net"');
    expect(count(page, /data-tag="ft"/)).toBe(3);
    expect(page).toContain('data-open="');
    expect(page).not.toContain('data-tag="mph"');
    expect(page).toMatch(/Net \d+ ft\./);
    // Nothing is measured while the film plays.
    expect(draw({ moved, playing: true })).not.toContain("data-tag");
  });

  it("draws nobody past the end of the record", () => {
    expect(draw({ now: 80 })).not.toContain("data-s=");
  });
});

describe("what the view shows", () => {
  const skater = (id: number, x: number, y: number, moved = false): Skater => ({
    id,
    x,
    y,
    look: {
      side: "a",
      kind: "skater",
      kindSure: 100,
      color: 1,
      number: id,
      sure: 100,
    },
    known: "seen",
    chosen: false,
    moved,
  });

  it("opens on the skaters, with air around them", () => {
    const goalie = skater(9, 190, 42);
    goalie.look = { ...goalie.look, kind: "goalie" };
    const part = playPart([skater(1, 20, 30), skater(2, 60, 50), goalie]);
    expect(part).toEqual({ x: 40, y: 40, w: 56, h: 36 });
    expect(playPart([])).toBeUndefined();
  });

  it("eases to another part and never goes past it", () => {
    const from = { x: 0, y: 0, w: 50, h: 40 };
    const to = { x: 100, y: 0, w: 50, h: 40 };
    expect(ease(from, to, 0).x).toBe(0);
    expect(ease(from, to, 0.1).x).toBeLessThan(10);
    expect(ease(from, to, 10).x).toBeCloseTo(100, 1);
  });

  it("sets sweaters on one spot apart, and leaves a moved one be", () => {
    const two = apart([skater(1, 50, 40), skater(2, 50, 40)], 10);
    const gap = (m: Map<number, readonly number[]>) =>
      Math.abs((m.get(1)?.[0] ?? 0) - (m.get(2)?.[0] ?? 0));
    expect(gap(two)).toBeCloseTo(6.8, 1);
    const held = apart([skater(1, 50, 40, true), skater(2, 51, 40)], 10);
    expect(held.get(1)).toEqual([50, 40]);
    expect(gap(held)).toBeCloseTo(6.8, 1);
    expect(apart([skater(1, 10, 10), skater(2, 60, 10)], 10).get(2)).toEqual([
      60, 10,
    ]);
  });
});
