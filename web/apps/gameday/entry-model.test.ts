import { describe, expect, it } from "vitest";
import {
  addFields,
  editFields,
  type GameDraft,
  type GameEntry,
  gameNear,
  startOf,
  twiceOf,
} from "./entry-model";

const LA = "America/Los_Angeles";
const TODAY = "2027-01-05";

describe("a local start", () => {
  it("is one instant on an ordinary day", () => {
    expect(startOf("2026-12-17", "20:30", LA, TODAY)).toEqual({
      kind: "at",
      at: Date.UTC(2026, 11, 18, 4, 30) / 1000,
    });
  });
  it("names both readings of a repeated time", () => {
    const near = "2027-09-01";
    expect(startOf("2027-11-07", "01:30", LA, near)).toEqual({
      kind: "twice",
      day: "Nov 7",
      names: ["PDT", "PST"],
    });
    expect(twiceOf("2027-11-07", "01:30", LA, near)).toEqual({
      label: "1:30 happens twice on Nov 7",
      choices: [
        { value: "PDT", label: "PDT, first" },
        { value: "PST", label: "PST, second" },
      ],
    });
  });
  it("carries the year of a day outside this one", () => {
    const eve = "2026-12-23";
    expect(startOf("2027-11-07", "01:30", LA, eve)).toMatchObject({
      day: "Nov 7, 2027",
    });
    expect(twiceOf("2027-11-07", "01:30", LA, eve)?.label).toBe(
      "1:30 happens twice on Nov 7, 2027",
    );
  });
  it("knows a time the clocks skip", () => {
    expect(startOf("2027-03-14", "02:30", LA, TODAY)).toMatchObject({
      kind: "gap",
      day: "Mar 14",
    });
    expect(twiceOf("2027-03-14", "02:30", LA, TODAY)).toBeNull();
  });
  it("refuses a date that does not exist and waits for half a start", () => {
    expect(startOf("2027-02-30", "20:30", LA, TODAY)).toEqual({
      kind: "bad-date",
    });
    expect(twiceOf("2027-11-07", "", LA, TODAY)).toBeNull();
  });
});

describe("the game in the way", () => {
  const game = (startsAt: number, over = {}) => ({
    startsAt,
    status: "scheduled",
    kind: "game",
    ...over,
  });
  it("is the only one within three hours", () => {
    const near = game(10_000);
    expect(gameNear([near, game(30_000)], 10_600)).toBe(near);
  });
  it("is nobody's guess when two are near, none is, or it is off", () => {
    expect(gameNear([game(10_000), game(11_000)], 10_600)).toBeNull();
    expect(gameNear([game(30_000)], 10_600)).toBeNull();
    expect(gameNear([game(10_000, { status: "cancelled" })], 1e4)).toBeNull();
    expect(gameNear([game(10_000, { kind: "practice" })], 1e4)).toBeNull();
  });
});

describe("what a new game sends", () => {
  const entry: GameEntry = {
    team: "owls",
    kind: "game",
    opponentTeam: "",
    opponent: " Wolves ",
    date: "2026-12-17",
    time: "20:30",
    pick: "",
    minutes: "",
    rink: " Rink 1 ",
  };
  it("leaves the length to the product when nobody typed one", () => {
    expect(addFields(entry, false)).toEqual({
      teamId: "owls",
      kind: "game",
      date: "2026-12-17",
      time: "20:30",
      opponent: "Wolves",
      rink: "Rink 1",
    });
  });
  it("has no opponent for a practice", () => {
    expect(addFields({ ...entry, kind: "practice" }, false)).not.toHaveProperty(
      "opponent",
    );
  });
  it("carries the team, the reading and the second yes", () => {
    expect(
      addFields(
        { ...entry, opponentTeam: "barn", pick: "PST", minutes: "60" },
        true,
      ),
    ).toMatchObject({
      opponentTeamId: "barn",
      pick: "PST",
      minutes: 60,
      force: true,
    });
  });
});

describe("what a changed game sends", () => {
  const before: GameDraft = {
    kind: "scrimmage",
    date: "2026-12-17",
    time: "20:30",
    pick: "",
    rink: "Rink 1",
    lockerRoom: "",
    dressMinutes: "",
    opponent: "Wolves",
    minutes: "75",
  };
  it("is nothing when nothing changed", () => {
    expect(editFields(before, { ...before })).toBeNull();
  });
  it("is only what changed", () => {
    expect(
      editFields(before, { ...before, lockerRoom: "4", dressMinutes: "10" }),
    ).toEqual({ lockerRoom: "4", dressMinutes: 10 });
    expect(editFields({ ...before, dressMinutes: "10" }, before)).toEqual({
      dressMinutes: null,
    });
  });
  it("leaves the opponent alone when it becomes a practice", () => {
    expect(
      editFields(before, { ...before, kind: "practice", opponent: "" }),
    ).toEqual({ kind: "practice" });
  });
});
