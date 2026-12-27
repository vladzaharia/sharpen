import { describe, expect, it } from "vitest";
import type { Taps } from "../../../../src/team/coaching/record/tap-types";
import { ApiError } from "../../../client";
import {
  answeredShift,
  askedShift,
  asks,
  kept,
  notice,
  outdated,
  refused,
  shiftCount,
  shiftsNow,
  skip,
  turn,
  visit,
} from "./tap-visit";

const shift = (number: number, from: number) => ({
  shift: `s${number}`,
  number,
  of: 6,
  from,
  to: from + 40,
});
const ask = (number: number, from: number) => ({
  ...shift(number, from),
  clip: { from: from + 2, to: from + 8 },
  path: number,
  with: [],
});
const three: Taps = {
  questions: 3,
  ask: [ask(5, 522), ask(2, 130), ask(6, 700)],
  answered: [],
  mine: [10],
};
const oneKept: Taps = {
  questions: 3,
  ask: [ask(2, 130), ask(6, 700)],
  answered: [{ ...shift(5, 522), answer: "me" }],
  mine: [10, 522],
};
const me = { shift: "s5", answer: "me" } as const;

describe("what is asked next", () => {
  it("goes on from an answer and from a skip, and asks nothing twice", () => {
    const first = visit(three);
    expect(asks(first)?.shift).toBe("s5");
    expect(turn(first)).toBe("1 of 3");
    const second = kept(first, oneKept, me);
    expect(asks(second)?.shift).toBe("s2");
    expect(turn(second)).toBe("2 of 3");
    const third = skip(second, "s2");
    expect(asks(third)?.shift).toBe("s6");
    expect(turn(third)).toBe("3 of 3");
    expect(asks(skip(third, "s6"))).toBeUndefined();
    // The skipped ones are there again with the next visit.
    expect(asks(visit(third.taps))?.shift).toBe("s2");
  });
  it("asks the one that was taken back before the others", () => {
    const back = { ...three, ask: [ask(2, 130), ask(6, 700), ask(5, 522)] };
    const now = kept(visit(oneKept), back, { shift: "s5", answer: null });
    expect(asks(now)?.shift).toBe("s5");
    expect(asks(kept(now, oneKept, me))?.shift).toBe("s2");
  });
});

describe("a press that was not kept", () => {
  it("leaves the question, with the server's words", () => {
    const error = new ApiError("Another number was read there", 400);
    const now = refused(visit(three), error, me);
    expect(asks(now)?.shift).toBe("s5");
    expect(now.taps).toBe(three);
    expect(now.said).toEqual({ words: "Another number was read there" });
    expect(outdated(error)).toBe(false);
    expect(outdated(new ApiError("Film changed. Try again.", 400))).toBe(true);
    expect(skip(now, "s5").said).toBeUndefined();
    expect(kept(now, oneKept, me).said).toBeUndefined();
  });
  it("can be sent again when no answer came", () => {
    for (const error of [
      new TypeError("Failed to fetch"),
      new ApiError("Internal", 500),
      new ApiError(
        "Sign in to the network",
        403,
        undefined,
        undefined,
        undefined,
        undefined,
        true,
      ),
    ])
      expect(refused(visit(three), error, me).said).toEqual({
        words: "Couldn't save",
        again: me,
      });
  });
});

describe("the words", () => {
  it("say the shift, its place in the film and what an answer did", () => {
    expect(askedShift(shift(5, 522))).toBe("Shift 5 of 6, 8:42 into the film");
    expect(answeredShift(shift(5, 522))).toBe("Shift 5, 8:42");
    const late = { ...shift(5, 520), clip: { from: 522.9, to: 534 } };
    expect(askedShift(late)).toBe("Shift 5 of 6, 8:42 into the film");
    expect(answeredShift(late)).toBe("Shift 5, 8:42");
    expect(shiftCount(1)).toBe("1 shift");
    expect(shiftCount(3)).toBe("3 shifts");
    expect(notice(me)).toBe("Added to My shifts");
    expect(notice({ ...me, answer: "not" })).toBe("Left out of My shifts");
    expect(notice({ ...me, answer: null })).toBeUndefined();
  });
});

describe("my shifts", () => {
  const held = [
    { from: 10, to: 60 },
    { from: 300, to: 340 },
  ];
  it("follow the answer by the second they start at", () => {
    expect(shiftsNow(held, [10, 300, 522], three.ask)).toEqual([
      ...held,
      { from: 522, to: 562 },
    ]);
    expect(shiftsNow(held, [300], three.ask)).toEqual([held[1]]);
    expect(shiftsNow(held, [999], three.ask)).toEqual([]);
  });
});
