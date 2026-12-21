import { Link, useSearch } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { GuideLabel } from "../../rinks/report";
import { calendarRoom } from "../../rinks/room";
import { Button } from "../../ui";
import { usePageDetail } from "../../use-page-search";
import { GameOverview } from "../calendar/game-overview";
import { TrainingLink } from "../calendar/training";
import { HoneFooter } from "../hone/entry";
import { type CalendarRead, gameKey, todayKey } from "./data";
import { gameLink } from "./game-links";
import { heroMatchup } from "./hero";

/** Keep the direct game, edit and nudge shortcuts in the calendar. The
 * standing or result opens this game's own overview without leaving it. */
export function CalendarGameSummary({
  game,
  data,
  now,
  online,
  edit,
  label,
}: {
  game: CalendarRead["games"][number];
  data: CalendarRead;
  now: number;
  online: boolean;
  edit: () => void;
  label: string;
}) {
  const search = useSearch({ strict: false });
  const details = usePageDetail("replyGame");
  const { team, guildId: guild, csrf } = data;
  const { id, kind, startsAt, endsAt, standing } = game;
  const target = { id, teamId: team.id };
  const link = (tab: "game" | "lineup" | "rink" | "after" | "roll") =>
    gameLink(search, guild, target, tab, true);
  const guide = link("rink");
  const practice = kind === "practice";
  const zone = game.timeZone || data.timeZone;
  const active = !!standing && now < endsAt;
  return (
    <>
      <button
        type="button"
        className="calendar-overview"
        aria-haspopup="dialog"
        onClick={() => details.open(id)}
      >
        <span>{label}</span>
        <ChevronRight size={16} aria-hidden />
      </button>
      {details.value === id && (
        <GameOverview
          kind={kind}
          matchup={heroMatchup({ ...game, team, timeZone: zone })}
          clock={{ startsAt, endsAt, timeZone: zone }}
          jersey={game.jersey}
          rink={game.rink}
          now={now}
          close={details.close}
          context={{
            guild,
            gameId: id,
            team: team.name,
            csrf,
            room: calendarRoom(game.room, online && now < endsAt),
            scheduleRoom: game.room
              ? undefined
              : game.lockerRoom || (active ? null : undefined),
            refresh: [gameKey(guild, id), todayKey(guild)],
          }}
          guide={
            <Link
              {...guide}
              className="button button--secondary"
              search={{ ...guide.search, entry: "venue", replyGame: id }}
            >
              <GuideLabel />
            </Link>
          }
          footer={
            active && (
              <div className="calendar-manage">
                <Button onClick={edit} disabled={!online}>
                  Edit
                </Button>
                <Link className="button button--secondary" {...link("roll")}>
                  Roll call
                </Link>
                <Link className="button button--primary" {...link("lineup")}>
                  {standing.lineupEnabled === false ? "Replies" : "Lineup"}
                </Link>
              </div>
            )
          }
        >
          <div className="calendar-options">
            <Link className="calendar-next" {...link("game")}>
              <span>
                {practice ? "Practice details" : "Game details"}
                {active && <small>{label}</small>}
              </span>
              <ChevronRight size={17} aria-hidden />
            </Link>
            {game.wrapUp && !active && (
              <Link className="calendar-next" {...link("after")}>
                <span>Wrap-up</span>
                <ChevronRight size={17} aria-hidden />
              </Link>
            )}
            {team.coaching !== false && team.hone === "plus" && online && (
              <HoneFooter
                staff
                team={team.id}
                game={id}
                ended={now >= endsAt}
              />
            )}
            {practice && online && team.coaching !== false && (
              <TrainingLink teamId={team.id} />
            )}
          </div>
        </GameOverview>
      )}
    </>
  );
}
