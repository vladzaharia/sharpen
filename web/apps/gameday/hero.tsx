import { useEffect, useState, useSyncExternalStore } from "react";
import { startShort } from "../../../src/copy";
import { GameHero } from "../../brand";
import type { Game } from "./ops";
import { readShort, subscribeShort } from "./roll-bar";

/** Updates on the minute, so a countdown never goes stale on a screen that stays open. */
export function useNow(every = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(tick);
  }, [every]);
  return now;
}

/** The facts, score and last-hour dial all belong to this game. */
export function Hero({
  game,
}: {
  game: Pick<
    Game,
    "team" | "opponent" | "opponentLogo" | "startsAt" | "timeZone" | "rink"
  > &
    Partial<Pick<Game, "status" | "result" | "lockerRoom" | "jersey">>;
}) {
  const now = useNow(1000);
  const short = useSyncExternalStore(subscribeShort, readShort);
  const result = game.result;
  const score =
    result?.goalsFor != null && result.goalsAgainst != null
      ? { left: result.goalsFor, right: result.goalsAgainst }
      : null;
  return (
    <GameHero
      left={{ name: game.team?.name ?? "", logoUrl: game.team?.logo }}
      right={{
        name: game.opponent ? String(game.opponent) : "",
        logoUrl: game.opponentLogo,
      }}
      startsAt={game.startsAt}
      now={now / 1000}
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
