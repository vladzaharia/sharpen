import { Temporal } from "@js-temporal/polyfill";
import {
  EVENT_BAD_DATE,
  EVENT_DATE_MISSING,
  EVENT_END_AFTER,
  EVENT_TIME_MISSING,
  EVENT_TITLE_MISSING,
  eventTimeFold,
  eventTimeGap,
} from "../../../src/copy";
import { gameDateTime } from "../../../src/core/game-clock";
import type { EventGame, TeamEvent } from "../../../src/team/events";
import { comingDay } from "../../team/format";
import type { Op } from "../queue-store";
import { startOf } from "./entry-model";

export type Fields = {
  title: string;
  place: string;
  date: string;
  start: string;
  endDate?: string;
  end: string;
  gameId?: string | null;
  confirmGameStartsAt?: number;
};

type Existing = { team: string; eventId: string; expectedVersion: number };
export type Link = { gameId: string | null; confirmGameStartsAt?: number };
export type EventPayload =
  | ({ action: "event-add"; team: string } & Fields)
  | ({ action: "event-edit" } & Existing & (Fields | Link))
  | ({ action: "event-cancel" } & Existing);
export type Saved =
  | { kind: "saved" | "queued"; id?: string }
  | { kind: "refused"; message: string; field?: string; error?: Error }
  | { kind: "conflict"; current: TeamEvent; by: string | null };
export type EventReply = {
  personId: string;
  numeral: string | null;
  name: string;
  answer: "in" | "maybe" | "out";
};
export type ListedEvent = TeamEvent & { answers?: EventReply[] };
export type EventRow = { event: TeamEvent; pending: boolean };

const localFields = (startsAt: number, endsAt: number, zone: string) => {
  const from = gameDateTime(startsAt, zone);
  const until = gameDateTime(endsAt, zone);
  return {
    date: from.toPlainDate().toString(),
    start: from.toPlainTime().toString({ smallestUnit: "minute" }),
    endDate: until.toPlainDate().toString(),
    end: until.toPlainTime().toString({ smallestUnit: "minute" }),
  };
};

export const fieldsOf = (event: TeamEvent, zone: string): Fields => ({
  title: event.title,
  place: event.place,
  ...localFields(event.startsAt, event.endsAt, zone),
});

/** Leave time to change after the scheduled end. Each date is in the club zone. */
export function afterGame(endsAt: number, zone: string): Fields {
  const start = endsAt + 15 * 60;
  return { title: "", place: "", ...localFields(start, start + 3600, zone) };
}

/** A new event stands on the coming Saturday evening until someone moves it. */
export function comingEvening(
  today: string,
  day?: string,
  now?: Temporal.ZonedDateTime,
): Fields {
  const picked = day ?? comingDay(today);
  // A day whose evening has begun would be refused: it starts tomorrow.
  const passed =
    !!now && (picked < today || (picked === today && now.hour >= 18));
  const date = passed
    ? Temporal.PlainDate.from(today).add({ days: 1 }).toString()
    : picked;
  return {
    title: "",
    place: "",
    date,
    start: "18:00",
    endDate: date,
    end: "20:00",
  };
}

/** Who is on the team and has not answered. */
export const noReply = <P extends { personId: string }>(
  players: P[],
  answers: { personId: string }[],
) => {
  const said = new Set(answers.map(({ personId }) => personId));
  return players.filter(({ personId }) => !said.has(personId));
};

export type Fault = { message: string; field?: string };

type Times =
  | { ok: true; startsAt: number; endsAt: number }
  | { ok: false; field: "date" | "endDate" | "start" | "end"; message: string };

/** One local clock time on a date, in the team's zone; a time that does not exist or happens twice is refused. */
function instantOf(
  date: string,
  time: string,
  zone: string,
  today: string,
  field: "start" | "end",
): { ok: true; at: number } | Extract<Times, { ok: false }> {
  const start = startOf(date, time, zone, today);
  if (start.kind === "at") return { ok: true, at: start.at };
  if (start.kind === "bad-date")
    return {
      ok: false,
      field: field === "start" ? "date" : "endDate",
      message: EVENT_BAD_DATE,
    };
  return {
    ok: false,
    field,
    message:
      start.kind === "gap" ? eventTimeGap(start.day) : eventTimeFold(start.day),
  };
}

