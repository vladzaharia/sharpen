import { type ReactNode, useLayoutEffect, useRef } from "react";
import { JerseyDisc, type JerseySize } from "../../brand";
import type { Game } from "./ops";

/** The eligible In answers used by roll call when the game has no lineup. */
export function PlayersIn({ game }: { game: Game }) {
  const people = new Map(game.people.map((person) => [person.id, person]));
  if (!game.fallbackLineup?.length)
    return game.lineupEnabled === false ? <p>Nobody is in yet.</p> : null;
  return (
    <ul className="gd-info-list">
      {game.fallbackLineup.map((id) => {
        const player = people.get(id);
        return (
          player && (
            <PlayerRow
              key={id}
              name={player.name}
              number={player.number}
              trailing={
                game.fallbackGoalies?.includes(id)
                  ? "Goalie"
                  : game.lineupEnabled === false
                    ? null
                    : "In"
              }
            />
          )
        );
      })}
    </ul>
  );
}

/** The shared pieces of every Game Day view: the jersey, a player row, a panel and an alert. */

/** A jersey number on the kit's disc; a player without one keeps an empty space of the same size. */
export function Jersey({
  number,
  size = 32,
}: {
  number: number | string | null | undefined;
  size?: JerseySize;
}) {
  const text = number === null || number === undefined ? "" : String(number);
  return text ? (
    <JerseyDisc number={text} size={size} />
  ) : (
    <span
      className="gd-jersey-gap"
      style={{ inlineSize: size, blockSize: size }}
      aria-hidden
    />
  );
}

/**
 * One player in a panel: a disc, a name, one line of detail and what sits at the end.
 * With `onPress` the whole label is a button; without it the row only reads.
 */
export function PlayerRow({
  number,
  name,
  detail,
  trailing,
  onPress,
  pressLabel,
  className = "",
}: {
  number?: number | string | null;
  name: string;
  detail?: ReactNode;
  trailing?: ReactNode;
  onPress?: () => void;
  /** What the button says to a screen reader, when the name alone is not enough. */
  pressLabel?: string;
  className?: string;
}) {
  const label = (
    <>
      <Jersey number={number} />
      <span className="player-name">
        <strong>{name}</strong>
        {detail && <small>{detail}</small>}
      </span>
    </>
  );
  return (
    <li className={`player-row gd-player ${className}`}>
      {onPress ? (
        <button
          type="button"
          className="player-row-label"
          aria-label={pressLabel}
          onClick={onPress}
        >
          {label}
        </button>
      ) : (
        <div className="player-row-label penalty-label">{label}</div>
      )}
      {trailing}
    </li>
  );
}

/** A panel of like rows: a heading with its count and one action, then rows with dividers. */
export function GamePanel({
  title,
  count,
  action,
  children,
}: {
  title: string;
  count?: number;
  action?: ReactNode;
  /** `PlayerRow`s, or any `li`. */
  children: ReactNode;
}) {
  return (
    <section className="player-panel gd-panel">
      <header className="gd-panel-head">
        <h3>
          {title}
          {count !== undefined && <span className="gd-count">{count}</span>}
        </h3>
        {action}
      </header>
      <ul className="player-rows">{children}</ul>
    </section>
  );
}

export type Fix = {
  label: string;
  onClick: () => void;
  disabled?: boolean;
};
