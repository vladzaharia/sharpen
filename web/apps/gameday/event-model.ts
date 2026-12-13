import { Temporal } from "@js-temporal/polyfill";
import {
  EVENT_BAD_DATE,
  EVENT_END_AFTER,
  eventTimeFold,
  eventTimeGap,
} from "../../../src/copy";
import { gameDateTime } from "../../../src/core/game-clock";
import type { EventGame, TeamEvent } from "../../../src/team/events";
import type { Op } from "../queue-store";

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
  | { kind: "saved" | "queued" }
  | { kind: "refused"; message: string; field?: string }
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

type Times =
  | { ok: true; startsAt: number; endsAt: number }
  | { ok: false; field: "date" | "endDate" | "start" | "end"; message: string };

/** One local clock time on a date, in the team's zone; a time that does not exist or happens twice is refused. */
function instantOf(
  date: string,
  time: string,
  zone: string,
  field: "start" | "end",
): { ok: true; at: number } | Extract<Times, { ok: false }> {
  let local: Temporal.PlainDateTime;
  try {
    local = Temporal.PlainDateTime.from(`${date}T${time}`, {
      overflow: "reject",
    });
  } catch {
    return {
      ok: false,
      field: field === "start" ? "date" : "endDate",
      message: EVENT_BAD_DATE,
    };
  }
  try {
    return {
      ok: true,
      at: local.toZonedDateTime(zone, { disambiguation: "reject" })
        .epochMilliseconds,
    };
  } catch {
    const day = local.toPlainDate().toLocaleString("en-US", {
      month: "short",
      day: "numeric",
    });
    const first = local.toZonedDateTime(zone, { disambiguation: "earlier" });
    const gap = Temporal.PlainDateTime.compare(first.toPlainDateTime(), local);
    return {
      ok: false,
      field,
      message: gap !== 0 ? eventTimeGap(day) : eventTimeFold(day),
    };
  }
}

/** The start and end of an event across one or more civil dates, in epoch seconds. */
export function eventTimes(
  fields: Pick<Fields, "date" | "start" | "endDate" | "end">,
  zone: string,
): Times {
  const start = instantOf(fields.date, fields.start, zone, "start");
  if (!start.ok) return start;
  const end = instantOf(fields.endDate ?? fields.date, fields.end, zone, "end");
  if (!end.ok) return end;
  if (end.at <= start.at)
    return { ok: false, field: "end", message: EVENT_END_AFTER };
  return {
    ok: true,
    startsAt: start.at / 1000,
    endsAt: end.at / 1000,
  };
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
    const times = eventTimes(payload, zone);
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