/** The start and end of an event across one or more civil dates, in epoch seconds. */
export function eventTimes(
  fields: Pick<Fields, "date" | "start" | "endDate" | "end">,
  zone: string,
  today: string,
): Times {
  const start = instantOf(fields.date, fields.start, zone, today, "start");
  if (!start.ok) return start;
  const end = instantOf(
    fields.endDate ?? fields.date,
    fields.end,
    zone,
    today,
    "end",
  );
  if (!end.ok) return end;
  if (end.at <= start.at)
    return { ok: false, field: "end", message: EVENT_END_AFTER };
  return {
    ok: true,
    startsAt: start.at,
    endsAt: end.at,
  };
}

/** Everything a person has to put right before the event can be saved. */
export function eventFaults(
  fields: Fields,
  zone: string,
  today: string,
): Fault[] {
  const faults: Fault[] = [];
  const need = (value: string | undefined, field: string, message: string) => {
    if (!value?.trim()) faults.push({ field, message });
  };
  need(fields.title, "title", EVENT_TITLE_MISSING);
  const titled = faults.length;
  need(fields.date, "date", EVENT_DATE_MISSING);
  need(fields.start, "start", EVENT_TIME_MISSING);
  need(fields.endDate ?? fields.date, "endDate", EVENT_DATE_MISSING);
  need(fields.end, "end", EVENT_TIME_MISSING);
  if (faults.length > titled) return faults;
  const times = eventTimes(fields, zone, today);
  return times.ok ? faults : [...faults, times];
}

/** A link-only change must keep the exact times, details and answers on the
 * original event. Omit an unchanged link so another editor's link survives. */
export function eventChanges(fields: Fields): Fields;
export function eventChanges(fields: Fields, original: Fields): Fields | Link;
export function eventChanges(fields: Fields, original?: Fields): Fields | Link {
  const { endDate, gameId, confirmGameStartsAt, ...rest } = fields;
  const changedLink =
    gameId !== undefined &&
    (gameId !== original?.gameId || confirmGameStartsAt !== undefined);
  const link = changedLink
    ? {
        gameId,
        ...(confirmGameStartsAt !== undefined && { confirmGameStartsAt }),
      }
    : {};
  if (
    changedLink &&
    original &&
    original.title === fields.title &&
    original.place === fields.place &&
    original.date === fields.date &&
    original.start === fields.start &&
    original.endDate === fields.endDate &&
    original.end === fields.end
  )
    return { ...link, gameId };
  return {
    ...rest,
    ...(endDate && endDate !== fields.date && { endDate }),
    ...link,
  };
}

export function reviewReason(game?: EventGame | null) {
  if (!game) return null;
  const kind = game.kind === "practice" ? "Practice" : "Game";
  if (game.status === "cancelled") return `${kind} cancelled`;
  if (game.status === "postponed") return `${kind} postponed`;
  return game.startsAt !== game.linkedStartsAt ? `${kind} moved` : null;
}

/** Overlay only changes that still name this team and event version. A queued
 * association is never inferred from a title, occurrence date or opponent. */
export function withQueued(
  events: TeamEvent[],
  ops: Op[],
  zone: string,
  team: string,
): EventRow[] {
  const rows = new Map<string, EventRow>(
    events
      .filter((event) => event.teamId === team)
      .map((event) => [event.id, { event, pending: false }]),
  );
  for (const op of ops) {
    const payload = op.payload as EventPayload;
    if (payload.team !== team) continue;
    const id = payload.action === "event-add" ? op.opId : payload.eventId;
    const before = rows.get(id)?.event;
    if (
      payload.action === "event-add"
        ? before
        : !before || before.version !== payload.expectedVersion
    )
      continue;
    if (payload.action === "event-cancel") {
      if (before)
        rows.set(id, { pending: true, event: { ...before, cancelled: true } });
      continue;
    }
    const gameId =
      payload.gameId === undefined ? before?.gameId : payload.gameId;
    const link = {
      gameId,
      game: before?.game?.id === gameId ? before?.game : null,
    };
    if (!("date" in payload)) {
      if (before)
        rows.set(id, { pending: true, event: { ...before, ...link } });
      continue;
    }
    // Only the instants are read here, so the day of today changes nothing.
    const times = eventTimes(payload, zone, payload.date);
    if (!times.ok) continue;
    rows.set(id, {
      pending: true,
      event: {
        id,
        teamId: team,
        version: 0,
        cancelled: false,
        note: "",
        ...before,
        ...link,
        title: payload.title.trim(),
        place: payload.place.trim(),
        startsAt: times.startsAt,
        endsAt: times.endsAt,
      },
    });
  }
  return [...rows.values()].sort((a, b) => a.event.startsAt - b.event.startsAt);
}
