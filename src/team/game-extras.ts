import type { PlayerTeam, TeamEvent } from "../player/views";
import { gameAnnouncements } from "./announcements";
import { eventsWithAnswers } from "./event-answers";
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

/** Project the viewer's own answer, totals for the current roster and the numbers in. */
function playerEvents(
  sql: Sql,
  events: EventRecord[],
  teams: Map<string, string>,
  viewer: Viewer,
): TeamEvent[] {
  return eventsWithAnswers(sql, events, viewer.personId).map(
    ({ event, counts, answers }) => {
      const mine = answers.find((a) => a.personId === viewer.personId);
      return {
        id: event.id,
        teamId: event.teamId,
        teamName: teams.get(event.teamId),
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
        counts,
        inNumbers: answers.flatMap((a) =>
          a.status === "in" && a.numeral ? [a.numeral] : [],
        ),
      };
    },
  );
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
  return playerEvents(
    sql,
    teamEvents(sql, [...names.keys()], from, to, true),
    names,
    viewer,
  );
}

/** Whether a game has something written or planned for its team. For private pages of its own members only. */
export const hasNews = (
  sql: Sql,
  teamId: string,
  gameId: string,
  actorId: string,
) =>
  gameAnnouncements(sql, teamId, gameId, { actorId }).length > 0 ||
  gameEvents(sql, teamId, gameId).length > 0;

/** For private player reads. A game invitation by itself grants no team information. */
export function playerGameExtras(
  sql: Sql,
  viewer: Viewer & { actorId?: string; rank: (teamId: string) => Rank | null },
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
    announcements: gameAnnouncements(sql, team.id, gameId, {
      actorId: viewer.actorId,
    }),
    events: playerEvents(
      sql,
      gameEvents(sql, team.id, gameId),
      new Map([[team.id, team.name]]),
      viewer,
    ),
  };
}
