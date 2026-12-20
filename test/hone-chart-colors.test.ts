import { describe, expect, it } from "vitest";
import { chartColors } from "../src/team/coaching/chart-colors";
import type { ReplayTick } from "../src/team/coaching/replay-format";
import {
  addMotion,
  finishMotion,
  newMotion,
  type StudyMotion,
} from "../src/team/coaching/study-motion";
import { scrimmageFixture } from "./scrimmage-fixture";

function chart(count = 16) {
  const report = scrimmageFixture("2030-01-06");
  const [base] = report.skaters;
  if (!base) throw new Error("Missing synthetic skater");
  report.skaters = Array.from({ length: count }, (_, i) => ({
    ...base,
    number: i === 1 ? 99 : i,
    seconds: 60,
    longest: 30,
    shiftStarts: [i * 10, 210 + i * 10],
    shiftSeconds: [30, 30],
    partners: [],
  }));
  return report;
}

function prints(count: number, color = 9): StudyMotion["jerseys"] {
  return Array.from({ length: count }, (_, i) => ({
    number: i === 1 ? 99 : i,
    color,
    seconds: 1,
    at: i * 10 + 10.5,
  }));
}
const expected = (count: number, color = 9) =>
  new Map(prints(count, color).map((r) => [r.number, r.color]));
const motion = (...rows: unknown[]) => ({ jerseys: rows.flat(), pairs: [] });

