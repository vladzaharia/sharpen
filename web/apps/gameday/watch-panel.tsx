import { WATCH_HEADING, watchLine } from "../../../src/copy";
import type { Game } from "./ops";

/** The opponent's top scorers, before the game. Nothing at all when there are none or the game has started. */
export function WatchPanel({
  players,
  before,
}: {
  players: Game["watch"];
  before: boolean;
}) {
  if (!before || !players.length) return null;
  return (
    <section
      className="player-panel gd-panel gd-watch"
      aria-labelledby="watch-heading"
    >
      <header className="gd-panel-head">
        <h3 id="watch-heading">{WATCH_HEADING}</h3>
      </header>
      <ul className="gd-watch-rows">
        {players.map((player) => (
          <li key={player.name} className="gd-watch-row">
            <strong>{player.name}</strong>
            <span>{watchLine(player)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
