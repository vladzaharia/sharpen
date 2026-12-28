import { describe, expect, it } from "vitest";
import {
  type Choice,
  choose,
  judge,
  moved,
  unlikely,
  type Vote,
} from "../src/team/coaching/ratings-choice";

/** `people` votes on one item, the first `up` of them thumbs up. */
const votes = (
  item: string,
  people: number,
  up: number,
  at = 1,
  from = 0,
): Vote[] =>
  Array.from({ length: people }, (_, i) => ({
    ...{ person: `p${from + i}`, item, at },
    up: i < up,
  }));
/** Others of the kind, at a share of 0.6. */
const others = [...votes("b", 15, 9), ...votes("c", 15, 9)];

describe("The server's own choice", () => {
  it("lets an item move from eight people on", () => {
    expect(judge([...votes("a", 7, 0), ...others])).toEqual({});
    expect(judge([...votes("a", 8, 0), ...others])).toEqual({ a: -1 });
  });

  it("finds 2 of 8 unlikely at a mean of 0.6, and not 3 of 8", () => {
    expect(unlikely(2, 8, 0.6)).toBe(-1);
    expect(unlikely(3, 8, 0.6)).toBeUndefined();
    expect(judge([...votes("a", 8, 3), ...others])).toEqual({});
  });

  it("holds back what the votes of the others would not have moved", () => {
    // Unlikely with all eight, but not with any one of the seven left out.
    expect(unlikely(1, 8, 0.6, 0.05 / 3)).toBe(-1);
    expect(judge([...votes("a", 8, 1), ...others])).toEqual({});
  });

  it("shares the chance among the items of a kind that eight people rated", () => {
    const kind = (rest: number) => [
      ...votes("a", 14, 3),
      ...Array.from({ length: rest }, (_, i) =>
        votes(`r${i}`, 14, i % 2 ? 8 : 9),
      ).flat(),
    ];
    // 3 of 14 beside a mean of 0.6: a chance of 0.6 %.
    expect(judge(kind(2))).toEqual({ a: -1 });
    expect(judge(kind(9))).toEqual({});
    // Items fewer than eight people rated take no part of it.
    expect(
      judge([
        ...kind(2),
        ...Array.from({ length: 20 }, (_, i) => votes(`few${i}`, 5, 3)).flat(),
      ]),
    ).toEqual({ a: -1 });
  });

  it("looks at a kind from 30 votes by 10 people", () => {
    const by = (people: number) => [
      ...votes("a", people, 0),
      ...["b", "c", "d"].flatMap((item) => votes(item, people, people)),
    ];
    expect(judge(by(9))).toEqual({});
    expect(judge(by(10))).toMatchObject({ a: -1 });
    // Ten people, 29 votes.
    expect(judge(by(10).slice(0, 29))).toEqual({});
  });

  it("counts one person once, however often they vote", () => {
    const loud = Array.from(
      { length: 10 },
      (_, at) => votes("a", 1, 0, at)[0]!,
    );
    expect(judge([...loud, ...votes("a", 6, 0, 1, 1), ...others])).toEqual({});
  });

  it("moves a truly poor drill, up to a full order of places once", () => {
    const poor = [
      ...votes("poor", 14, 1),
      ...votes("fine", 14, 12),
      ...votes("good", 14, 13),
    ];
    expect(judge(poor).poor).toBe(-1);
    expect(moved(["poor", "x", "y"], (d) => d, judge(poor))[1]).toBe("poor");
  });

  it.each([
    ["small", 10, 30, 3, 8],
    ["large, with many items", 40, 100, 10, 30],
  ])(
    "acts on random votes in under one %s server in ten",
    (_, few, many, least, most) => {
      let seed = 20261227;
      const random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 2 ** 32;
      };
      let acted = 0;
      for (let server = 0; server < 300; server++) {
        const people = few + Math.floor(random() * (many - few + 1));
        const items = least + Math.floor(random() * (most - least + 1));
        const share = 0.3 + random() * 0.5;
        const each = 0.3 + random() * 0.6;
        const cast: Vote[] = [];
        for (let person = 0; person < people; person++)
          for (let item = 0; item < items; item++)
            if (random() < each)
              cast.push({
                ...{ person: `p${person}`, item: `i${item}`, at: 1 },
                up: random() < share,
              });
        if (Object.keys(judge(cast)).length) acted++;
      }
      expect(acted / 300).toBeLessThan(0.1);
    },
  );

  const day = 86_400;
  const first = [...votes("a", 14, 0, 1), ...others];
  const acting: Choice = { item: "a", dir: -1, since: 10, rest: 0 };

  it("keeps the day a move began, and takes it back after 20 worse votes, for 60 days", () => {
    const of = (...args: Parameters<typeof choose>) =>
      choose(...args).filter((choice) => choice.item === "a");
    expect(of(first, [], 10)).toEqual([acting]);
    expect(of(first, [acting], 20)).toEqual([acting]);
    const worse = (n: number) => [...first, ...votes("d", n, 0, 30, 100)];
    expect(of(worse(19), [acting], 40)).toEqual([acting]);
    const back = of(worse(20), [acting], 40);
    expect(back).toEqual([
      { item: "a", dir: 0, since: 40, rest: 40 + 60 * day },
    ]);
    expect(of(worse(20), back, 40 + 59 * day)).toEqual(back);
  });

  it("goes back by itself when it no longer passes", () => {
    expect(choose(others, [acting], 40)).toEqual([]);
  });

  it("moves an entry one place at most, and never past the viewer's own", () => {
    const list = ["a", "b", "c", "d"];
    const key = (d: string) => d;
    expect(moved(list, key, { a: -1, d: 1 })).toEqual(["b", "a", "d", "c"]);
    expect(moved(list, key, { b: 1 }, (d) => d === "a")).toEqual(list);
    expect(moved(list, key, undefined)).toEqual(list);
  });
});
