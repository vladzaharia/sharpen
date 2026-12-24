import { describe, expect, it } from "vitest";
import type { TeamEvent } from "../../../src/team/events";
import {
  afterGame,
  comingEvening,
  eventChanges,
  eventFaults,
  eventTimes,
  fieldsOf,
  noReply,
  reviewReason,
  withQueued,
} from "./event-model";

const zone = "America/Los_Angeles";
const startsAt = Date.UTC(2027, 0, 1, 7, 45) / 1000;
const end = startsAt + 3600;
const game = {
  id: "game",
  kind: "game",
  opponent: "Wolves",
  startsAt: startsAt - 5400,
  endsAt: startsAt - 900,
  linkedStartsAt: startsAt - 5400,
  status: "scheduled",
  timeZone: zone,
};
const event: TeamEvent = {
  id: "e",
  teamId: "a",
  title: "Drinks",
  place: "Rink café",
  note: "",
  startsAt,
  endsAt: end,
  gameId: game.id,
  game,
  cancelled: false,
  version: 2,
  counts: { in: 1, maybe: 1, out: 0 },
};
const TODAY = "2027-01-05";
const fields = {
  title: event.title,
  place: event.place,
  date: "2026-12-31",
  start: "23:45",
  endDate: "2027-01-01",
  end: "00:45",
};
const op = (payload: object) => ({ opId: "q", at: 1, payload });
const edit = {
  action: "event-edit",
  eventId: "e",
  team: "a",
  expectedVersion: 2,
};

describe("Rally gatherings", () => {
  it("starts a new event on the coming Saturday evening, or on the day it was asked for", () => {
    const on = (today: string, day?: string) => comingEvening(today, day).date;
    expect(comingEvening("2026-12-17")).toMatchObject({
      date: "2026-12-19",
      start: "18:00",
      endDate: "2026-12-19",
      end: "20:00",
    });
    expect(on("2026-12-19")).toBe("2026-12-26");
    expect(on("2026-12-20")).toBe("2026-12-26");
    expect(on("2026-12-17", "2026-12-24")).toBe("2026-12-24");
  });

  it("names every field that is missing or wrong at once", () => {
    const wrong = (change: object) =>
      eventFaults({ ...fields, ...change }, zone, TODAY).map(
        ({ field, message }) => `${field}: ${message}`,
      );
    expect(wrong({})).toEqual([]);
    expect(wrong({ title: " ", endDate: "2026-12-31", end: "22:00" })).toEqual([
      "title: Enter a title.",
      "end: The end must be after the start.",
    ]);
    expect(wrong({ date: "", start: "" })).toEqual([
      "date: Enter a date.",
      "start: Enter a time.",
    ]);
    expect(
      wrong({
        date: "2027-03-14",
        start: "02:30",
        endDate: "2027-03-14",
        end: "05:00",
      }),
    ).toEqual([expect.stringMatching(/^start: That time doesn’t exist on /)]);
  });

  it("knows who on the team has not answered", () => {
    const players = [{ personId: "a" }, { personId: "b" }];
    expect(noReply(players, [{ personId: "b" }, { personId: "c" }])).toEqual([
      { personId: "a" },
    ]);
  });

  it("starts after the game through midnight and the new year, including games that end tomorrow", () => {
    expect(afterGame(game.endsAt, zone)).toEqual({
      ...fields,
      title: "",
      place: "",
    });
    expect(afterGame(game.endsAt + 1800, zone)).toMatchObject({
      date: "2027-01-01",
      start: "00:15",
      endDate: "2027-01-01",
      end: "01:15",
    });
    expect(fieldsOf(event, zone)).toEqual(fields);
    expect(eventTimes(fields, zone, TODAY)).toEqual({
      ok: true,
      startsAt,
      endsAt: end,
    });
    expect(
      eventTimes({ ...fields, endDate: undefined }, zone, TODAY),
    ).toMatchObject({
      ok: false,
      field: "end",
    });
  });
  it.each([
    ["2027-03-14", "02:30", "doesn’t exist"],
    ["2027-11-07", "01:30", "happens twice"],
  ])("refuses an invalid clock at either end on %s", (date, time, why) => {
    for (const field of ["start", "end"] as const)
      expect(
        eventTimes(
          { ...fields, date, endDate: date, [field]: time },
          zone,
          TODAY,
        ),
      ).toMatchObject({
        ok: false,
        field,
        message: expect.stringContaining(why),
      });
    expect(
      eventTimes({ ...fields, endDate: "2027-02-29" }, zone, TODAY),
    ).toMatchObject({ ok: false, field: "endDate" });
  });
  it("omits untouched associations and changes only the relationship for a detach, review or move", () => {
    const linked = { ...fields, gameId: game.id };
    expect(eventChanges(linked, linked)).toEqual(fields);
    expect(eventChanges({ ...linked, gameId: null }, linked)).toEqual({
      gameId: null,
    });
    expect(
      eventChanges(
        { ...linked, gameId: "other", confirmGameStartsAt: 10 },
        linked,
      ),
    ).toEqual({ gameId: "other", confirmGameStartsAt: 10 });
    expect(
      eventChanges({ ...linked, confirmGameStartsAt: game.startsAt }, linked),
    ).toEqual({ gameId: "game", confirmGameStartsAt: game.startsAt });
    expect(reviewReason(game)).toBeNull();
    expect(reviewReason({ ...game, startsAt: 1 })).toBe("Game moved");
    expect(reviewReason({ ...game, status: "cancelled" })).toBe(
      "Game cancelled",
    );
    expect(
      reviewReason({ ...game, status: "postponed", kind: "practice" }),
    ).toBe("Practice postponed");
  });
  it("does not borrow a game, answer or team from a queued event with the same name", () => {
    const foreign = { ...event, teamId: "b", place: "Another place" };
    const rows = withQueued(
      [event, foreign],
      [
        op({ ...edit, gameId: "other" }),
        op({ ...edit, team: "b", gameId: "another" }),
        op({ ...edit, expectedVersion: 1, gameId: null }),
      ],
      zone,
      "a",
    );
    expect(rows).toEqual([
      { pending: true, event: { ...event, gameId: "other", game: null } },
    ]);
    expect(
      withQueued([event], [op({ ...edit, gameId: null })], zone, "a"),
    ).toEqual([
      { pending: true, event: { ...event, gameId: null, game: null } },
    ]);
    const add = op({
      ...fields,
      action: "event-add",
      team: "a",
      gameId: "new-game",
    });
    const added = withQueued([], [add], zone, "a");
    expect(added).toMatchObject([
      {
        pending: true,
        event: { id: "q", gameId: "new-game", startsAt, endsAt: end },
      },
    ]);
    expect(added[0]?.event.counts).toBeUndefined();
    const saved = { ...event, id: "q" };
    expect(withQueued([saved], [add], zone, "a")).toEqual([
      { pending: false, event: saved },
    ]);
  });
});
