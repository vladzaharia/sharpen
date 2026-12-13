import type { PlayerTeam, TeamEvent } from "../player/views";
import { gameAnnouncements } from "./announcements";
import { eventAnswerCounts, eventAnswerOf } from "./event-answers";
import {
  type TeamEvent as EventRecord,
  gameEvents,
  teamEvents,
} from "./events";
import type { Rank } from "./ranks";

type Sql = Pick<SqlStorage, "exec">;

type Viewer = {
  personId: string | undefined;
  now: number;
  zone?: string;
};

/** Project only the viewer's own answer, plus totals for the current roster. */
function playerEvent(
  sql: Sql,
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
    gameId: event.gameId,
    game: event.game,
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
  sql: Sql,
  teams: readonly PlayerTeam[],
  from: number,
  to: number,
  viewer: Viewer,
): TeamEvent[] {
  const names = new Map(teams.map(({ id, name }) => [id, name]));
  return teamEvents(sql, [...names.keys()], from, to, true).map((event) =>
    playerEvent(sql, event, names.get(event.teamId) ?? "", viewer),
  );
}

/** For private player reads. A game invitation by itself grants no team information. */
export function playerGameExtras(
  sql: Sql,
  viewer: Viewer & { rank: (teamId: string) => Rank | null },
  gameId: string,
) {
  if (!viewer.personId) return null;
  const team = sql
    .exec<{ id: string; name: string }>(
      `SELECT t.id, t.name FROM teams t JOIN games g ON g.team_id = t.id
     WHERE g.id = ? AND t.archived_at IS NULL AND g.archived_at IS NULL`,
      gameId,
    )
    .toArray()[0];
  if (!team || !viewer.rank(team.id)) return null;
  return {
    announcements: gameAnnouncements(sql, team.id, gameId),
    events: gameEvents(sql, team.id, gameId).map((event) =>
      playerEvent(sql, event, team.name, viewer),
    ),
  };
}
