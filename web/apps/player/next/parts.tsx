import {
  Armchair,
  Clock3,
  CornerDownRight,
  DoorOpen,
  MapPin,
  Navigation,
  Shirt,
  Users,
} from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { Action, Clock, Crest, type Fact } from "../../../../packages/ui/src";
import { rinkGuideFor } from "../../../../src/core/rink-guides";
import { mapDirections } from "../../../rinks/navigation";
import type { Turn } from "../../../shell/next";
import type { PlayerGameRow } from "../api";
import { GameDetailsLink } from "../game-link";
import type { Night } from "../jobs";
import { rinkOf } from "../matchup";
import { clock, opponentTeam, ownTeam } from "../shared";
import { isPractice, opponentOf, timeParts, whoWords } from "./words";

export const crestOf = (game: PlayerGameRow) => (
  <Crest
    team={game.guest || isPractice(game) ? ownTeam(game) : opponentTeam(game)}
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
      <Clock {...timeParts(at, zone)} dateTime={iso(at)} />
      {word && <small>{word}</small>}
    </>
  );
}
export const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

/** An open game: who plays, and when the puck drops. */
export const gameLine = (game: PlayerGameRow, fact?: ReactNode) => ({
  sign: isPractice(game) ? crestOf(game) : both(game),
  name: isPractice(game) ? "Practice" : `vs ${opponentOf(game)}`,
  fact: fact ?? (
    <Face
      at={game.startsAt}
      zone={game.timeZone}
      word={isPractice(game) ? "On the ice" : "Puck drop"}
    />
  ),
});

/** The way to the rink and what to bring. A place we have a guide for opens it. */
export function placeFacts(
  { game, hero }: Night,
  {
    arrive,
    origin = "home",
    className = "stride-next__place",
  }: {
    arrive?: number;
    origin?: "home" | "schedule";
    className?: string;
  } = {},
): Fact[] {
  const room = game.room ? game.room.label : hero?.lockerRoom;
  const rink = game.rink ?? rinkOf(game, room);
  const jersey = game.jersey ?? hero?.jersey;
  const guide = rinkGuideFor(game.rink);
  const linked = (words: string) =>
    guide ? (
      <GameDetailsLink
        className={className}
        origin={origin}
        gameId={game.id}
        venue
      >
        {words}
      </GameDetailsLink>
    ) : (
      words
    );
  return [
    ...(rink ? [{ icon: MapPin, text: linked(rink) }] : []),
    ...(room ? [{ icon: DoorOpen, text: room }] : []),
    ...(arrive
      ? [{ icon: Clock3, text: `Arrive ${clock(arrive, game.timeZone)}` }]
      : []),
    ...(jersey
      ? [
          {
            icon: Shirt,
            text: `${jersey === "dark" ? "Dark" : "Light"} jersey`,
          },
        ]
      : []),
  ];
}
export const whoFact = ({ hero }: Night): Fact[] => {
  const words = whoWords(hero?.counts ?? null);
  return words ? [{ icon: Users, text: words }] : [];
};
export const spotFact = (game: PlayerGameRow): Fact[] =>
  game.spot ? [{ icon: Armchair, text: game.spot }] : [];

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
    <span>{words}</span>
  </>
);