describe("Own-team colors on one dated skater chart", () => {
  it("keeps 12 of 16 including #0 and #99 despite four longer matching opponent prints", () => {
    const report = chart();
    const data = motion(
      prints(12),
      prints(4, 4).map((p) => ({ ...p, seconds: 50, at: p.at + 5 })),
      prints(16, 4).map((p, i) => ({ ...p, number: i + 50 })),
    );
    const before = structuredClone({ report, data });
    expect(chartColors(report, data)).toEqual(expected(12));
    expect({ report, data }).toEqual(before);
    report.skaters.reverse();
    data.jerseys.reverse();
    expect(chartColors(report, data)).toEqual(expected(12));
  });

  it("uses the midpoints emitted by the replay indexer on synthetic rink ticks", () => {
    const report = chart(4);
    const state = newMotion();
    const parts = report.skaters.map((_, index) => ({
      index,
      start: index * 10,
      seconds: 10,
    }));
    for (const part of parts) {
      const skater = report.skaters[part.index];
      if (!skater) throw new Error("Missing synthetic skater");
      const ticks: ReplayTick[] = Array.from({ length: 50 }, (_, i) => {
        const prev = i === 0 ? 0 : 1;
        const next = i === 49 ? 0 : 1;
        return [
          0,
          18,
          56,
          0,
          [
            [
              part.index + 1,
              1440,
              970,
              45,
              110,
              0,
              0,
              2,
              9,
              prev,
              0,
              0,
              prev,
              next,
              skater.number,
            ],
          ],
        ];
      });
      addMotion(
        state,
        { version: 1, seconds: 430, lens: [0, 18, 0], parts },
        part,
        ticks,
      );
    }
    expect(chartColors(report, finishMotion(state))).toEqual(expected(4));
  });

  it("accepts 11 against six with no preferred color", () => {
    const report = chart(12);
    for (const [team, opponent] of [
      [16, 1],
      [1, 16],
    ] as const) {
      const data = motion(prints(11, team), prints(6, opponent));
      expect(chartColors(report, data)).toEqual(expected(11, team));
    }
  });

  it("withholds a tie, a narrow lead, and a sparse sample even with no other colors", () => {
    for (const other of [11, 10, 7])
      expect(
        chartColors(chart(12), motion(prints(11), prints(other, 4))),
      ).toEqual(new Map());
    expect(chartColors(chart(), motion(prints(11)))).toEqual(new Map());
  });

  it("needs three other skaters and a margin that survives removing any one vote", () => {
    expect(chartColors(chart(3), motion(prints(3)))).toEqual(new Map());
    expect(chartColors(chart(4), motion(prints(4), prints(1, 4)))).toEqual(
      expected(4),
    );
    expect(chartColors(chart(4), motion(prints(4), prints(2, 4)))).toEqual(
      new Map(),
    );
    const rows = prints(1).map((p) => ({ ...p, seconds: 400 }));
    expect(
      chartColors(chart(), motion(Array(100).fill(rows[0]), prints(2))),
    ).toEqual(new Map());
  });

  it("rejects a single burst of simultaneous readings even with one different clock", () => {
    const report = chart(6);
    for (const row of report.skaters) row.shiftStarts = [0, 210];
    const rows = prints(6).map((p, i) => ({ ...p, at: 12 + i / 100 }));
    expect(chartColors(report, motion(rows))).toEqual(new Map());
    const later = rows.at(-1);
    if (later) later.at = 225;
    expect(chartColors(report, motion(rows))).toEqual(new Map());
  });

  it("requires the observed team print itself, never a rival-only print, pair, or unseen number", () => {
    const report = chart();
    const data = {
      jerseys: [...prints(12), { number: 12, color: 4, seconds: 9, at: 139 }],
      pairs: [{ a: 12, b: 13, color: 9, seconds: 20, at: 140 }],
    };
    expect(chartColors(report, data)).toEqual(expected(12));
    expect(chartColors(report, { ...data, jerseys: [] })).toEqual(new Map());
  });

  it("checks the longest run midpoint against each half-open shift without expanding total seconds around it", () => {
    const report = chart();
    const others = prints(16).slice(1);
    const target = (at: number) =>
      chartColors(
        report,
        motion(others, { number: 0, color: 9, at, seconds: 45 }),
      );
    for (const at of [29.999999, 210, 239.999999])
      expect(target(at)).toEqual(expected(16));
    for (const at of [30, 209.999999, 240]) {
      const result = target(at);
      expect(result.size).toBe(15);
      expect(result.has(0)).toBe(false);
    }
  });

  it("does not manufacture a lead when tied rivals happen to fall outside shifts", () => {
    const other = prints(12, 4).map((p) => ({ ...p, at: p.at + 100 }));
    expect(chartColors(chart(12), motion(prints(12), other))).toEqual(
      new Map(),
    );
  });

  it("disqualifies duplicate chart numbers and duplicate print summaries in either order", () => {
    const report = chart();
    const missing = expected(16);
    missing.delete(0);
    missing.delete(99);
    const duplicate = report.skaters[0];
    if (!duplicate) throw new Error("Missing synthetic skater");
    report.skaters.push({ ...duplicate, shiftStarts: [5, 240] });
    const data = motion(prints(16), {
      number: 99,
      color: 9,
      seconds: 5,
      at: 100,
    });
    expect(chartColors(report, data)).toEqual(missing);
    data.jerseys.reverse();
    report.skaters.reverse();
    expect(chartColors(report, data)).toEqual(missing);
    expect(chartColors(chart(4), motion(prints(4), prints(1)))).toEqual(
      new Map(),
    );
  });

  it("rejects a repeated print even when only one row has a valid clock", () => {
    const data = motion(prints(4), {
      number: 0,
      color: 9,
      seconds: 12,
      at: null,
    });
    expect(chartColors(chart(4), data)).toEqual(new Map());
    data.jerseys.reverse();
    expect(chartColors(chart(4), data)).toEqual(new Map());
  });

  it("excludes an unknown role or a broken shift chart from support and selection", () => {
    const report = chart();
    const [first, ...rest] = report.skaters;
    const missing = expected(16);
    missing.delete(0);
    for (const change of [
      { role: "goalie" },
      { role: undefined },
      { shiftStarts: undefined },
      { shiftSeconds: [] },
      { shifts: 3 },
      { shiftStarts: [0, 20] },
      { shiftStarts: [210, 0] },
      { shiftStarts: [0, 401] },
      { shiftSeconds: [30, 0] },
      { shiftSeconds: [30, "5"] },
      { shiftSeconds: [30, Number.NaN] },
      { shiftStarts: [-1, 210] },
    ]) {
      const bad = { ...report, skaters: [{ ...first, ...change }, ...rest] };
      expect(chartColors(bad, motion(prints(16)))).toEqual(missing);
      expect(chartColors(bad, motion(prints(12)))).toEqual(new Map());
    }
  });

  it("disregards invalid numbers, unknown colors and impossible motion values", () => {
    const [target, ...others] = prints(16);
    const missing = expected(16);
    missing.delete(0);
    for (const change of [
      ...[0, 17, 4.5, "9", null].map((color) => ({ color })),
      ...[-1, 100, 1.1, "0", null].map((number) => ({ number })),
      ...[0, -1, 0.999999, 431, Infinity, Number.NaN, "1"].map((seconds) => ({
        seconds,
      })),
      ...[-1, 0, 430, Infinity, Number.NaN, "10"].map((at) => ({ at })),
    ]) {
      expect(
        chartColors(
          chart(),
          motion({ ...target, ...change }, others, null, {}),
        ),
      ).toEqual(missing);
    }
  });

  it("fails closed for missing, malformed or oversized input", () => {
    const report = chart();
    const data = motion(prints(16));
    for (const bad of [
      null,
      "{}",
      [],
      {},
      { ...report, date: "2030-02-30" },
      { ...report, date: undefined },
      { ...report, startsAt: "1" },
      { ...report, endsAt: report.startsAt },
      { ...report, endsAt: Infinity },
      { ...report, skaters: [...report.skaters, ...Array(35).fill(null)] },
    ])
      expect(chartColors(bad, data)).toEqual(new Map());
    for (const bad of [
      null,
      "{}",
      [],
      {},
      { jerseys: {} },
      motion(prints(16), Array(145).fill(null)),
    ])
      expect(chartColors(report, bad)).toEqual(new Map());
  });
});
