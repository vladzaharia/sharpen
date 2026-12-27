import { Link, useSearch } from "@tanstack/react-router";
import {
  CalendarDays,
  ClipboardCheck,
  Clock3,
  type LucideIcon,
  MapPin,
  NotebookPen,
  Phone,
  Rows3,
  Shirt,
  TrafficCone,
  TriangleAlert,
} from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { Action, type Fact, Facts } from "../../../../packages/ui/src";
import type { Paint } from "../../../../packages/ui/src/paint";
import { contrast } from "../../../../packages/ui/src/palette";
import { roomName } from "../../../../src/core/rink-words";
import { Crest, clubCrest } from "../../../brand";
import { serverNowMs } from "../../../session-clock";
import { useTourPlan } from "../../../tour/context";
import { scopedSearch } from "../../../workspace";
import { ACTION, Face, inAction } from "../../player/next/parts";
import type { Home } from "../data";
import { gameLink, rallyPlaceLink } from "../game-links";
import type { DayGame, Trouble, Upcoming } from "../jobs";
import { useContact } from "../phone";
import { type GameStep, stepAnchor } from "../steps";
import { useDay } from "./context";
import {
  against,
  dayWord,
  firstName,
  isPractice,
  leftWords,
  outWords,
  shortWords,
  teamPaint,
  titleOf,
} from "./words";

export {
  ACTION,
  DirectionsAction,
  Face,
  inAction,
  LaterAction,
} from "../../player/next/parts";

type Line = Pick<
  Upcoming,
  "kind" | "opponent" | "opponentLogo" | "opponentColor" | "startsAt"
>;
type Match = DayGame | Line;

export const ownCrest = (home: Home) =>
  clubCrest({
    name: home.team.name,
    logo: home.team.logo,
    color: home.team.color,
  });
export const theirCrest = (game: Match) =>
  clubCrest({
    name: against(game),
    logo: (game.opponentLogo as string | null) ?? null,
    color: (game.opponentColor as string | null) ?? null,
  });
export const TheirCrest = ({ game }: { game: Match }) =>
  isPractice(game) ? (
    <TrafficCone aria-hidden />
  ) : (
    <Crest team={theirCrest(game)} size={32} decorative />
  );

/** The field of the team. The words on it are in the other color of its sweater. */
export function ourPaint({ team }: Home): Paint {
  const paint = teamPaint(team.color);
  const kit = team.jerseyColors?.home;
  if (typeof paint === "string" || !kit) return paint;
  const [second] = [kit.primary, kit.secondary].sort(
    (a, b) => contrast(b, paint.team) - contrast(a, paint.team),
  );
  return { ...paint, second };
}

/** Its dark side: a duty lies under the players' own field. */
export function ourDeepPaint(home: Home): Paint {
  const paint = ourPaint(home);
  return typeof paint === "string" ? paint : { ...paint, deep: true };
}

/** "Check replies" runs on the open job that asks who is coming. */
export function useReplyTour(
  game: Match & { id: string; standing: DayGame["standing"] },
  online: boolean,
  now: number,
) {
  const check = online && !isPractice(game) && now < game.startsAt;
  const nudge = game.standing.nudge.count > 0;
  useTourPlan("rallyReplies", {
    subject: `${game.id}:${nudge}`,
    steps: check
      ? ["gd-game-time", "gd-reply-counts", ...(nudge ? ["gd-no-reply"] : [])]
      : [],
  });
}

/** The start of a game, as the tour points at it. */
export const gameTime = (face: ReactNode) => (
  <span className="rally-day__time" data-tour="gd-game-time">
    {face}
  </span>
);

/** What the time in the head stands for: the puck drop, and the day when that is not today. */
function timeWord(game: Match, home: Home) {
  const now = serverNowMs(home.serverClock) / 1000;
  const day = dayWord(game.startsAt, now, home.timeZone);
  if (day !== "Today" && day !== "Tonight") return day;
  if (now >= game.startsAt) return "Started";
  return isPractice(game) ? "On the ice" : "Puck drop";
}

/** An open game: who plays, and when the puck drops. */
export const gameLine = (
  game: Match,
  home: Home,
  {
    sign,
    name,
    fact,
  }: { sign?: ReactElement; name?: string; fact?: ReactNode } = {},
) => ({
  sign: (sign ?? (
    <>
      <Crest team={ownCrest(home)} size={32} decorative />
      <TheirCrest game={game} />
    </>
  )) as ReactElement,
  name: name ?? titleOf(game),
  fact:
    fact ??
    gameTime(
      <Face
        at={game.startsAt}
        zone={home.timeZone}
        word={timeWord(game, home)}
      />,
    ),
});

