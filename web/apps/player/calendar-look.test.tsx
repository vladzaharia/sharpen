import { describe, expect, it } from "vitest";
import { eventLook } from "../calendar/event-sheet";
import { waitsOf } from "../calendar/waits";
import type { PlayerGameRow } from "./api";
import { endedWords, gameLook, wantsAnswer } from "./calendar-look";
import { gameLook as strideLook } from "./next/game";
import { aheadRow } from "./next/night";
import { changedWords, standingWords } from "./shared";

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

describe("my answer on a line of Stride", () => {
  const waitlist = { place: 2, seat: "skater" } as PlayerGameRow["waitlist"];
  it("never says In for a yes on the waitlist", () => {
    expect(standingWords(game({ mine: mine("in"), waitlist }))).toBe(
      "Waitlist, 2nd",
    );
    expect(standingWords(game({ mine: mine("in") }))).toBe("In");
    expect(standingWords(game({ mine: mine("out"), waitlist }))).toBe("Out");
  });
  const full = game({ mine: mine("in"), waitlist });
  it("says the waitlist on a line of Coming up", () => {
    const line = aheadRow(
      { kind: "game", game: full } as Parameters<typeof aheadRow>[0],
      full.timeZone,
      NOW,
      () => <span />,
    );
    expect(line.meta).toContain("Waitlist, 2nd");
    expect(line.meta).not.toContain("In");
  });
  it("says the waitlist on the shut strip", () => {
    const look = strideLook(
      { kind: "game", game: full } as Parameters<typeof strideLook>[0],
      { now: NOW, tripOf: () => undefined, me: {} } as unknown as Parameters<
        typeof strideLook
      >[1],
    );
    expect(look.shut.fact).toBe("Waitlist, 2nd");
  });
  it("says the waitlist in the toast of a changed answer", () => {
    expect(changedWords(full, full.startsAt)).toBe(
      "Answers changed. 2nd on the waitlist.",
    );
    expect(changedWords(game({ mine: mine("in") }), full.startsAt)).toBe(
      "Answers changed. You’re In now.",
    );
  });
});

describe("what waits in the agenda", () => {
  const on = { startsAt: NOW - 600, endsAt: NOW + 3_000 };
  const waits = (more?: Partial<PlayerGameRow>) =>
    waitsOf(gameLook(game(more), NOW));

  it("marks an unanswered game as waiting for an answer", () => {
    expect(waits()).toBe("answer");
    expect(waits({ mine: mine("in") })).toBeUndefined();
  });
  it("says a game that is on is in progress and asks nothing", () => {
    expect(states(on)).toEqual(["In progress"]);
    expect(states({ ...on, mine: mine("in") })).toEqual(["In progress", "In"]);
    expect(waits(on)).toBe("underway");
  });
  it("leaves a game that is over or called off unmarked", () => {
    expect(waits(past as Partial<PlayerGameRow>)).toBeUndefined();
    expect(waits({ state: "cancelled" })).toBeUndefined();
  });
  it("marks a team event the same two ways", () => {
    const event = (startsAt: number, cancelled = false) =>
      waitsOf(
        eventLook(
          {
            title: "Skate",
            teamName: "Puck Hogs",
            place: "",
            startsAt,
            endsAt: startsAt + 3_600,
            cancelled,
            canAnswer: true,
          },
          NOW,
        ),
      );
    expect(event(NOW + 86_400)).toBe("answer");
    expect(event(NOW - 600)).toBe("underway");
    expect(event(NOW - 600, true)).toBeUndefined();
  });
});
