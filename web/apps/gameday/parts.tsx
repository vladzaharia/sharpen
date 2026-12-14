import { type ReactNode, useLayoutEffect, useRef } from "react";
import { JerseyDisc, type JerseySize } from "../../brand";
import { Button } from "../../ui";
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

/**
 * Something that needs a Captain, in the page where it happens: a title, the fixes that
 * settle it, "I'm on it" to tell the others, and who is on it. A dealt-with alert keeps its
 * buttons hidden, so the rows below never move.
 */
export function Alert({
  title,
  fixes = [],
  action,
  claim,
  dealt = false,
  tone = "warning",
  note,
  done = "Dealt with",
  onDismiss,
}: {
  title: ReactNode;
  /** A failure is an error; anything else that needs a Captain is a warning. */
  tone?: "warning" | "error";
  /** The line under the title while it is open and nobody is on it. */
  note?: ReactNode;
  /** The line under the title once it is dealt with. */
  done?: ReactNode;
  fixes?: Fix[];
  action?: ReactNode;
  claim?: {
    /** Who is on it; nobody yet when empty. */
    by?: string | null;
    onClaim: () => void;
    disabled?: boolean;
  };
  dealt?: boolean;
  onDismiss?: () => void;
}) {
  const taken = Boolean(claim?.by);
  // Once answered, the row keeps the height it had, whatever the pending or receipt words need.
  const root = useRef<HTMLDivElement>(null);
  const open = useRef(0);
  const hold = () => {
    if (root.current)
      open.current = root.current.getBoundingClientRect().height;
  };
  // Another Captain can deal with it: the height it had while open is kept from the last open render, not only from our own press.
  useLayoutEffect(() => {
    if (!dealt) hold();
  });
  return (
    <div
      ref={root}
      style={open.current ? { minBlockSize: open.current } : undefined}
      className={`notice notice--${tone} gd-alert`}
      data-dealt={dealt || undefined}
    >
      <span className="gd-alert-text">
        <strong>{title}</strong>
        {/* A row with a note, a claim or a receipt keeps its line; one without has none to leave empty. */}
        {(dealt ? done : taken ? `${claim?.by} is on it` : note) && (
          <small>{dealt ? done : taken ? `${claim?.by} is on it` : note}</small>
        )}
      </span>
      <span className="gd-alert-actions">
        {action}
        {fixes.map((fix) => (
          <Button
            key={fix.label}
            disabled={dealt || fix.disabled}
            onClick={() => {
              hold();
              fix.onClick();
            }}
          >
            {fix.label}
          </Button>
        ))}
        {claim && !taken && (
          <Button
            variant="quiet"
            disabled={dealt || claim.disabled}
            onClick={claim.onClaim}
          >
            I'm on it
          </Button>
        )}
        {onDismiss && (
          <Button variant="quiet" onClick={onDismiss}>
            Dismiss
          </Button>
        )}
      </span>
    </div>
  );
}
