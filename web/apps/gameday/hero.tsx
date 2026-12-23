import { type ReactNode, useSyncExternalStore } from "react";
import { startShort } from "../../../src/copy";
import { clubCrest, GameHero, gameMatchup } from "../../brand";
import { useSessionClock } from "../../session-clock";
import type { Game } from "./ops";
import { readShort, subscribeShort } from "./roll-bar";

type HeroGame = Pick<
  Game,
  | "id"
  | "serverClock"
  | "opponent"
  | "opponentLogo"
  | "opponentColor"
  | "kind"
  | "startsAt"
  | "endsAt"
  | "timeZone"
  | "rink"
> & { team?: Parameters<typeof clubCrest>[0] | null } & Partial<
    Pick<
      Game,
      | "status"
      | "result"
      | "home"
      | "lockerRoom"
      | "jersey"
      | "room"
      | "scheduleRoom"
    >
  >;

export const heroMatchup = (game: HeroGame) =>
  gameMatchup({
    team: game.team ? clubCrest(game.team) : { name: "" },
    opponent:
      game.kind === "practice"
        ? null
        : {
            name: game.opponent ? String(game.opponent) : "",
            colour: game.opponentColor,
            logoUrl: game.opponentLogo,
          },
    result: game.result,
    status: game.status,
    home: game.home,
  });

/** The facts, score and countdown all belong to this game. */
export function Hero({
  game,
  rinkAction,
  showEnd,
}: {
  game: HeroGame;
  rinkAction?: ReactNode;
  showEnd?: boolean;
}) {
  const now = useSessionClock([], game.timeZone, game.serverClock, 1);
  const short = useSyncExternalStore(subscribeShort, readShort);
  return (
    <GameHero
      heading="h2"
      {...heroMatchup(game)}
      startsAt={game.startsAt}
      endsAt={game.endsAt}
      now={now}
      showEnd={showEnd}
      timeZone={game.timeZone}
      rink={game.rink}
      rinkAction={rinkAction}
      lockerRoom={
        game.room
          ? game.room.label
          : game.scheduleRoom !== undefined
            ? game.scheduleRoom
            : game.lockerRoom
      }
      jersey={typeof game.jersey === "string" ? game.jersey : null}
      under={
        short ? <strong className="gd-short">{startShort(short)}</strong> : null
      }
    />
  );
}
