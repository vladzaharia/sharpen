import { Plus } from "lucide-react";
import type { ReactNode } from "react";
import { Group, RowList } from "../../../packages/ui/src";
import { EVENT_ADD } from "../../../src/copy";
import { Button } from "../../ui";
import { HoneFooter, useCurrentFilmAccess } from "../hone/entry";
import { EventNotes } from "./day/event-row";
import { useTeamEvents } from "./events";
import { GameFilm } from "./film";
import type { ScreenProps } from "./frame";
import { RallyAnnouncements, RallyNotice } from "./game-announcements";
import { type Game, gameTeam } from "./ops";
import { useRallyQueues } from "./queues";
import { TeamEventLink, TeamEventRow } from "./team-event-row";

function GameEvents({ game }: { game: Game }) {
  const events = useTeamEvents({
    guild: game.guildId,
    team: game.teamId,
    game,
    timeZone: game.timeZone,
    serverClock: game.serverClock,
  });
  return (
    <Group
      name="Team events"
      action={
        <Button
          variant="quiet"
          aria-label={EVENT_ADD}
          aria-haspopup="dialog"
          onClick={events.add}
          disabled={events.denied}
        >
          <Plus size={16} aria-hidden /> Add
        </Button>
      }
    >
      {events.rows.length > 0 && (
        <RowList
          label="Team events"
          cells={{ lead: true, fact: true, badge: true }}
        >
          {events.rows.map((row) => (
            <TeamEventRow
              key={row.event.id}
              row={row}
              zone={game.timeZone}
              open={<TeamEventLink guild={game.guildId} event={row.event} />}
            />
          ))}
        </RowList>
      )}
      {!events.rows.length && !events.denied && !events.failure && (
        <p>No team events</p>
      )}
      <EventNotes events={events} />
    </Group>
  );
}

function CurrentGameFilm({ props }: { props: ScreenProps }) {
  const { game, time } = props;
  const authorized = useCurrentFilmAccess(
    game.teamId,
    true,
    time.nowMs >= game.endsAt * 1000 ? game.id : undefined,
  );
  return authorized && game.film ? (
    <GameFilm props={props} film={game.film} hone={authorized} />
  ) : null;
}

/** The game, the team and the reader on the page are the ones the private parts were loaded for. */
function useMayRead({ game, guild }: ScreenProps) {
  const { team, viewer, privateUnavailable } = useRallyQueues();
  return (
    !privateUnavailable &&
    game.guildId === guild &&
    game.teamId === team &&
    game.team?.id === team &&
    game.viewer.discordId === viewer.discordId &&
    game.viewer.personId === viewer.personId
  );
}

export function GameNoticeFor({ props }: { props: ScreenProps }) {
  return useMayRead(props) ? (
    <RallyNotice
      game={props.game}
      now={props.time.nowMs / 1000}
      home={props.home}
    />
  ) : null;
}

/** The film and Hone parts of a game, and `said` between them for whoever may read this game. */
export function GameExtras({
  props,
  said,
}: {
  props: ScreenProps;
  said?: ReactNode;
}) {
  const { game, time } = props;
  const { team } = useRallyQueues();
  if (!useMayRead(props)) return null;
  const now = time.nowMs / 1000;
  const filmAccess =
    game.status !== "cancelled" &&
    game.status !== "postponed" &&
    gameTeam(game)?.hone === "plus";
  return (
    <div className="gd-game-extras" key={game.id}>
      {filmAccess && (
        <HoneFooter
          team={team}
          game={game.id}
          staff
          ended={now >= game.endsAt}
        />
      )}
      {said ?? (
        <>
          <RallyAnnouncements game={game} now={now} />
          <GameEvents game={game} />
        </>
      )}
      {game.film && filmAccess && <CurrentGameFilm props={props} />}
    </div>
  );
}
