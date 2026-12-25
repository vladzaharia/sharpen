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
import { scene } from "./seen";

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
const draw = (more: Partial<AboveProps> = {}) =>
  renderToStaticMarkup(<Above {...props} {...more} />);
const count = (markup: string, what: RegExp) =>
  [...markup.matchAll(new RegExp(what, "g"))].length;

describe("the view from above", () => {
  it("draws a sweater for everybody on the record, with its number", () => {
    const page = draw();
    expect(count(page, /data-s="/)).toBe(record.present(20).ids.length);
    expect(page).toContain(">18</text>");
    expect(page).toMatch(/opacity="0.65">44</);
    expect(count(page, /data-id="/)).toBe(record.present(20).ids.length);
  });

  it("offers nothing to drag while the film plays", () => {
    expect(draw({ playing: true })).not.toContain("<button");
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
