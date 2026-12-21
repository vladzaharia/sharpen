import { RinkPlace } from "../../../rinks/place";
import type { Game } from "./model";

export function FixtureVenue({ game }: { game: Game }) {
  return (
    <span className="hv-meta hv-venue">
      {game.rink && <RinkPlace rink={game.rink} />}
      <span>{Math.ceil((game.endsAt - game.startsAt) / 60)} min</span>
    </span>
  );
}
