import { useSyncExternalStore } from "react";
import { startShort } from "../../../src/copy";
import { clubCrest, GameHero } from "../../brand";
import { useSessionClock } from "../../session-clock";
import type { Game } from "./ops";
import { readShort, subscribeShort } from "./roll-bar";

/** The facts, score and last-hour dial all belong to this game. */
export function Hero({
  game,
}: {
  game: Pick<
    Game,
    | "serverClock"
    | "team"
    | "opponent"
    | "opponentLogo"
    | "opponentColor"
    | "kind"
    | "startsAt"
    | "timeZone"
    | "rink"
  > &
    Partial<Pick<Game, "status" | "result" | "lockerRoom" | "jersey">>;
}) {
  const now = useSessionClock([], game.timeZone, game.serverClock, "seconds");
  const short = useSyncExternalStore(subscribeShort, readShort);
  const result = game.result;
  const score =
    result?.goalsFor != null && result.goalsAgainst != null
      ? { left: result.goalsFor, right: result.goalsAgainst }
      : null;
  return (
    <GameHero
      left={game.team ? clubCrest(game.team) : { name: "" }}
      right={
        game.kind === "practice"
          ? null
          : {
              name: game.opponent ? String(game.opponent) : "",
              colour: game.opponentColor,
              logoUrl: game.opponentLogo,
            }
      }
      startsAt={game.startsAt}
      now={now}
      timeZone={game.timeZone}
      state={
        game.status === "cancelled" || game.status === "postponed"
          ? game.status
          : score || game.status === "final" || game.status === "forfeit"
            ? "final"
            : "scheduled"
      }
      score={score}
      rink={game.rink}
      lockerRoom={game.lockerRoom}
      jersey={typeof game.jersey === "string" ? game.jersey : null}
      under={
        short ? <strong className="gd-short">{startShort(short)}</strong> : null
      }
    />
  );
}