export const useGameLink = (game: { id: string; teamId?: string }) => {
  const { guild, home } = useDay();
  const search = useSearch({ strict: false });
  return (tab: GameStep | "game") =>
    gameLink(search, guild, { id: game.id, teamId: home.team.id }, tab);
};

export const TABS: Record<GameStep, { Icon: LucideIcon; words: string }> = {
  lineup: { Icon: Rows3, words: "Lineup" },
  roll: { Icon: ClipboardCheck, words: "Roll call" },
  after: { Icon: NotebookPen, words: "Wrap-up" },
};
/** To another page of the game, among the quiet actions. */
export function TabAction({
  game,
  tab,
  words,
}: {
  game: { id: string; lineupEnabled?: boolean };
  tab: GameStep;
  words?: string;
}) {
  const open = useGameLink(game);
  const { Icon, words: name } = TABS[tab];
  return (
    <Link
      className={ACTION}
      data-tour={tab === "lineup" ? "gd-step-lineup" : undefined}
      data-way={tab}
      {...(tab !== "lineup" && stepAnchor(tab))}
      {...open(tab)}
    >
      {inAction(
        <Icon aria-hidden />,
        words ??
          (tab === "lineup" && game.lineupEnabled === false ? "Replies" : name),
      )}
    </Link>
  );
}

/** To the calendar of the team, among the quiet actions. */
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

/** A number is read for this one press and kept nowhere. Without one there is no call. */
export function CallAction({
  person,
  name,
  otherwise = null,
}: {
  person: string;
  name?: string;
  /** Stands here when there is no number. */
  otherwise?: ReactNode;
}) {
  const { guild, home, online } = useDay();
  const { contact, failed } = useContact(guild, home.team.id, person);
  if (contact && !contact.phone) return otherwise;
  const words = name ? `Call ${firstName(name)}` : "Call";
  return contact?.phone ? (
    <Action sign={<Phone aria-hidden />} href={`tel:${contact.phone}`}>
      {words}
    </Action>
  ) : (
    <Action sign={<Phone aria-hidden />} disabled aria-busy={online && !failed}>
      {words}
    </Action>
  );
}

/** What the lineup has lost, over the block, with the way to mend it. */
export function TroubleLine({
  game,
  trouble,
}: {
  game: DayGame;
  trouble: Trouble;
}) {
  const open = useGameLink(game);
  const words = shortWords(trouble) ?? outWords(trouble.out);
  if (!words) return null;
  return (
    <div className="rally-day__trouble">
      <TriangleAlert aria-hidden />
      <span>{words}</span>
      <Link {...open("lineup")}>
        {game.lineupEnabled === false
          ? "Replies"
          : trouble.short
            ? "Lineup"
            : "Review lineup"}
      </Link>
    </div>
  );
}

/** Where a game is, today's and one of another day. */
type Placed = Pick<Upcoming, "rink" | "lockerRoom" | "room" | "jersey">;
const roomOf = (game: DayGame | Placed) =>
  roomName(String(game.lockerRoom ?? game.room?.label ?? ""));
export const jerseyWords = (game: DayGame | Placed) =>
  game.jersey ? (game.jersey === "dark" ? "Dark" : "Light") : null;

/** Rink, room and sweater, painted on the ice under the net. */
export function IceWords({ game }: { game: DayGame | Placed }) {
  const rink = String(game.rink ?? "");
  const room = roomOf(game);
  const jersey = jerseyWords(game);
  const place = [rink, room].filter(Boolean).join(", ");
  return (
    <span className="rally-day__ground">
      {place && (
        <span className="rally-day__place">
          <MapPin aria-hidden />
          {rallyPlaceLink(rink, place) ?? place}
        </span>
      )}
      {jersey && (
        <span className="rally-day__place">
          <Shirt aria-hidden />
          {jersey}
        </span>
      )}
    </span>
  );
}

/** How soon, where and in what: every job of a game says it. A short screen keeps its room for the job. */
export function GameFacts({ game }: { game: DayGame }) {
  const { now, zone } = useDay();
  const facts: Fact[] = [
    ...(now < game.startsAt
      ? [
          {
            icon: Clock3,
            text: `In ${leftWords(game.startsAt - now, now, zone)}`,
          },
        ]
      : []),
    ...placeFacts(game),
  ];
  return (
    facts.length > 0 && (
      <div className="rally-day__where">
        <Facts items={facts} />
      </div>
    )
  );
}
export function placeFacts(game: DayGame): Fact[] {
  const place = [game.rink, roomOf(game)].filter(Boolean).join(", ");
  const jersey = jerseyWords(game);
  return [
    ...(jersey ? [{ icon: Shirt, text: `${jersey} jersey` }] : []),
    ...(place ? [{ icon: MapPin, text: place }] : []),
  ];
}
