import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Plan } from "../../../src/mobile/model";
import type { MyAnswer } from "../../../src/player/views";
import { carAt, minuteAt, nightOf, sceneryOf, timeAt } from "./road-map";
import {
  answerAsk,
  changedLine,
  changedWords,
  daylight,
  holdsSpot,
  lookAt,
  lostTrip,
  partAt,
  partsOf,
  spotWords,
  stopsOf,
  waiting,
  wordsOf,
} from "./trip-words";

const at = (time: string) => Date.parse(`2026-12-17T${time}:00-08:00`);
const plan = {
  id: "game-1",
  kind: "game",
  title: "Owls vs Wolves",
  place: "Twin Rinks",
  zone: "America/Los_Angeles",
  start: at("21:30"),
  end: at("22:45"),
  pack: at("20:15"),
  leave: at("20:30"),
  arrive: at("21:00"),
  dress: at("21:20"),
  headHome: at("22:50"),
  back: at("23:15"),
  room: "3",
  jersey: "dark",
  confirmed: true,
  cancelled: false,
} as Plan;
/** A rental without any travel time. */
const bare = {
  ...plan,
  kind: "event",
  pack: undefined,
  leave: undefined,
  arrive: undefined,
  dress: undefined,
  headHome: undefined,
  back: undefined,
} as Plan;

describe("the parts of a trip", () => {
  it.each([
    ["17:45", "night"],
    ["20:30", "drive"],
    ["20:54", "drive"],
    ["20:55", "arrive"],
    ["21:00", "dressing"],
    ["21:29", "dressing"],
    ["21:30", "playing"],
    ["22:50", "home"],
    ["23:40", "home"],
  ])("at %s it is %s", (time, part) => {
    expect(partAt(plan, at(time), 5)).toBe(part);
  });
  it("leaves out what no time decides", () => {
    expect(partsOf(bare)).toEqual(["night", "playing"]);
    expect(partAt(bare, at("20:00"), 5)).toBe("night");
    expect(partAt(bare, at("22:55"), 5)).toBe("playing");
    expect(stopsOf(bare, 5).map(({ name }) => name)).toEqual([
      "Starts",
      "Ends",
    ]);
  });
  it("looks at a part inside that part", () => {
    for (const part of partsOf(plan))
      expect(partAt(plan, lookAt(plan, part, 5), 5)).toBe(part);
  });
  it("lists the night with what lies between", () => {
    expect(
      stopsOf(plan, 5).map(({ name, lasts, fact }) => [name, lasts, fact]),
    ).toEqual([
      ["Pack", 15, undefined],
      ["Leave", 25, "25 min drive"],
      ["Park", 5, undefined],
      ["Arrive", 20, "Locker room 3"],
      ["Dressed", 10, "Dark jersey"],
      ["Puck drop", 75, "Twin Rinks"],
      ["Final horn", 5, undefined],
      ["Head home", 25, "25 min drive"],
      ["Home", undefined, undefined],
    ]);
    expect(waiting(plan, "arrive").name).toBe("Locker room 3");
    expect(waiting({ ...plan, room: undefined }, "arrive").name).toBe("Arrive");
  });
});

describe("the words of a part", () => {
  const said = (
    part: Parameters<typeof wordsOf>[1],
    time: string,
    live = true,
  ) => wordsOf(plan, part, at(time), live);
  it("counts down while it is now", () => {
    expect(said("night", "17:45")).toEqual({
      lede: "Leave in 2 h 45 min",
      big: "8:30",
    });
    expect(said("night", "20:30").lede).toBe("Leave now");
    expect(said("drive", "20:37")).toEqual({
      lede: "Arrive in 23 min",
      big: "9:00",
    });
    expect(said("dressing", "21:07")).toEqual({
      lede: "Dressed in",
      big: "13 min",
    });
    expect(said("dressing", "21:24")).toEqual({
      lede: "On the ice in",
      big: "6 min",
    });
    expect(said("home", "23:02").lede).toBe("Home in 13 min");
    expect(said("home", "23:20").lede).toBe("Home");
  });
  it("says plain times while it is looked at", () => {
    expect(said("drive", "17:45", false).lede).toBe("Arrive");
    expect(said("dressing", "17:45", false)).toEqual({
      lede: "Dressed by",
      big: "9:20",
    });
  });
  it("sends me to the room only when there is one", () => {
    expect(said("arrive", "20:56").big).toBe("Room 3");
    expect(
      wordsOf({ ...plan, room: undefined }, "arrive", at("20:56"), true),
    ).toEqual({ lede: "Be there by", big: "9:00" });
  });
  it("knows morning from night", () => {
    expect(daylight(plan)).toBe(false);
    expect(daylight({ ...plan, leave: at("09:10") })).toBe(true);
  });
});

