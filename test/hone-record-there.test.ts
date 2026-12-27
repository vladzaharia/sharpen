import { describe, expect, it } from "vitest";
import { type Head, MINUTE, RATE } from "../src/team/coaching/record/form";
import { calm, openRecord } from "../src/team/coaching/record/judge";
import madeUp from "./fixtures/record/made-up.json";
import puckCases from "./fixtures/record/puck-there.json";

const head = madeUp.head as unknown as Head;

/** One drawn player, one letter a moment, over as many minutes as it takes. */
function drawn(how: string) {
  const places: Record<number, unknown> = {};
  for (let n = 0; n * MINUTE < how.length; n++) {
    const some = how.slice(n * MINUTE, (n + 1) * MINUTE);
    const line = (first: number) => Array.from(some, (_, i) => (i ? 0 : first));
    places[n] = [
      {
        id: 1,
        from: 0,
        x: line(500),
        y: line(400),
        how: some,
        off: Array.from(some, (letter) => (letter === "-" ? 0 : 15)),
      },
    ];
  }
  return openRecord(head, { places });
}

/** Looks every 200 ms: the moments between are worked out. */
const looked = (moments: number) => "sw".repeat(moments / 2);
const moments = (how: string) => Array.from(how, (_, i) => i / RATE);
const changes = (list: unknown[]) =>
  list.filter((one, i) => i && one !== list[i - 1]).length;
const shown = (how: string) => {
  const record = drawn(how);
  return moments(how).map((at) => record.show(1, at)?.as);
};

describe("there", () => {
  it("does not flicker between two looks", () => {
    const how = looked(MINUTE);
    expect(changes(Array.from(how))).toBe(MINUTE - 1);
    expect(changes(shown(how))).toBeLessThanOrEqual(2);
  });

  it("changes once and back over a hole of 3 s", () => {
    const list = shown(`${looked(200)}${"f".repeat(29)}${looked(200)}`);
    expect(changes(list)).toBe(2);
    expect(list.slice(200, 229)).toEqual(Array(29).fill("hollow"));
  });

  it("calms a path over the turn of a minute", () => {
    const how = `${looked(MINUTE - 4)}ffffffff${looked(100)}`;
    expect(changes(shown(how))).toBe(0);
  });

  it("stays until it falls 10 of 100 under the limit", () => {
    const sure = [0.9, 0.76, 0.74, 0.8, 0.86].flatMap((s) =>
      Array<number>(RATE).fill(s),
    );
    const there = calm("w".repeat(sure.length), sure);
    expect(there.filter((_, i) => i % RATE === 0)).toEqual([
      true,
      true,
      false,
      false,
      true,
    ]);
    // A limit of its own, as a stick's.
    expect(calm("ww", [0.55, 0.55], 0.5)).toEqual([true, true]);
  });

  it("keeps nothing under a second unsure, or under half a second there", () => {
    expect(calm(`${"s".repeat(10)}fffff${"s".repeat(10)}`)).not.toContain(
      false,
    );
    expect(calm(`${"f".repeat(12)}sss${"f".repeat(12)}`)).not.toContain(true);
    expect(calm("ss--ff")).toEqual([true, true, null, null, false, false]);
  });

  it("leaves what counts in statistics to the looks, byte for byte", () => {
    const how = `${looked(100)}${"w".repeat(7)}fffff--${looked(100)}`;
    const record = drawn(how);
    const spot = { x: 50, y: 40, off: 1.5 };
    const said = moments(how).map((at) => [
      record.judge(1, at, "him"),
      record.judge(1, at, "other"),
      record.present(at).seen,
    ]);
    const raw = Array.from(how, (letter) => [
      letter === "s" ? spot : null,
      letter === "s" || letter === "w" ? spot : null,
      letter === "s" ? 1 : 0,
    ]);
    expect(JSON.stringify(said)).toBe(JSON.stringify(raw));
  });
});

type PuckCase = {
  puck: [how: string, sure: number, moments: number][];
  there: [as: "seen" | "worked" | null, moments: number][];
};

/** A record with a puck only, its runs cut at gaps and at each minute's end. */
function withPuck({ puck }: PuckCase) {
  type Run = { from: number; how: string; sure: number[] };
  const all = puck.flatMap(([how, sure, n]) =>
    Array.from({ length: n }, () => [how, sure] as const),
  );
  const minutes: Record<number, { runs: Run[] }> = {};
  let run: Run | undefined;
  all.forEach(([how, sure], m) => {
    minutes[Math.floor(m / MINUTE)] ??= { runs: [] };
    if (how === "-" || m % MINUTE === 0) run = undefined;
    if (how === "-") return;
    if (!run) {
      run = { from: m % MINUTE, how: "", sure: [] };
      minutes[Math.floor(m / MINUTE)]?.runs.push(run);
    }
    run.how += how;
    run.sure.push(sure);
  });
  const files = Object.entries(minutes).map(([n, { runs }]) => [
    n,
    {
      runs: runs.map((one) => {
        const line = (first: number) => one.sure.map((_, i) => (i ? 0 : first));
        return {
          ...one,
          x: line(500),
          y: line(400),
          speed: one.sure.map(() => null),
          free: one.sure.map(() => 0),
        };
      }),
      who: [],
      bends: [],
    },
  ]);
  return openRecord(head, { puck: Object.fromEntries(files) });
}

const cases = puckCases as unknown as (PuckCase & { name: string })[];

describe("the puck's there", () => {
  it.each(cases)("$name", (one) => {
    const { there } = one;
    const record = withPuck(one);
    const expected = there.flatMap(([as, n]) => Array(n).fill(as));
    expect(expected.map((_, m) => record.puck(m / RATE)?.as ?? null)).toEqual(
      expected,
    );
  });

  it("is nowhere without a puck", () => {
    expect(openRecord(head, {}).puck(0)).toBeNull();
  });
});
