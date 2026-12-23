import { Plus } from "lucide-react";
import type { ReactNode } from "react";
import { EVENT_ADD, EVENT_TO_SEND } from "../../../src/copy";
import { Button, Notice } from "../../ui";
import { HoneFooter, useCurrentFilmAccess } from "../hone/entry";
import { RallyEventRow } from "./calendar-event";
import { reviewReason } from "./event-model";
import { useTeamEvents } from "./events";
import { GameFilm } from "./film";
import type { ScreenProps } from "./frame";
import { RallyAnnouncements, RallyNotice } from "./game-announcements";
import { type Game, gameTeam } from "./ops";
import { useRallyQueues } from "./queues";

function GameEvents({ game, now }: { game: Game; now: number }) {
  const events = useTeamEvents({
    guild: game.guildId,
    team: game.teamId,
    game,
    timeZone: game.timeZone,
    serverClock: game.serverClock,
  });
  const check = events.rows.find(
    ({ event, pending }) =>
      !pending && !event.cancelled && reviewReason(event.game),
  );
  return (
    <section className="gd-linked-events">
      <header>
        <h2>Team events</h2>
        <Button
          variant="quiet"
          aria-label={EVENT_ADD}
          aria-haspopup="dialog"
          onClick={events.add}
          disabled={events.denied}
        >
          <Plus size={16} aria-hidden /> Add
        </Button>
      </header>
      {check && (
        <Notice tone="warning">
          {reviewReason(check.event.game)} · Check the event time
        </Notice>
      )}
      {events.pendingLink && <Notice>Event link · {EVENT_TO_SEND}</Notice>}
      {events.rows.length > 0 && (
        <ul className="calendar-list">
          {events.rows.map((row) => (
            <RallyEventRow
              key={row.event.id}
              row={row}
              now={now}
              zone={game.timeZone}
              teamName={game.team?.name}
              onEdit={() => events.edit(row.event.id)}
              onReplies={() => events.replies(row.event.id)}
            />
          ))}
        </ul>
      )}
      {events.denied && events.failure}
      {events.layers}
    </section>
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
    <GameFilm props={props} film={game.film} />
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
    <RallyNotice game={props.game} now={props.time.nowMs / 1000} />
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
  const { game, home, time } = props;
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
          <RallyAnnouncements game={game} now={now} home={home} />
          <GameEvents game={game} now={now} />
        </>
      )}
      {game.film && filmAccess && <CurrentGameFilm props={props} />}
    </div>
  );
}
