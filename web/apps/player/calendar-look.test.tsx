import { describe, expect, it } from "vitest";
import type { PlayerGameRow } from "./api";
import { endedWords, gameLook, wantsAnswer } from "./calendar-look";

const NOW = 1_797_300_000;
const game = (more: Partial<PlayerGameRow> = {}) =>
  ({
    id: "g",
    teamId: "t",
    teamName: "Puck Hogs",
    opponent: "Wolves",
    kind: "league",
    state: "scheduled",
    startsAt: NOW + 3 * 86_400,
    endsAt: NOW + 3 * 86_400 + 4_500,
    timeZone: "America/Los_Angeles",
    mine: null,
    waitlist: null,
    duties: [],
    result: null,
    clash: false,
    reconfirm: false,
    place: "",
    ...more,
  }) as unknown as PlayerGameRow;
const states = (more?: Partial<PlayerGameRow>) =>
  gameLook(game(more), NOW).states?.map(({ text }) => text);
const mine = (status: "in" | "maybe" | "out") =>
  ({ status, note: "", version: 1 }) as unknown as PlayerGameRow["mine"];
const past = { state: "final", startsAt: NOW - 9_000, endsAt: NOW - 4_500 };

describe("the line of a game among the days", () => {
  it("says what I answered, or asks", () => {
    expect(states()).toEqual(["In or out?"]);
    expect(states({ mine: mine("in") })).toEqual(["In"]);
    expect(
      states({
        mine: mine("in"),
        waitlist: { place: 1, seat: "skater" } as PlayerGameRow["waitlist"],
      }),
    ).toEqual(["Waitlist, 1st"]);
    expect(states({ mine: mine("in"), clash: true })).toEqual([
      "In",
      "Two games",
    ]);
  });
  it("goes quiet when I am out and names a game called off", () => {
    expect(gameLook(game({ mine: mine("out") }), NOW).paint).toBe("steel");
    const off = gameLook(game({ state: "postponed" }), NOW);
    expect(off.off).toBe("Postponed");
    expect(off.states).toEqual([]);
  });
  it("shows a result by its digits, and says so when there is none", () => {
    const result = (goalsFor: number | null, forfeit = false) =>
      ({ goalsFor, goalsAgainst: 2, forfeit }) as PlayerGameRow["result"];
    const row = (value: PlayerGameRow["result"]) =>
      game({ ...past, result: value } as Partial<PlayerGameRow>);
    expect(endedWords(row(result(4)))).toEqual({ text: "Won", digits: "4–2" });
    expect(endedWords(row(result(2))).text).toBe("Tied");
    expect(endedWords(row(result(1, true)))).toEqual({
      text: "Lost by forfeit",
    });
    expect(endedWords(row(null))).toEqual({ text: "No score" });
    expect(gameLook(row(result(4)), NOW).paint).toBe("snow");
  });
  it("wants my word on open games only", () => {
    expect(wantsAnswer(game(), NOW)).toBe(true);
    expect(wantsAnswer(game({ mine: mine("in") }), NOW)).toBe(false);
    expect(wantsAnswer(game({ mine: mine("in"), reconfirm: true }), NOW)).toBe(
      true,
    );
    expect(wantsAnswer(game({ state: "cancelled" }), NOW)).toBe(false);
  });
});
