import {
  Armchair,
  CarFront,
  Clock3,
  CornerDownRight,
  DoorOpen,
  Hourglass,
  MapPin,
  Navigation,
  ShieldHalf,
  Shirt,
  TrafficCone,
  Users,
} from "lucide-react";
import {
  type ComponentProps,
  type ComponentType,
  lazy,
  type ReactElement,
  type ReactNode,
  Suspense,
  useState,
} from "react";
import {
  Action,
  Climb,
  Clock,
  Crest,
  type Fact,
} from "../../../../packages/ui/src";
import type { Paint } from "../../../../packages/ui/src/paint";
import { contrast } from "../../../../packages/ui/src/palette";
import { zoneShort } from "../../../../src/core/game-clock";
import { rinkGuideFor } from "../../../../src/core/rink-guides";
import { roomName } from "../../../../src/core/rink-words";
import { sideOfRink } from "../../../rinks/browse";
import { mapDirections } from "../../../rinks/navigation";
import { placeWords } from "../../../rinks/short";
import { SideLink } from "../../../shell/area";
import type { Turn } from "../../../shell/next";
import { calendarTime, oneZone } from "../../calendar/dates";
import type { PlayerGameRow, PlayerInvitation, PlayerMe } from "../api";
import { rinkOf } from "../game/state";
import { askedBench } from "../game/who-words";
import type { Night } from "../jobs";
import { clock, opponentTeam, ownTeam } from "../shared";
import { useHome } from "./context";
import {
  isPractice,
  opponentOf,
  rinkParts,
  teamPaint,
  whoWords,
} from "./words";

const Door = lazy(() => import("./rink-door"));
let read: ComponentType<ComponentProps<typeof Door>> | undefined;
/** Reads the door before the side that opens with it, so it pushes nothing down there. */
export const readRinkDoor = () =>
  void import("./rink-door").then(
    (door) => {
      read = door.default;
    },
    // No signal: the door itself asks again.
    () => {},
  );
export function RinkDoor(place: ComponentProps<typeof Door>) {
  const [Here] = useState(() => read ?? Door);
  return (
    <Suspense fallback={null}>
      <Here {...place} />
    </Suspense>
  );
}

export const crestOf = (game: PlayerGameRow) =>
  isPractice(game) ? (
    <TrafficCone aria-hidden />
  ) : (
    <Crest
      team={game.guest ? ownTeam(game) : opponentTeam(game)}
      size={32}
      decorative
    />
  );
const both = (game: PlayerGameRow) => (
  <>
    <Crest team={ownTeam(game)} size={32} decorative />
    <Crest team={opponentTeam(game)} size={32} decorative />
  </>
);

/** The field of my own team. The words on it are in the other color of its sweater. */
export function myPaint(game: PlayerGameRow, me?: PlayerMe): Paint {
  const paint = teamPaint(game.teamColor);
  const kit = me?.teams.find(({ id }) => id === game.teamId)?.jerseyColors
    ?.home;
  if (typeof paint === "string" || !kit) return paint;
  const [second] = [kit.primary, kit.secondary].sort(
    (a, b) => contrast(b, paint.team) - contrast(a, paint.team),
  );
  return { ...paint, second };
}

export const numberOf = (game: PlayerGameRow, me?: PlayerMe) =>
  me?.teams.find(({ id }) => id === game.teamId)?.numeral ||
  me?.numeral ||
  null;

/** The time on the clock face, with a word under it. */
export function Face({
  at,
  zone,
  word,
}: {
  at: number;
  zone: string;
  word?: string;
}) {
  return (
    <>
      <Clock {...rinkParts(at, zone)} dateTime={iso(at)} />
      {word && <small>{word}</small>}
    </>
  );
}
export const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

/** An open game: who plays, and when the puck drops. */
export const gameLine = (
  game: PlayerGameRow,
  fact?: ReactNode,
  teams: { id: string }[] = [],
) => ({
  sign: isPractice(game) ? crestOf(game) : both(game),
  // Somebody on several teams reads which of them plays.
  name: [
    teams.length > 1 && game.teamName,
    isPractice(game) ? "Practice" : `vs ${opponentOf(game)}`,
  ]
    .filter(Boolean)
    .join(" "),
  fact: fact ?? (
    <Face
      at={game.startsAt}
      zone={game.timeZone}
      word={isPractice(game) ? "On the ice" : "Puck drop"}
    />
  ),
});

/** Six facts fit. My own spot and my duties always have their place. */
export const sixFacts = <T,>(way: T[], spot: T[], duties: T[], who: T[]): T[] =>
  [
    ...way.slice(0, 6 - duties.length - spot.length),
    ...spot,
    ...duties,
    ...who,
  ].slice(0, 6);

