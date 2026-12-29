import { RinkPlace } from "../../../rinks/place";
import type { Game } from "./model";

export const gameMinutes = (game: Game) =>
  Math.ceil((game.endsAt - game.startsAt) / 60);

export function FixtureVenue({
  game,
  surface,
}: {
  game: Game;
  surface?: string;
}) {
  return (
    <span className="hv-meta hv-venue">
      {game.rink && (
        <RinkPlace rink={game.rink} surface={surface}>
          {surface ? [game.rink, surface].join(", ") : undefined}
        </RinkPlace>
      )}
      <span>{gameMinutes(game)} min</span>
    </span>
  );
}
