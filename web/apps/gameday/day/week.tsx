import { Link, useLinkProps } from "@tanstack/react-router";
import { Bell, CalendarX, MapPin, Rows3 } from "lucide-react";
import {
  Actions,
  Button,
  Facts,
  Foot,
  Poster,
  Strip,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { noReplyCount } from "../../../../src/core/answers";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
import { Touches } from "../../../shell/side";
import { PlaceSign } from "../../../shell/sign";
import { HoneFooter } from "../../hone/entry";
import { gameOutcome, lineupWords } from "../game-facts";
import { rallyPlaceLink } from "../game-links";
import { useNudge } from "./chase";
import { type Day, type JobOf, type Look, useDay } from "./context";
import { GamesPane } from "./games";
import { NetAheadBody, netAhead, netAheadLook } from "./net-ahead";
import {
  CalendarAction,
  Face,
  gameLine,
  gameTime,
  LaterAction,
  ourPaint,
  TabAction,
  TheirCrest,
  useGameLink,
  useReplyTour,
} from "./parts";
import { against, dayWord, firstName, isPractice, teamPaint } from "./words";

type Week = JobOf<"week">;
export const weekLook = ({ game }: Week, day: Day): Look => {
  if (netAhead(game)) return netAheadLook(game, day);
  const { home, now } = day;
  const word = dayWord(game.startsAt, now, home.timeZone);
  return {
    paint: isPractice(game) ? "steel" : teamPaint(game.opponentColor),
    shut: {
      sign: <TheirCrest game={game} />,
      name: isPractice(game) ? "Practice" : against(game),
      fact: word,
    },
    opened: gameLine(game, home, {
      fact: gameTime(
        <Face at={game.startsAt} zone={home.timeZone} word={word} />,
      ),
    }),
  };
};

/** The next game, whatever it needs, with the team's games beside it. */
export function WeekBody({ job, turn }: { job: Week; turn: Turn }) {
  const { home, plus } = useDay();
  const { game } = job;
  return (
    <>
      {netAhead(game) ? (
        <NetAheadBody game={game} turn={turn} />
      ) : (
        <NextGame game={game} turn={turn} />
      )}
      <Touches of={job.id} title="Games" paint="steel">
        {plus && <HoneFooter staff team={home.team.id} game={game.id} />}
        <GamesPane nudged={game.id} />
      </Touches>
    </>
  );
}

/** How many are in, and a word to those who have not said. */
function NextGame({ game, turn }: { game: Week["game"]; turn: Turn }) {
  const { online, now } = useDay();
  const { standing } = game;
  const { nudge, busy } = useNudge(game.id);
  const open = useGameLink(game);
  useReplyTour(game, online, now);
  const silent = standing.nudge.count;
  const place = rallyPlaceLink(game.rink) ?? game.rink;
  return (
    <>
      <div className="rally-day__first">
        <div data-tour="gd-reply-counts">
          <Poster
            lede="Skaters in"
            lines={[
              standing.skatersOf
                ? `${standing.skaters} of ${standing.skatersOf}`
                : String(standing.skaters),
            ]}
          />
        </div>
      </div>
      <Facts
        items={[
          ...(standing.goalie || !isPractice(game)
            ? [
                {
                  sign: <PlaceSign sign="glyph:goalie-mask" name="" />,
                  text: standing.goalie
                    ? `${firstName(standing.goalie)}${standing.goalieSilent ? ", no reply" : " is in"}`
                    : "No goalie",
                },
              ]
            : []),
          ...(standing.noReply
            ? [
                {
                  icon: Bell,
                  text: noReplyCount(standing.noReply),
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
                  text: <span className="rally-day__place">{place}</span>,
                },
              ]
            : []),
        ]}
      />
      <Foot className="rally-day__foot">
        {silent ? (
          <Button
            data-tour="gd-no-reply"
            variant="primary"
            size="big"
            wide
            disabled={!online || busy}
            onClick={() => void nudge()}
          >
            Nudge{" "}
            {silent === 1 && standing.nudge.people[0]
              ? firstName(standing.nudge.people[0].name)
              : silent}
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
    </>
  );
}

type Other = Pick<
  Day["home"]["upcoming"][number],
  "id" | "kind" | "opponent" | "opponentColor" | "opponentLogo" | "startsAt"
>;
function GameStrip({
  game,
  said,
  fact,
  off = false,
  tab = "game",
}: {
  game: Other;
  said: string;
  fact?: string;
  off?: boolean;
  tab?: "game" | "after";
}) {
  const { home, now, zone } = useDay();
  const { href, onClick } = useLinkProps(useGameLink(game)(tab));
  return (
    <Strip
      paint={
        off
          ? "steel"
          : isPractice(game)
            ? ourPaint(home)
            : teamPaint(game.opponentColor)
      }
      sign={off ? <CalendarX aria-hidden /> : <TheirCrest game={game} />}
      name={`${isPractice(game) ? "Practice" : against(game)}, ${said}`}
      fact={fact ?? dayWord(game.startsAt, now, zone)}
      href={href ?? ""}
      onPress={onClick}
    />
  );
}

/** How many of the games to come, and of the last ones, stand under the next game. */
const COMING = 5;
const LAST = 2;
export const othersOf = (home: Day["home"], of: string) => ({
  coming: [...home.upcoming, ...home.calledOff]
    .filter(({ id }) => id !== of)
    .sort((a, b) => a.startsAt - b.startsAt)
    .slice(0, COMING),
  played: home.played.slice(0, LAST),
});
/** The games around the next one, each on its line. */
export function OtherGames({ of }: { of: string }) {
  const { home, now, zone } = useDay();
  const off = new Set(home.calledOff.map(({ id }) => id));
  const { coming, played } = othersOf(home, of);
  return [
    ...coming.map((game) => (
      <GameStrip
        key={game.id}
        game={game}
        off={off.has(game.id)}
        said={
          !("standing" in game)
            ? game.status === "postponed"
              ? "postponed"
              : "cancelled"
            : game.standing.hasGoalie
              ? `${game.standing.skaters} in`
              : "no goalie"
        }
      />
    )),
    ...played.map((game) => {
      const { goalsFor, goalsAgainst } = game.result ?? {};
      return (
        <GameStrip
          key={game.id}
          game={game}
          said={
            goalsFor == null || goalsAgainst == null
              ? gameOutcome(game, home.team, now, zone).toLowerCase()
              : `${goalsFor}–${goalsAgainst}`
          }
          {...(game.wrapUp && { fact: "Wrap-up", tab: "after" as const })}
        />
      );
    }),
  ];
}
