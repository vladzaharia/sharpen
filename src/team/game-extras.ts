import type { PlayerTeam, TeamEvent } from "../player/views";
import { eventAnswerCounts, eventAnswerOf } from "./event-answers";
import { type TeamEvent as EventRecord, teamEvents } from "./events";

type Viewer = {
  personId: string | undefined;
  now: number;
  zone?: string;
};

/** Project only the viewer's own answer, plus totals for the current roster. */
function playerEvent(
  sql: SqlStorage,
  event: EventRecord,
  teamName: string,
  viewer: Viewer,
): TeamEvent {
  const mine = viewer.personId
    ? eventAnswerOf(sql, event.id, viewer.personId)
    : null;
  return {
    id: event.id,
    teamId: event.teamId,
    teamName,
    timeZone: viewer.zone,
    title: event.title,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    place: event.place,
    note: event.note,
    cancelled: event.cancelled,
    myAnswer: mine?.status ?? null,
    myAnswerVersion: mine?.version ?? null,
    canAnswer:
      !!viewer.personId && !event.cancelled && viewer.now < event.endsAt,
    counts: eventAnswerCounts(sql, event.id),
  };
}

/** Home and Calendar supply only the active teams of this player. */
export function eventsFor(
  sql: SqlStorage,
  teams: readonly PlayerTeam[],
  from: number,
  to: number,
  viewer: Viewer,
): TeamEvent[] {
  const names = new Map(teams.map(({ id, name }) => [id, name]));
  return teamEvents(sql, [...names.keys()], from, to).map((event) =>
    playerEvent(sql, event, names.get(event.teamId) ?? "", viewer),
  );
}
