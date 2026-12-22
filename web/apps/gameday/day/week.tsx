import { Link, useSearch } from "@tanstack/react-router";
import { Bell, CalendarDays, MapPin, Rows3, UserRoundX } from "lucide-react";
import {
  Actions,
  Button,
  Facts,
  Foot,
  Poster,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
import { Touches } from "../../../shell/side";
import { PlaceSign } from "../../../shell/sign";
import { scopedSearch } from "../../../workspace";
import { HoneFooter } from "../../hone/entry";
import { lineupWords } from "../game-facts";
import { rallyPlaceLink } from "../game-links";
import { useNudge } from "./chase";
import { type Day, type JobOf, type Look, useDay } from "./context";
import { GamesPane } from "./games";
import {
  ACTION,
  Face,
  gameLine,
  inAction,
  LaterAction,
  TabAction,
  TheirCrest,
  useGameLink,
} from "./parts";
import { against, dayWord, isPractice, teamPaint } from "./words";

type Week = JobOf<"week">;
export const weekLook = ({ game }: Week, { home, now }: Day): Look => {
  const day = dayWord(game.startsAt, now, home.timeZone);
  return {
    paint: isPractice(game) ? "steel" : teamPaint(game.opponentColor),
    shut: {
      sign: <TheirCrest game={game} />,
      name: isPractice(game) ? "Practice" : against(game),
      fact: day,
    },
    opened: gameLine(game, home, {
      fact: <Face at={game.startsAt} zone={home.timeZone} word={day} />,
    }),
  };
};

export function CalendarAction() {
  const { guild, home } = useDay();
  const search = useSearch({ strict: false });
  return (
    <Link
      className={ACTION}
      to="/apps/gameday/team/$view"
      params={{ view: "calendar" }}
      search={scopedSearch(search, guild, { team: home.team.id })}
    >
      {inAction(<CalendarDays aria-hidden />, "Calendar")}
    </Link>
  );
}

/** The next game: how many are in, and a word to those who have not said. */
export function WeekBody({ job, turn }: { job: Week; turn: Turn }) {
  const { home, guild, online, plus } = useDay();
  const { game } = job;
  const { standing } = game;
  const { nudge, busy } = useNudge(game.id);
  const open = useGameLink(game);
  const silent = standing.nudge.count;
  const place =
    rallyPlaceLink(guild, home.team.id, game, "hero", game.rink) ?? game.rink;
  return (
    <>
      <div className="rally-next__first">
        <Poster
          lede="Players in"
          lines={[
            home.players >= standing.in && home.players
              ? `${standing.in} of ${home.players}`
              : String(standing.in),
          ]}
        />
      </div>
      <Facts
        items={[
          ...(standing.hasGoalie || isPractice(game)
            ? []
            : [
                {
                  sign: <PlaceSign sign="glyph:goalie-mask" name="" />,
                  text: "No goalie",
                },
              ]),
          ...(standing.noReply
            ? [
                {
                  icon: UserRoundX,
                  text: (
                    <span data-tour="gd-reply-counts">
                      {standing.noReply} no reply
                    </span>
                  ),
                },
              ]
            : []),
          ...(standing.lineupEnabled === false
            ? []
            : [{ icon: Rows3, text: lineupWords(standing.lineup) }]),
          ...(place
            ? [
                {
                  icon: MapPin,
                  text: <span className="rally-next__place">{place}</span>,
                },
              ]
            : []),
        ]}
      />
      <Foot className="rally-next__foot">
        {silent ? (
          <Button
            data-tour="gd-no-reply"
            variant="primary"
            size="big"
            wide
            disabled={!online || busy}
            onClick={() => void nudge()}
          >
            <Bell aria-hidden />
            Nudge {silent}
          </Button>
        ) : (
          <Link
            className={buttonClass({
              variant: "primary",
              size: "big",
              wide: true,
            })}
            {...open("lineup")}
          >
            <Rows3 aria-hidden />
            {standing.lineupEnabled === false ? "Open replies" : "Open lineup"}
          </Link>
        )}
        <Actions>
          {silent > 0 && (
            <TabAction
              game={{ id: game.id, lineupEnabled: standing.lineupEnabled }}
              tab="lineup"
            />
          )}
          <CalendarAction />
          <LaterAction {...turn} />
          <DetailsPlace />
        </Actions>
      </Foot>
      <Touches of={job.id} title="Games" paint="steel">
        {plus && <HoneFooter staff team={home.team.id} game={game.id} />}
        <GamesPane />
      </Touches>
    </>
  );
}
