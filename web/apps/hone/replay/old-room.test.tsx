import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { GameLine } from "./game-line";
import type { Log } from "./game-log";
import { ShiftRows } from "./shift-bar";
import type { Desk } from "./use-desk";

const controls = (
  [
    [10, 20, "player"],
    [20, 30, "ours"],
    [30, 40, "theirs"],
    [50, 60, "loose"],
    [60, 70, "contested"],
  ] as const
).map(([start, end, control]) => ({ start, end, control }));
const log: Log = {
  entries: [],
  shifts: [
    { at: 5, end: 45, shift: 0, name: "Shift 1" },
    { at: 80, shift: 1, name: "Shift 2" },
  ],
  controls,
  goals: [],
};

describe("who has the puck, on the whole-game line", () => {
  const html = renderToStaticMarkup(
    <GameLine
      seconds={100}
      spans={[{ start: 0, end: 100 }]}
      log={log}
      now={15}
      seek={() => {}}
      hold={() => () => {}}
    />,
  );
  it("bands the stretches a team held it, in that team's colour", () => {
    const bands = html.match(/<i class="hone-game-line__has"[^>]*>/g) ?? [];
    expect(bands.map((band) => band.includes("data-us"))).toEqual([
      true,
      true,
      false,
    ]);
    expect(bands[0]).toContain("--p:0.1;--w:0.1");
  });
  it("says it in words for a screen reader", () => {
    expect(html).toContain("You controlled the puck");
  });
});

describe("a shift with no time", () => {
  const chooseShift = vi.fn();
  const desk = {
    log,
    index: { seconds: 100 },
    chooseShift,
    groups: [],
  } as unknown as Desk;
  it("stands in the shift list", () => {
    const html = renderToStaticMarkup(<ShiftRows desk={desk} />);
    expect(html.match(/<li/g)).toHaveLength(2);
    expect(html).toContain("No time");
    expect(html).toContain("1:20");
  });
  it("opens from there", () => {
    const children = ShiftRows({ desk })?.props.children;
    const spans = children.find(
      (child: { props?: { rows?: unknown } }) => child?.props?.rows,
    );
    spans.props.rows[1].press();
    expect(chooseShift).toHaveBeenCalledWith(1);
  });
});
