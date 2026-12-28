import { Link } from "@tanstack/react-router";
import {
  CalendarX,
  CircleQuestionMark,
  ClipboardCheck,
  Clock3,
  Disc3,
  Ellipsis,
  Info,
  LayoutList,
  List,
  MapPin,
  Map as MapSign,
  ShieldAlert,
  SquarePen,
  Trophy,
  Users,
} from "lucide-react";
import { useContext } from "react";
import {
  Action,
  AddButton,
  Climb,
  Crest,
  Group,
  ListRow,
  Menu,
  MenuItem,
  MenuLink,
  RowList,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { EVENT_TO_SEND, OPPONENT_FALLBACK } from "../../../src/copy";
import { noReplyCount } from "../../../src/core/answers";
import { rinkGuideFor } from "../../../src/core/rink-guides";
import { findInMaps, sideOfRink } from "../../rinks/browse";
import { shortRink } from "../../rinks/short";
import type { Search } from "../../router";
import { SideLink } from "../../shell/area";
import { usePane } from "../../shell/frame";
import { useLayer } from "../../shell/layers";
import { DetailsPlace } from "../../shell/place";
import { SideInSheet, Touches } from "../../shell/side";
import { dayLabel, plural } from "../../team/format";
import { untilWords } from "../calendar/dates";
import { eventLook, eventPlace } from "../calendar/event-sheet";
import { hereFact } from "../calendar/here";
import type { CalendarItem, DayLook, DayState } from "../calendar/model";
import { Opened } from "../calendar/opened";
import { Cone } from "../calendar/signs";
import { TrainingLink } from "../calendar/training";
import { isUnderway, underway } from "../calendar/waits";
import { dayAnd, linkedGameWords } from "../calendar/words";
import { HoneFooter, useCurrentFilmAccess } from "../hone/entry";
import { ACTION, DirectionsAction, inAction } from "../player/next/parts";
import { dayWord, sameDay, teamPaint } from "../player/next/words";
import { clock } from "../player/shared";
import type { CalendarRead } from "./data";
import type { useTeamEvents } from "./events";
import { ListNudge, RestoreButton } from "./game-actions";
import { gameOutcome, lineupWords, skatersWords } from "./game-facts";
import { gameLink, rallyPlaceLink } from "./game-links";
import type { ViewProps } from "./gameday";

type Game = CalendarRead["games"][number];
type EventRow = ReturnType<typeof useTeamEvents>["rows"][number];
export type DayContext = Pick<ViewProps, "guild" | "team"> & {
  search: Search;
  zone: string;
};

/** What the sheets of the page do for the game that is open. */
type GameActions = Record<"add" | "change" | "cancel", () => void>;

const practiceOf = (game: Game) => game.kind === "practice";
const opponentOf = (game: Game) => game.opponent || OPPONENT_FALLBACK;
const offOf = ({ status }: Game) =>
  status === "cancelled"
    ? "Cancelled"
    : status === "postponed"
      ? "Postponed"
      : undefined;

function gameLook(
  game: Game,
  { team, zone }: DayContext,
  now: number,
): DayLook {
  const { standing, endsAt } = game;
  const practice = practiceOf(game);
  const off = offOf(game);
  const over = now >= endsAt;
  const crest = {
    name: opponentOf(game),
    logoUrl: game.opponentLogo,
    colour: game.opponentColor,
  };
  const on = isUnderway(game, now) && game.status !== "final";
  const states: DayState[] = off
    ? []
    : on
      ? [
          underway(),
          ...(standing
            ? [{ sign: <Users aria-hidden />, text: skatersWords(standing) }]
            : []),
        ]
      : standing
        ? [
            ...(standing.hasGoalie
              ? []
              : [{ sign: <ShieldAlert aria-hidden />, text: "No goalie" }]),
            ...(standing.noReply
              ? [
                  {
                    sign: <CircleQuestionMark aria-hidden />,
                    text: noReplyCount(standing.noReply),
                  },
                ]
              : []),
            {
              sign: <Users aria-hidden />,
              text: skatersWords(standing),
              short: `${standing.skaters} in`,
            },
          ]
        : [
            {
              sign: <Trophy aria-hidden />,
              text: gameOutcome(game, team, now, game.timeZone || zone),
            },
          ];
  return {
    name: practice ? "Practice" : opponentOf(game),
    versus: !practice,
    sign: practice ? (
      <Cone size={32} />
    ) : (
      <Crest team={crest} size={42} decorative />
    ),
    paint: over
      ? "steel"
      : sameDay(game.startsAt, now, game.timeZone || zone)
        ? "accent"
        : teamPaint(practice ? team.color : game.opponentColor),
    off,
    states,
    place: game.rink
      ? shortRink(rinkGuideFor(game.rink), game.rink)
      : undefined,
    // The time is large in the opened game, so its head carries none.
    end: "",
  };
}

/** A game or practice of the team I run, opened. */
function GameDay({
  game,
  data,
  context: { guild, team, search, zone },
  now,
  online,
  actions,
}: {
  game: Game;
  data: CalendarRead;
  context: DayContext;
  now: number;
  online: boolean;
  actions: GameActions;
}) {
  const { id, startsAt, endsAt, standing } = game;
  const timeZone = game.timeZone || zone;
  const practice = practiceOf(game);
  const off = offOf(game);
  const name = `${practice ? "practice" : `game vs ${opponentOf(game)}`} · ${dayLabel(startsAt, Date.now() / 1000, timeZone)}`;
  // Back from any of its pages opens the game again.
  const link = (tab: "game" | "lineup" | "after" | "roll") => {
    const to = gameLink(search, guild, { id, teamId: team.id }, tab, true);
    return {
      ...to,
      search: {
        ...to.search,
        replyGame: id,
      },
    };
  };
  const guide = sideOfRink(game.rink);
  const day = dayWord(startsAt, now, timeZone);
  const active = !!standing && !off && now < endsAt;
  // Where nothing stands beside the list, More opens what else there is.
  const details = useLayer("details");
  const inSheet = useContext(SideInSheet);
  const narrow = usePane().pane === null || inSheet;
  const plusWords = `${practice ? "Practice" : "Game"} details`;
  const coaching = data.team.coaching !== false;
  const training = online && coaching && practice;
  const film = online && coaching && data.team.hone === "plus";
  // The side reads this too. On a phone nothing is asked before it opens.
  const seen = useCurrentFilmAccess(
    data.team.id,
    true,
    now >= endsAt ? id : undefined,
    film && !narrow,
  );
  // With nothing but its own page to lead to there is no side.
  const more = training || (film && (narrow || seen !== null));
  const main = !active && game.wrapUp && !off;
  // Only the league's own answer cannot be taken back here.
  const leagueOff = game.status === "cancelled" && game.restorable === false;
  return (
    <Opened
      lede={off ? undefined : day}
      lines={[off ?? clock(startsAt, timeZone)]}
      cap={off ? 0.17 : undefined}
      width={off ? 1 : 0.6}
      aside={off ? undefined : untilWords(game.startsAt, game.endsAt, timeZone)}
      place={
        game.rink
          ? [
              {
                icon: MapPin,
                text: rallyPlaceLink(
                  game.rink,
                  shortRink(rinkGuideFor(game.rink), game.rink),
                  "cal-place rink-place-link",
                ) ?? (
                  <span className="cal-place">
                    {shortRink(rinkGuideFor(game.rink), game.rink)}
                  </span>
                ),
              },
            ]
          : standing && !off && now < startsAt
            ? [
                {
                  icon: MapPin,
                  text: (
                    <button
                      type="button"
                      className="cal-place rink-place-link"
                      disabled={!online}
                      onClick={actions.change}
                    >
                      Add rink
                    </button>
                  ),
                },
              ]
            : []
      }
      who={
        active
          ? [
              {
                icon: Users,
                text: standing.noReply
                  ? `${standing.skaters} in, ${noReplyCount(standing.noReply)}`
                  : skatersWords(standing),
              },
            ]
          : []
      }
      facts={[
        ...(off ? [] : hereFact(game.startsAt, timeZone)),
        ...(active && standing.lineupEnabled !== false
          ? [{ icon: LayoutList, text: lineupWords(standing.lineup) }]
          : []),
      ]}
      mine={
        <>
          {active && !standing.hasGoalie && <Climb>No goalie</Climb>}
          {leagueOff && <Climb>The league cancelled this game.</Climb>}
          {!active && !off && (
            <Climb>{gameOutcome(game, team, now, timeZone)}</Climb>
          )}
        </>
      }
      answer={
        <>
          {off && game.restorable && (
            <RestoreButton
              main
              context={name}
              guild={guild}
              online={online}
              gameId={id}
            />
          )}
          {off && !game.restorable && (
            <AddButton
              variant="primary"
              size="big"
              wide
              disabled={!online}
              onClick={actions.add}
            >
              Add game
            </AddButton>
          )}
          {active && !!standing.nudgeCount && (
            <ListNudge
              main
              context={name}
              guild={guild}
              gameId={id}
              count={standing.nudgeCount}
              timeZone={timeZone}
              online={online}
            />
          )}
          {main && (
            <Link
              className={buttonClass({
                variant: "primary",
                size: "big",
                wide: true,
              })}
              aria-label={`Wrap-up ${name}`}
              {...link("after")}
            >
              Wrap-up
            </Link>
          )}
        </>
      }
      actions={
        <>
          {active && (
            <Link className={ACTION} {...link("lineup")}>
              {inAction(
                <LayoutList aria-hidden />,
                standing.lineupEnabled === false ? "Replies" : "Lineup",
              )}
            </Link>
          )}
          {active && (
            <Link className={ACTION} {...link("roll")}>
              {inAction(<ClipboardCheck aria-hidden />, "Roll call")}
            </Link>
          )}
          {standing && !off ? (
            <>
              <Action
                sign={<SquarePen aria-hidden />}
                disabled={!online}
                aria-label={`Edit ${name}`}
                onClick={actions.change}
              >
                Edit
              </Action>
              <Menu
                label="More"
                trigger={<Action sign={<Ellipsis aria-hidden />}>More</Action>}
              >
                {guide ? (
                  <MenuLink render={<SideLink side={guide} />}>
                    <MapSign aria-hidden />
                    Rink guide
                  </MenuLink>
                ) : (
                  game.rink && (
                    <MenuLink
                      href={findInMaps(game.rink)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <MapSign aria-hidden />
                      Find in Maps
                    </MenuLink>
                  )
                )}
                {narrow && more && (
                  <MenuItem onClick={details.show}>
                    <Info aria-hidden />
                    Details
                  </MenuItem>
                )}
                <MenuItem
                  destructive
                  disabled={!online}
                  onClick={actions.cancel}
                >
                  <CalendarX aria-hidden />
                  {practice ? "Cancel practice" : "Cancel game"}
                </MenuItem>
              </Menu>
            </>
          ) : guide ? (
            <SideLink className={ACTION} side={guide}>
              {inAction(<MapSign aria-hidden />, "Rink guide")}
            </SideLink>
          ) : (
            game.rink && (
              <a
                className={ACTION}
                href={findInMaps(game.rink)}
                target="_blank"
                rel="noreferrer"
              >
                {inAction(<MapSign aria-hidden />, "Find in Maps")}
              </a>
            )
          )}
          {!more && (
            <Link className={ACTION} aria-label={plusWords} {...link("game")}>
              {inAction(<Info aria-hidden />, "Details")}
            </Link>
          )}
          {more && (!standing || off) && <DetailsPlace />}
        </>
      }
    >
      {more && (
        <Touches
          of={`game-${id}`}
          beside={!!standing && !off}
          title={practice ? "Practice" : `vs ${opponentOf(game)}`}
          paint="black"
        >
          <Group name={practice ? "Practice" : "The game"}>
            <RowList label={name} cells={{ lead: true, last: true }}>
              <ListRow
                item={id}
                lead={
                  practice ? (
                    <Cone size={32} />
                  ) : (
                    <Crest
                      team={{
                        name: opponentOf(game),
                        logoUrl: game.opponentLogo,
                        colour: game.opponentColor,
                      }}
                      size={32}
                      decorative
                    />
                  )
                }
                name={plusWords}
                open={<Link {...link("game")}>{null}</Link>}
              />
            </RowList>
          </Group>
          {film && (
            <HoneFooter staff team={team.id} game={id} ended={now >= endsAt} />
          )}
          {training && <TrainingLink teamId={team.id} />}
        </Touches>
      )}
    </Opened>
  );
}

export const gameItem = (
  game: Game,
  data: CalendarRead,
  context: DayContext,
  now: number,
  online: boolean,
  actions: GameActions,
): CalendarItem => ({
  key: `game-${game.id}`,
  kind: practiceOf(game) ? "practice" : "game",
  startsAt: game.startsAt,
  timeZone: game.timeZone || context.zone,
  endsAt: game.status === "scheduled" ? game.endsAt : undefined,
  teamId: context.team.id,
  asks: !!game.standing?.noReply && !offOf(game) && now < game.startsAt,
  look: gameLook(game, context, now),
  body: <GameDay {...{ game, data, context, now, online, actions }} />,
});

export function eventItem(
  { event, pending }: EventRow,
  { guild, team, search, zone }: DayContext,
  now: number,
  actions: { edit(): void; cancel(): void; replies(): void },
): CalendarItem {
  const { startsAt, endsAt, counts, cancelled } = event;
  const game = event.game?.id === event.gameId ? event.game : null;
  const answers = counts && `${plural(counts.in, "player")} in`;
  const day = dayWord(startsAt, now, zone);
  const linked = (id: string) =>
    gameLink(search, guild, { id, teamId: team.id }, "game", true);
  const look = eventLook({ ...event, teamName: team.name }, now);
  return {
    key: `event-${event.id}`,
    kind: "event",
    startsAt,
    endsAt: cancelled ? undefined : endsAt,
    teamId: team.id,
    look: {
      ...look,
      states:
        pending || cancelled || !answers
          ? pending
            ? [{ sign: <Clock3 aria-hidden />, text: EVENT_TO_SEND }]
            : []
          : [{ sign: <Users aria-hidden />, text: `${counts.in} in` }],
    },
    body: (
      <Opened
        lede={
          cancelled
            ? undefined
            : pending
              ? dayAnd(day, EVENT_TO_SEND)
              : now >= endsAt
                ? dayAnd(day, "Ended")
                : day
        }
        lines={[cancelled ? "Cancelled" : clock(startsAt, zone)]}
        cap={cancelled ? 0.17 : undefined}
        width={cancelled ? 1 : 0.6}
        aside={cancelled ? undefined : untilWords(startsAt, endsAt, zone)}
        place={event.place ? [eventPlace(event.place)] : []}
        who={answers && !cancelled ? [{ icon: Users, text: answers }] : []}
        facts={cancelled ? [] : hereFact(startsAt, zone)}
        mine={
          event.note && <p className="calendar-schedule__note">{event.note}</p>
        }
        actions={
          <>
            {!cancelled && (
              <Action
                sign={<SquarePen aria-hidden />}
                disabled={pending}
                aria-label={`Edit ${event.title} · ${dayLabel(startsAt, Date.now() / 1000, zone)}`}
                onClick={actions.edit}
              >
                Edit
              </Action>
            )}
            {!cancelled && !pending && (
              <Action
                sign={<Users aria-hidden />}
                aria-label={`${answers || "Replies"} · ${event.title}`}
                onClick={actions.replies}
              >
                Replies
              </Action>
            )}
            {!cancelled && <DirectionsAction rink={event.place || undefined} />}
            {cancelled ? (
              game && (
                <Link
                  className={`${ACTION} calendar-related`}
                  {...linked(game.id)}
                >
                  {inAction(
                    <Disc3 aria-hidden />,
                    linkedGameWords(event, game),
                  )}
                </Link>
              )
            ) : (
              <Menu
                label="More"
                trigger={
                  <Action
                    className="calendar-related"
                    sign={<List aria-hidden />}
                  >
                    More
                  </Action>
                }
              >
                {game && (
                  <MenuLink
                    render={
                      <Link className="calendar-related" {...linked(game.id)} />
                    }
                  >
                    <Disc3 aria-hidden />
                    {linkedGameWords(event, game)}
                  </MenuLink>
                )}
                <MenuItem
                  destructive
                  disabled={pending}
                  onClick={actions.cancel}
                >
                  <CalendarX aria-hidden />
                  Cancel event
                </MenuItem>
              </Menu>
            )}
          </>
        }
      />
    ),
  };
}
