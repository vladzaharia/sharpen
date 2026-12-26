import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ReplayManifest } from "../../../../src/team/coaching/replay-format";
import {
  puckTrailAt,
  type ReplayPuckPath,
  validPuckPaths,
} from "../../../../src/team/coaching/replay-puck";
import { PuckDots } from "./ice-map";
import { pathsInView } from "./scope";
import type { Jump } from "./timeline";

const span: ReplayManifest = {
  version: 1,
  seconds: 20,
  lens: [0, 20, 0],
  parts: [
    { start: 0, seconds: 10 },
    { start: 10, seconds: 10 },
  ],
};
function run(us = 9_000_000, n = 10, step = 200000): ReplayPuckPath {
  return Array.from({ length: n }, (_, i) => [
    us + step * i,
    1660 + i,
    853,
    -200 + i,
    25,
  ]);
}
describe("Puck observations", () => {
  it("binds paths across adjacent mapped spans and breaks at missing or plain footage", () => {
    const paths = [run()];
    expect(validPuckPaths(paths, span)).toBe(true);
    expect(validPuckPaths(paths, { ...span, lens: undefined })).toBe(false);
    for (const part of [
      { start: 10, seconds: 10, plain: true as const },
      { start: 10.000001, seconds: 9.999999 },
    ]) {
      expect(
        validPuckPaths(paths, {
          ...span,
          parts: [{ start: 0, seconds: 10 }, part],
        }),
      ).toBe(false);
    }
    const hole = {
      ...span,
      parts: [
        { start: 0, seconds: 9.999999 },
        { start: 10, seconds: 10 },
      ],
    };
    expect(validPuckPaths(paths, hole)).toBe(false);
    expect(validPuckPaths([run(9000000, 5), run(10000000, 5)], hole)).toBe(
      true,
    );
    expect(
      validPuckPaths(paths, {
        ...span,
        parts: [
          { start: 0, seconds: 9.9 },
          { start: 9.9, seconds: 0.01, plain: true },
          { start: 9.91, seconds: 10 },
        ],
      }),
    ).toBe(false);
  });
  it("rejects outside coordinates, repeated instants and extra identity data", () => {
    for (const dot of [
      [-1, 0, 0, 0, 0],
      [0, 3840, 0, 0, 0],
      [0, 0, 1920, 0, 0],
      [0, 1, 1, 950, 375],
      [0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0.1, 0],
      [0, 0, 0, 0, null],
      [0, 0, 0, 0, 0, "85"],
    ]) {
      expect(validPuckPaths([[dot, ...run(200000, 4)]], span)).toBe(false);
    }
    for (const rows of [
      null,
      {},
      [run(0, 4)],
      [run(0, 5), run(800000, 5)],
      [run(1000000, 5), run(0, 5)],
      [run(19200000, 5)],
      [run(0, 5, 202001)],
      [run(0, 5, 197999)],
    ]) {
      expect(validPuckPaths(rows, span)).toBe(false);
    }
    for (const step of [198000, 202000, 264667, 266933, 268667])
      expect(validPuckPaths([run(0, 5, step)], span)).toBe(true);
    for (const step of [233567, 264666, 268668])
      expect(validPuckPaths([run(0, 5, step)], span)).toBe(false);
    // One film can have been looked at both ways.
    expect(validPuckPaths([run(0, 5), run(2_000_000, 5, 266933)], span)).toBe(
      true,
    );
  });
  it("cuts a path at each missing observation when the timeline is narrowed to one jersey", () => {
    const footage = [run()];
    const paths = pathsInView(footage, undefined, undefined, [
      [9_000_000, 4, 0, 0, 0, 1],
      [9_200_000, 4, 0, 0, 1, 0],
      [9_600_000, 5, 0, 0, 0, 0],
    ]);
    expect(paths?.map((row) => row.map((p) => p[0]))).toEqual([
      [9_000_000, 9_200_000],
      [9_600_000],
    ]);
    expect(pathsInView(footage, undefined, undefined, [])).toEqual([]);
    expect(footage[0]).toHaveLength(10);
  });
  it("bounds both path counts and decoded dots", () => {
    const long = {
      ...span,
      seconds: 3600,
      parts: [{ start: 0, seconds: 3600 }],
    };
    const paths = Array.from({ length: 512 }, (_, i) => run(i * 2000000, 8));
    expect(validPuckPaths(paths, long)).toBe(true);
    expect(validPuckPaths([...paths, run(2000000000, 5)], long)).toBe(false);
    expect(validPuckPaths([run(0, 9), ...paths.slice(1)], long)).toBe(false);
    expect(validPuckPaths([run(0, 169)], long)).toBe(false);
  });
  it("uses exact game timestamps on both sides of a seek and keeps only a short measured tail", () => {
    const path = run();
    const paths = [path, run(11000000)];
    expect(puckTrailAt(paths, 8.999999)).toEqual([]);
    expect(puckTrailAt(paths, 9)).toEqual(path.slice(0, 1));
    expect(puckTrailAt(paths, 10.4)).toEqual(path.slice(1, 8));
    expect(puckTrailAt(paths, 10.400001)).toEqual(path.slice(2, 8));
    expect(puckTrailAt(paths, 11)).toEqual(paths[1]?.slice(0, 1));
    expect(puckTrailAt(paths, 13)).toEqual([]);
    expect(puckTrailAt(paths, NaN)).toEqual([]);
    const markup = renderToStaticMarkup(<PuckDots paths={paths} now={9} />);
    expect(markup).toContain('cx="80" cy="40"');
    expect(markup.match(/<circle/g) ?? []).toHaveLength(1);
    expect(renderToStaticMarkup(<PuckDots paths={paths} now={8} />)).toBe("");
  });
  it("never carries a dot across a shift change or snaps a sample into an unmeasured gap", () => {
    const paths = [run()];
    const shifts: Jump[] = [
      { shift: 0, name: "First", at: 9.1, end: 9.5 },
      { shift: 1, name: "Second", at: 9.6, end: 10.1 },
      { shift: 2, name: "Third", at: 10.1, end: 10.4 },
    ];
    const pieces = pathsInView(paths, undefined, shifts);
    expect(pieces?.map((p) => p.map((d) => d[0]))).toEqual([
      [9200000, 9400000],
      [9600000, 9800000, 10000000, 10200000],
    ]);
    expect(puckTrailAt(pieces ?? [], 9.6)).toEqual([paths[0]?.[3]]);
    expect(pathsInView(paths, { start: 9.400001, end: 10 }, shifts)).toEqual([
      paths[0]?.slice(3, 5),
    ]);
    expect(pathsInView(paths, undefined, [])).toEqual([]);
    expect(pathsInView(paths)).toBe(paths);
    expect(paths[0]).toHaveLength(10);
  });
});
