import { expect, it } from "vitest";
import { ApiError } from "../../client";
import type { Op } from "../queue-store";
import { classify, followed, refused, withWaiting } from "./answers";
import type { PlayerGameRow } from "./api";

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
  expect(withWaiting(row, [])).toEqual({ row, pending: false });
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
