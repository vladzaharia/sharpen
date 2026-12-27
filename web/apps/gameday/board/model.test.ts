import { describe, expect, it } from "vitest";
import { effectiveLineup } from "../lineup-model";
import type { Game } from "../ops";
import {
  boardOf,
  movedWords,
  moveFor,
  nextOf,
  quietOf,
  spotName,
  statusOf,
  swapsOf,
} from "./model";

const slot = (name: string, personId: string | null, position = "W") => ({
  slot: name,
  personId,
  position,
});
const slots = [
  slot("G1", null, "G"),
  slot("L1C", "kim", "C"),
  slot("L1W1", "sam"),
  slot("L1W2", "moe"),
  slot("P1L", "nik", "D"),
  slot("P1R", "ola", "D"),
  slot("L2C", "rae", "C"),
  slot("S1", "ben", "X"),
];
const game = (all = slots) =>
  ({
    id: "g1",
    roster: { state: "published", revision: 3, slots: all },
  }) as unknown as Game;
const move = (from: string, to: string) => ({
  payload: {
    action: "roster-move",
    gameId: "g1",
    from,
    to,
    expectedRevision: 3,
  },
});
const board = (ops: { payload: object }[] = [], all = slots) =>
  boardOf(effectiveLineup(game(all), ops).groups);
const who = (it: ReturnType<typeof board>) => ({
  ice: Object.fromEntries(
    [...it.goalies, ...it.lines.flatMap((line) => line.spots)].map((s) => [
      s.slot,
      s.personId,
    ]),
  ),
  spares: it.spares.map((row) => row.personId),
  scratched: it.scratched.map((row) => row.personId),
});

describe("the board", () => {
  it("stands every line from left to right, defense behind", () => {
    const [first, second] = board().lines;
    expect(first?.name).toBe("Line 1");
    expect(first?.spots.map(({ at }) => at)).toEqual([
      "LW",
      "C",
      "RW",
      "LD",
      "RD",
    ]);
    expect(second?.spots.map(({ personId }) => personId)).toEqual(["rae"]);
    expect(spotName(first?.spots[0] as never)).toBe("Line 1, left wing");
  });
  it("numbers a line without positions", () => {
    const it = board([], [slot("L1S1", "kim"), slot("L1S2", null)]);
    expect(it.numbered).toBe(true);
    expect(it.lines[0]?.spots.map(({ mark, at }) => [mark, at])).toEqual([
      ["1", null],
      ["2", null],
    ]);
  });
  it("shows an unsent move off the ice as the server will make it", () => {
    const it = who(board([move("L1W2", "spare")]));
    expect(it.ice.L1W2).toBeNull();
    expect(it.spares).toEqual(["ben", "moe"]);
  });
  it("takes the emptied place off the ice away", () => {
    const it = who(board([move("S1", "L1W2"), move("L1W2", "scratch")]));
    expect(it.ice.L1W2).toBeNull();
    expect(it.spares).toEqual(["moe"]);
    expect(it.scratched).toEqual(["ben"]);
  });
});

describe("a move", () => {
  const taken = () => true;
  it("puts a spare in when a player is dropped on them", () => {
    expect(moveFor("L1W2", "S1", taken)).toEqual({ from: "S1", to: "L1W2" });
  });
  it("names the group, never a place in it", () => {
    expect(moveFor("L1W2", "spare", taken)).toEqual({
      from: "L1W2",
      to: "spare",
    });
    expect(moveFor("SC1", "S1", taken)).toEqual({ from: "SC1", to: "spare" });
  });
  it("is none between two spares or two places of one numbered line", () => {
    expect(moveFor("S1", "S2", taken)).toBeNull();
    expect(moveFor("S1", "spare", taken)).toBeNull();
    expect(moveFor("L1S1", "L1S2", taken)).toBeNull();
  });
  it("says where they went", () => {
    expect(movedWords("Moe", "L2W1")).toBe("Moe to Line 2");
    expect(movedWords("Moe", "L2W1", "Lee")).toBe("Moe and Lee swapped");
    expect(movedWords("Moe", "G1")).toBe("Moe is in goal");
    expect(movedWords("Moe", "spare")).toBe("Moe is a spare");
  });
});

describe("what the page says", () => {
  const roster = { state: "published", staged: 0 };
  const full = board([], [slot("G1", "dee", "G"), slot("L1C", "kim", "C")]);
  const base = { enabled: true, beforeStart: true };
  it("asks for one thing at a time", () => {
    expect(nextOf({ ...base, roster: null, board: board() })).toBe("build");
    expect(
      nextOf({
        ...base,
        roster: { state: "draft", staged: 0 },
        board: board(),
      }),
    ).toBe("publish");
    expect(
      nextOf({ ...base, roster: { ...roster, staged: 2 }, board: board() }),
    ).toBe("update");
    expect(nextOf({ ...base, roster, board: board() })).toBe("goalie");
    expect(nextOf({ ...base, roster, board: full })).toBe("roll");
    expect(nextOf({ ...base, roster, board: full, rolled: true })).toBe(
      "after",
    );
    expect(nextOf({ ...base, enabled: false, roster, board: full })).toBe(
      "lineups",
    );
  });
  it("tells what players see now", () => {
    expect(statusOf({ roster: null, opens: null, at: null }).text).toBe(
      "No lineup yet",
    );
    expect(
      statusOf({
        roster: { ...roster, staged: 1 },
        opens: null,
        at: "5:02 PM",
      }),
    ).toEqual({ text: "Published 5:02 PM, 1 change since", open: false });
    expect(statusOf({ roster, opens: "Thu 9:30 AM", at: null }).text).toBe(
      "Lineup edits open Thu 9:30 AM",
    );
  });
  it("lists who goes out and who comes in", () => {
    const now = board([move("S1", "L1W2")]);
    expect(
      swapsOf(
        now,
        slots.map(({ slot, personId }) => ({ slot, personId })),
      ),
    ).toEqual([{ place: "Line 1, right wing", out: "moe", in: "ben" }]);
  });
  it("lists a change nobody swaps in or out for", () => {
    const published = slots.map(({ slot, personId }) => ({ slot, personId }));
    const now = board([move("S1", "scratch")]);
    expect(swapsOf(now, published)).toEqual([]);
    expect(quietOf(now, published, [])).toEqual([
      { personId: "ben", place: "Scratch" },
    ]);
  });
});
