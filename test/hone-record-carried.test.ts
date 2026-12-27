import { describe, expect, it } from "vitest";
import type { NumberRow } from "../src/team/coaching/record/carry";
import {
  MINUTE,
  type PathRow,
  type SentHead,
  type Shift,
} from "../src/team/coaching/record/form";
import {
  carriedRows,
  type RecordGrant,
} from "../src/team/coaching/record/grant";
import { openRecord } from "../src/team/coaching/record/judge";
import drawn from "./fixtures/record/player-layers.json";

// The drawn game of video/tests/player_layers_made_up.py: each number read on
// a part of its path only.
const head = drawn.head as unknown as SentHead;
const read = drawn.read as unknown as NumberRow[];
/** Every sweater of our color. */
const ours = [
  { number: null, color: head.sides.a },
] as unknown as RecordGrant["ours"];
const sent = (minute: number, numbers = read) =>
  carriedRows(
    { game: true, ours, numbers },
    openRecord(head, {}),
    drawn.shifts as unknown as Shift[],
    head.sides,
    drawn.paths as unknown as PathRow[],
    minute * MINUTE,
    (minute + 1) * MINUTE - 1,
  );

describe("a minute's numbers", () => {
  it("are carried over the shifts, to before and after where they were read", () => {
    expect(sent(0)).toEqual(drawn.numbers["0"]);
    expect(sent(1)).toEqual(drawn.numbers["1"]);
    const [, , , , , from, to] = read[0] as NumberRow;
    expect(from).toBeGreaterThan(0);
    expect(to).toBeLessThan(249);
  });

  it("are nobody's where nothing was read on a shift", () => {
    expect(
      sent(
        0,
        read.filter((row) => row[1] !== 17),
      ).map((r) => r[1]),
    ).not.toContain(17);
  });
});
