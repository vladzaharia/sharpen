import { expect, it } from "vitest";
import { ApiError } from "../../client";
import type { Op } from "../queue-store";
import {
  classify,
  eventShown,
  followed,
  refused,
  standing,
  withWaiting,
} from "./answers";
import type { Actions, PlayerGameRow, TeamEvent } from "./api";

const row = {
  id: "g",
  reconfirm: true,
  mine: { status: "maybe", note: "Tape", version: 4 },
} as PlayerGameRow;
const op = (payload: object): Op => ({ opId: "o", at: 0, payload });

it("shows what was said while it waits", () => {
  const ops = [
    op({ action: "answer", gameId: "g", status: "in" }),
    op({ action: "running-late", gameId: "g", minutes: 10 }),
    op({ action: "note", gameId: "other", note: "No" }),
  ];
  expect(withWaiting(row, ops)).toMatchObject({
    pending: true,
    row: {
      reconfirm: false,
      mine: { status: "in", note: "Tape", runningLate: { minutes: 10 } },
    },
  });
  expect(withWaiting(row, [])).toEqual({
    row,
    pending: false,
    answering: false,
  });
});

it("lets a second change of a game follow the first", () => {
  const change = {
    action: "note" as const,
    gameId: "g",
    note: "Late",
    expectedVersion: 4,
    expectedStartsAt: 9,
  };
  const first = op({ action: "answer", gameId: "g", status: "in" });
  expect(followed(change, [])).toBe(change);
  expect(followed(change, [first])).toEqual({
    action: "note",
    gameId: "g",
    note: "Late",
    expectedStartsAt: 9,
  });
});

it("keeps an answer while the person is signed out and drops a refusal", () => {
  const refused = (status: number) => new ApiError("No", status);
  expect(classify(refused(401))).toBe("hold");
  expect(classify(refused(409))).toBe("drop");
  expect(classify(refused(500))).toBe("retry");
  expect(classify(new Error("offline"))).toBe("retry");
});

it("sends a later answer after a refusal and names what was not saved", () => {
  const change = (opId: string, action: string, gameId = "g"): Op => ({
    opId,
    at: 0,
    payload: { action, gameId, about: "Owls vs Pucks" },
  });
  const note = change("1", "note");
  const waiting = [
    note,
    change("2", "answer"),
    change("3", "running-late"),
    change("4", "note", "other"),
  ];
  expect(refused(note, waiting, "Too long.")).toEqual({
    gone: ["3"],
    words: "Your note and change for Owls vs Pucks were not saved. Too long.",
  });
  expect(refused(note, [note, waiting[1] as Op], "Too long.")).toEqual({
    gone: [],
    words: "Your note for Owls vs Pucks was not saved. Too long.",
  });
});

const dinner = (myAnswer: string | null, version: number | null) =>
  ({
    id: "e",
    cancelled: false,
    myAnswer,
    myAnswerVersion: version,
    counts: { in: 1, maybe: 0, out: 0 },
  }) as TeamEvent;
const kept: Actions["event-answer"]["result"] = {
  answer: { eventId: "e", status: "maybe", version: 2, changed: true },
  counts: { in: 0, maybe: 1, out: 0 },
};

it("keeps a saved event answer when an older read lands after it", () => {
  for (const older of [dinner(null, null), dinner("in", 1)])
    expect(eventShown(older, kept)).toEqual({
      value: "maybe",
      counts: kept.counts,
      version: 2,
    });
});

it("shows the read once it is as new as the saved event answer", () => {
  for (const read of [dinner("maybe", 2), dinner("out", 3)])
    expect(eventShown(read, kept)).toMatchObject({
      value: read.myAnswer,
      version: read.myAnswerVersion,
    });
});

it("shows the read of a cancelled event and of another event", () => {
  const cancelled = { ...dinner("in", 1), cancelled: true };
  const other = { ...dinner("in", 1), id: "other" };
  for (const read of [cancelled, other])
    expect(eventShown(read, kept).value).toBe("in");
});

it("holds a saved answer until Home is read again", () => {
  const home = { read: 1 };
  const said = op({ action: "answer", gameId: "g", status: "in" });
  const sent = { data: home, ops: [said], held: [] };
  const held = standing(sent, home, [], () => true);
  expect(held.held).toEqual([said]);
  expect(standing(sent, home, [], () => false).held).toEqual([]);
  expect(standing(held, { read: 2 }, [], () => true).held).toEqual([]);
});