/** The facts of one game, in the one order that Next and the game's page share. */
export function gameFacts({
  rink,
  until,
  room,
  leave,
  arrive,
  jersey,
  seat,
}: {
  rink?: ReactNode;
  until?: string;
  room?: ReactNode;
  leave?: string;
  arrive?: string;
  jersey?: string | null;
  /** My own seat, or the one I sub in. */
  seat?: string | null;
}): Fact[] {
  return (
    [
      [MapPin, rink],
      [Hourglass, until],
      [DoorOpen, room],
      [CarFront, leave],
      [Clock3, arrive],
      [Shirt, jersey && `${jersey === "dark" ? "Dark" : "Light"} jersey`],
      [Armchair, seat],
    ] as const
  ).flatMap(([icon, text]) => (text ? [{ icon, text }] : []));
}

/** The locker room in words, or nothing while nobody has said it. */
export const roomOf = ({ game, hero }: Night) =>
  roomName((game.room ? game.room.label : hero?.lockerRoom) ?? "") || undefined;

/** The way to the rink and what to bring. A place we have a guide for opens it. */
export function placeFacts(
  { game, hero }: Night,
  {
    arrive,
    until,
    jersey: wear = true,
    room: told = true,
    className = "stride-next__place",
  }: {
    arrive?: number;
    /** When it ends, in words. */
    until?: string;
    jersey?: boolean;
    room?: boolean;
    className?: string;
  } = {},
): Fact[] {
  const room = roomOf({ game, hero });
  const rink = game.rink ?? rinkOf(game, room);
  const guide = sideOfRink(game.rink);
  const linked = (words: string) =>
    guide ? (
      <SideLink className={className} side={guide}>
        {words}
      </SideLink>
    ) : (
      words
    );
  return gameFacts({
    rink: rink && linked(placeWords(rink)),
    until,
    room: told ? room : undefined,
    arrive: arrive ? `Arrive ${clock(arrive, game.timeZone)}` : undefined,
    jersey: wear ? (game.jersey ?? hero?.jersey) : null,
  });
}
/** Who is in. The line over the time names a net that is still open. */
export const whoFact = ({ hero }: Night): Fact[] => {
  const words = whoWords(hero?.counts ?? null);
  return words ? [{ icon: Users, text: words }] : [];
};
/** How many are in, for someone asked to sub. The bench is not full while it asks. */
export function askedWho({ counts, seat }: PlayerInvitation): Fact[] {
  const words = askedBench(counts, seat);
  return words ? [{ icon: Users, text: words }] : [];
}
export const spotFact = (game: PlayerGameRow): Fact[] =>
  gameFacts({ seat: game.spot });
/** My net tonight, or whose it is. */
export function netFacts({ hero }: Night): Fact[] {
  const lineup = hero?.lineup;
  if (lineup?.label === "G1") return [{ icon: ShieldHalf, text: "You start" }];
  return [
    { icon: ShieldHalf, text: "You back up" },
    ...(lineup?.goalie
      ? [{ icon: ShieldHalf, text: `${lineup.goalie.name} starts` }]
      : []),
  ];
}

const APPLE = /Mac|iPhone|iPad/;
export function DirectionsAction({ rink }: { rink?: string }) {
  const guide = rinkGuideFor(rink);
  if (!guide) return null;
  return (
    <Action
      sign={<Navigation aria-hidden />}
      href={mapDirections(
        guide,
        "drive",
        APPLE.test(navigator.userAgent) ? "apple" : "google",
      )}
      target="_blank"
      rel="noopener noreferrer"
    >
      Directions
    </Action>
  );
}
export const LaterAction = ({ later }: Turn) =>
  later ? (
    <Action sign={<CornerDownRight aria-hidden />} onClick={later}>
      Later
    </Action>
  ) : null;

/** For a router link that stands among the quiet actions. */
export const ACTION = "ui-actions-row__item";
export const inAction = (sign: ReactElement, words: string) => (
  <>
    {sign}
    {/* A word with a hyphen is one word: "Wrap-up". */}
    <span data-whole={words.includes("-") || undefined}>{words}</span>
  </>
);

/** The page reads at my clock; the rink's own time stands once beneath the big one. */
export function AtRink({ game: { id, startsAt } }: { game: PlayerGameRow }) {
  const zone = useHome().rinks.get(id);
  return zone && <RinkTime at={startsAt} zone={zone} />;
}

export const RinkTime = ({ at, zone }: { at: number; zone: string }) => (
  <Climb>
    {oneZone(`${clock(at, zone)} ${zoneShort(at, zone)} at the rink`)}
  </Climb>
);

/** The same game at my clock, when I am in another zone. */
export function Away({ game }: { game: PlayerGameRow }) {
  const { local, visitor } = calendarTime(game);
  if (!visitor) return null;
  return (
    <Climb>
      {oneZone(visitor)}
      <small>{local} at the rink</small>
    </Climb>
  );
}