describe("the road", () => {
  const night = nightOf(plan, 5);
  it("lays the real times out in minutes", () => {
    expect(night).toMatchObject({
      length: 225,
      leave: 30,
      park: 55,
      arrive: 60,
      start: 90,
      end: 165,
      out: 170,
      back: 195,
    });
    expect(minuteAt(night, at("20:41"))).toBe(41);
    expect(timeAt(night, 41)).toBe(at("20:41"));
    expect(minuteAt(night, at("08:00"))).toBe(6);
  });
  it("drives there and back, and parks between", () => {
    expect(carAt(night, 10)).toEqual({ at: 25, drives: false });
    expect(carAt(night, 41)).toEqual({ at: 41, drives: true });
    expect(carAt(night, 100)).toEqual({ at: 54.4, drives: false });
    expect(carAt(night, 180)?.drives).toBe(true);
    expect(carAt(night, 220)).toEqual({ at: 191, drives: false });
  });
  it("keeps the trees out of the houses and the rink", () => {
    const { trees, houses, rink, room, ice } = sceneryOf(night);
    expect(houses).toEqual([8, 195]);
    expect(room?.[0]).toBeGreaterThan(rink[0]);
    expect(ice).toEqual([90, 166]);
    for (const [tree] of trees) {
      expect(tree < rink[0] || tree > rink[1]).toBe(true);
      for (const house of houses)
        expect(tree < house || tree > house + 11.3).toBe(true);
    }
  });
  it("draws a trip without travel times without a car", () => {
    const still = nightOf(bare, 5);
    expect(carAt(still, 40)).toBeNull();
    expect(sceneryOf(still)).toMatchObject({ houses: [], lamps: [] });
    expect(sceneryOf(still).room).toBeUndefined();
  });
});

describe("a trip whose game changed", () => {
  it("tells a cancelled game from one that is gone", () => {
    expect(lostTrip([{ ...plan, cancelled: true }], plan.id)).toBe("cancelled");
    expect(lostTrip([], plan.id)).toBe("gone");
    expect(lostTrip([plan], plan.id)).toBeUndefined();
    expect(lostTrip([], undefined)).toBeUndefined();
  });
  it("says that a game moved", () => {
    expect(spotWords(true, "7:15 PM")).toBe("Time changed, was 7:15 PM.");
    expect(spotWords(false, "7:15 PM")).toBe(
      "Time changed, was 7:15 PM. Your spot isn’t confirmed.",
    );
    expect(spotWords(false, "")).toBe("Your spot isn’t confirmed.");
    expect(spotWords(true, "")).toBeUndefined();
  });
  it("asks again about a moved game that is still ahead", () => {
    const moved = { reconfirm: true, mine: { status: "in" } };
    expect(answerAsk(moved, true)).toBe("again");
    expect(answerAsk(moved, false)).toBeUndefined();
    expect(answerAsk({ reconfirm: false, mine: { status: "in" } }, true)).toBe(
      undefined,
    );
    expect(answerAsk({ reconfirm: false, mine: null }, true)).toBe("first");
    expect(answerAsk({ ...moved, guest: {} }, true)).toBeUndefined();
  });
  it("holds the spot as soon as In is saved", () => {
    const row = { reconfirm: false, mine: { status: "in" } };
    expect(holdsSpot(false, row)).toBe(true);
    expect(holdsSpot(false, { ...row, reconfirm: true })).toBe(false);
    expect(holdsSpot(false, { ...row, mine: { status: "maybe" } })).toBe(false);
    expect(holdsSpot(true, undefined)).toBe(true);
  });
});

describe("a trip that is no longer ahead", () => {
  // The suite's own clock stands in another year, which a date would name.
  beforeEach(() => vi.setSystemTime(at("12:00")));
  afterEach(() => vi.useRealTimers());
  const row = {
    state: "scheduled" as const,
    startsAt: at("21:30") / 1000,
    endsAt: at("22:45") / 1000,
    mine: null,
    timeZone: "America/Los_Angeles",
    place: "Twin Rinks",
    opponent: "Wolves",
    kind: "game",
  };
  const kept = {
    cancelled: false,
    start: row.startsAt * 1000,
    end: row.endsAt * 1000,
    place: "Twin Rinks",
  };
  const before = row.startsAt * 1000 - 3_600_000;
  it("says the same in one line", () => {
    const moved = changedWords(
      { ...kept, start: kept.start - 3_600_000 },
      row,
      before,
    );
    expect(moved && changedLine(moved)).toBe(
      "vs Wolves is now Thu Dec 17, 9:30\u00a0PM, Twin Rinks",
    );
    const off = changedWords({ ...kept, cancelled: true }, row, before);
    expect(off && changedLine(off)).toBe("vs Wolves: Cancelled");
  });
  it("says which game and what became of it", () => {
    expect(
      changedWords({ ...kept, start: kept.start - 3_600_000 }, row, before),
    ).toMatchObject({
      name: "vs Wolves",
      moved: true,
      lines: ["Thu Dec 17", "9:30\u00a0PM"],
      aside: "Twin Rinks",
    });
    expect(
      changedWords({ ...kept, cancelled: true }, row, before)?.lines,
    ).toEqual(["Cancelled"]);
    expect(
      changedWords({ ...kept, final: true }, undefined, before)?.lines,
    ).toEqual(["Final"]);
    expect(changedWords(undefined, undefined, before)).toBeUndefined();
  });
  it("never calls a plan still ahead over", () => {
    expect(changedWords(kept, undefined, before)).toBeUndefined();
    expect(changedWords(kept, undefined, kept.end)?.lines).toEqual(["Over"]);
  });
  it("says a move only when the time or the place differs", () => {
    const same = changedWords(
      kept,
      { ...row, place: "Twin Rinks, room 2" },
      before,
    );
    expect(same?.moved).toBeFalsy();
    expect(same?.lines).toEqual(["Thu Dec 17", "9:30\u00a0PM"]);
    expect(
      changedWords({ ...kept, place: "Ice Barn" }, row, before)?.moved,
    ).toBe(true);
    expect(
      changedWords(
        kept,
        { ...row, mine: { status: "out" } as MyAnswer },
        before,
      )?.lines,
    ).toEqual(["Out"]);
    expect(changedWords(kept, row, row.endsAt * 1000 + 1)?.lines).toEqual([
      "Over",
    ]);
  });
});
