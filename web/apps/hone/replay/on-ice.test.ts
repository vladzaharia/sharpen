import { describe, expect, test } from "vitest";
import { named, team, wordFor } from "./ice-row";
import { type Chosen, goOn, isOn, nobody, seat, wornByMe } from "./on-ice";
import type { OnIce } from "./world/layers";

const one = (number: number | null, more: Partial<OnIce> = {}): OnIce =>
  ({
    key: `line ${number}`,
    side: "us",
    kind: "skater",
    number,
    mine: false,
    ...more,
  }) as OnIce;
const five = [3, 7, 11, 18, 22].map((n) => one(n));
const goalie = one(31, { kind: "goalie" });
const numbers = (six: ReturnType<typeof seat>) => six.map((p) => p?.number);

describe("the six places", () => {
  test("nobody moves while they stay on, whatever the order of the record", () => {
    const first = seat(nobody, [...five, goalie]);
    expect(numbers(first)).toEqual([3, 7, 11, 18, 22, 31]);
    const [three, , ...rest] = five;
    const next = seat(first, [goalie, one(40), ...rest.toReversed(), three!]);
    expect(numbers(next)).toEqual([3, 40, 11, 18, 22, 31]);
    expect(seat(next, [goalie, one(40), ...rest, three!])).toBe(next);
  });

  test("who left stays in the place, off the ice, until somebody comes", () => {
    const first = seat(nobody, five);
    const left = seat(first, five.slice(1));
    expect(left[0]).toMatchObject({ number: 3, gone: true });
    expect(named(left[0] ?? null)).toBe("Number 3, off the ice");
    // The empty sixth place is filled before a grey one.
    const came = seat(left, [...five.slice(1), one(40)]);
    expect(numbers(came)).toEqual([3, 7, 11, 18, 22, 40]);
    const back = seat(came, [...five, one(40)]);
    expect(back[0]).toMatchObject({ number: 3 });
    expect(back[0]?.gone).toBeUndefined();
  });

  test("the seventh waits for a place", () => {
    const seven = [...five, goalie, one(40)];
    const full = seat(nobody, seven);
    expect(numbers(full)).not.toContain(40);
    expect(numbers(seat(full, seven.slice(1)))).toEqual([
      40, 7, 11, 18, 22, 31,
    ]);
  });

  test("a new shift under a new key is the same sweater in the same place", () => {
    const first = seat(nobody, five);
    const next = seat(first, [
      ...five.slice(0, 4),
      one(22, { key: "another shift" }),
    ]);
    expect(next[4]).toMatchObject({ number: 22, key: "another shift" });
  });

  test("another part of the game keeps nobody's place", () => {
    const next = seat(seat(nobody, five), [one(40), one(41)]);
    expect(numbers(next)).toEqual([40, 41, ...Array(4).fill(undefined)]);
  });

  test("a sweater without a number has a place and words", () => {
    const [place] = seat(nobody, [one(null)]);
    expect(named(place ?? null)).toBe("Skater without a number");
    expect(named(null)).toBe("Nobody");
    expect(named(one(18, { mine: true }))).toBe("18 You");
  });
});

describe("whom the picture stays on", () => {
  const picked: Chosen = one(3);

  test("goes on under the next shift's key, and waits on the bench", () => {
    expect(goOn(picked, five)).toBe(picked);
    const bench = five.slice(1);
    expect(goOn(picked, bench)).toBe(picked);
    expect(isOn(picked, bench)).toBe(false);
    const back = goOn(picked, [...bench, one(3, { key: "next" })]);
    expect(back).toMatchObject({ key: "next", number: 3 });
  });

  test("ends rather than go to somebody else", () => {
    const twins = [one(3, { key: "a" }), one(3, { key: "b" })];
    expect(goOn(picked, twins)).toBeUndefined();
    expect(goOn(one(null), five)).toBeUndefined();
  });

  test("a goalie of another side with the same number is not the same person", () => {
    const other = one(3, { key: "x", side: "them" as OnIce["side"] });
    expect(goOn(picked, [other])).toBe(picked);
  });

  test("my own line holds through every shift", () => {
    const me = one(18, { mine: true });
    expect(goOn(me, five.slice(0, 3))).toBe(me);
    expect(isOn(me, [one(18, { key: "later", mine: true })])).toBe(true);
  });

  test("the list has every teammate once, on the ice or not", () => {
    const rows = team([22, 3, 9, 18], [one(3), goalie], 18);
    expect(rows.map((r) => r.number)).toEqual([3, 9, 22, 31]);
    expect(rows.map(wordFor)).toEqual(["Skater", "Skater", "Skater", "Goalie"]);
    // Somebody of the bench is taken on from their next shift.
    expect(goOn(rows[1], [one(9)])).toMatchObject({ key: "line 9" });
  });
});

describe("my number in the film", () => {
  const mine = (number: number | null) => one(number, { mine: true });
  /** Shifts of ten seconds, one each minute, with the number read in each. */
  const film = (read: (number | null | undefined)[]) => ({
    myShifts: () =>
      read.map((_, i) => ({ shift: i, from: i * 60, to: i * 60 + 10 })),
    held: (from: number) => read[Math.floor(from / 60)] !== undefined,
    on: (at: number) => [
      ...five,
      mine(read[Math.floor(at / 60)] as number | null),
    ],
  });

  test("a borrowed sweater is the number, from the last shift begun", () => {
    expect(wornByMe(film([17, 17]), 0)).toBe(17);
    expect(wornByMe(film([17, 71]), 1)).toBe(17);
    expect(wornByMe(film([17, 71]), 2)).toBe(71);
  });

  test("a shift not held yet, or without a number, asks the next one", () => {
    expect(wornByMe(film([undefined, null, 17]), 1)).toBe(17);
    expect(wornByMe(film([undefined, null]), 1)).toBeNull();
  });
});
