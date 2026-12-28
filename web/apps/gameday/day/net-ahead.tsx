import { Link } from "@tanstack/react-router";
import { Bell, RefreshCw, Rows3, Users } from "lucide-react";
import {
  Action,
  Actions,
  Facts,
  Foot,
  Net,
  Poster,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { findWho, NO_GOALIE } from "../../../../src/copy";
import { noReplyCount } from "../../../../src/core/answers";
import { SideLink } from "../../../shell/area";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
import { PlaceSign } from "../../../shell/sign";
import { lineupWords } from "../game-facts";
import type { Upcoming } from "../jobs";
import { findSubSide } from "../side-paths";
import { askingNow, askWindow } from "../sub-parts";
import { useSubsRead } from "../sub-queue";
import { useNudge } from "./chase";
import { type Day, type Look, useDay } from "./context";
import {
  CalendarAction,
  gameLine,
  IceWords,
  LaterAction,
  TabAction,
  useGameLink,
  useReplyTour,
} from "./parts";
import { firstName, isPractice, leftWords } from "./words";

const MASK = <PlaceSign sign="glyph:goalie-mask" name={NO_GOALIE} />;

/** A game of another day that nobody stands in goal for yet. */
export const netAhead = (game: Upcoming) =>
  !isPractice(game) && !game.standing.hasGoalie;

/** The time left to ask, in days and then in hours: the minutes count on the day itself. */
const left = (game: Upcoming, { now, zone }: Day) => {
  const { stops, closed } = askWindow(game.startsAt, now, zone);
  if (closed) return null;
  const hours = Math.floor((stops - now) / 3600);
  return hours >= 10 && hours < 48
    ? `${hours} h`
    : leftWords(stops - now, now, zone);
};

export function netAheadLook(game: Upcoming, day: Day): Look {
  const time = left(game, day);
  return {
    paint: "trouble",
    shut: {
      sign: MASK,
      name: NO_GOALIE,
      fact: time ? `${time} to ask` : undefined,
    },
    opened: gameLine(game, day.home),
  };
}

/** What Find goalie has read of this game since the page is open. Next itself asks for nothing. */
function useKnownAsk(game: Upcoming) {
  const { guild, home, now, zone } = useDay();
  const { data } = useSubsRead(guild, home.team.id, game.id, false);
  const asks = data?.asks.filter(({ kind }) => kind === "goalie");
  const live = asks?.find(({ state }) => state === "asking");
  const { stops } = askWindow(game.startsAt, now, zone);
  return {
    asking: live && askingNow(live, stops, zone, now),
    said: live
      ? undefined
      : asks?.findLast(({ state }) => state === "filled")?.acceptedBy?.name,
  };
}

/** The empty net, days ahead: the time left to ask, who is in, and the one press that finds a goalie. */
export function NetAheadBody({ game, turn }: { game: Upcoming; turn: Turn }) {
  const day = useDay();
  const { online, now } = day;
  const { standing } = game;
  const { nudge, busy } = useNudge(game.id);
  const open = useGameLink(game);
  const { asking, said } = useKnownAsk(game);
  useReplyTour(game, online, now);
  const time = left(game, day);
  const silent = standing.nudge.count;
  const main = buttonClass({ variant: "primary", size: "big", wide: true });
  const lineup = { id: game.id, lineupEnabled: standing.lineupEnabled };
  /** The main button leads there, so no small one does. */
  const review = !!said || !time;
  return (
    <>
      <div className="rally-day__first rally-day__first--net">
        <Poster cap={0.112} lines={[NO_GOALIE]} />
      </div>
      <Net ice={<IceWords game={game} />}>
        <p>
          <b>{time ?? leftWords(game.startsAt - now, now, day.zone)}</b>
          {time ? "left to ask" : "to puck drop"}
        </p>
      </Net>
      <Facts
        items={[
          {
            icon: Users,
            text: (
              <span data-tour="gd-reply-counts">
                {standing.skatersOf
                  ? `${standing.skaters} of ${standing.skatersOf} skaters in`
                  : `${standing.skaters} ${standing.skaters === 1 ? "skater" : "skaters"} in`}
              </span>
            ),
          },
          said
            ? { sign: MASK, text: `${firstName(said)} said yes` }
            : asking
              ? { icon: RefreshCw, text: asking }
              : standing.noReply
                ? { icon: Bell, text: noReplyCount(standing.noReply) }
                : { icon: Rows3, text: lineupWords(standing.lineup) },
        ]}
      />
      <Foot className="rally-day__foot">
        {review ? (
          <Link className={main} {...open("lineup")}>
            {standing.lineupEnabled === false ? "Replies" : "Review lineup"}
          </Link>
        ) : (
          <SideLink
            className={main}
            side={findSubSide(game.id, "goalie")}
            aria-haspopup="dialog"
            aria-disabled={!online || undefined}
            onClick={(event) => {
              if (!online) event.preventDefault();
            }}
          >
            {asking ? "View ask" : findWho("goalie", null)}
          </SideLink>
        )}
        <Actions>
          {silent > 0 && (
            <Action
              data-tour="gd-no-reply"
              sign={<Bell aria-hidden />}
              disabled={!online || busy}
              onClick={() => void nudge()}
            >
              Nudge {silent}
            </Action>
          )}
          {!review && <TabAction game={lineup} tab="lineup" />}
          {silent === 0 && <CalendarAction />}
          <LaterAction {...turn} />
          <DetailsPlace />
        </Actions>
      </Foot>
    </>
  );
}
