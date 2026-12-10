import type { ReactNode } from "react";
import { Button } from "../../ui";

/** The shared pieces of every Game Day view: the jersey disc, a player row, a panel and an alert. */

/** A jersey number on a disc, in the jersey face. No number leaves a dashed, empty disc. */
export function JerseyDisc({
  number,
  tone = "neutral",
}: {
  number: number | string | null | undefined;
  /** `accent` for a player who is in, `warning` for one who needs attention. */
  tone?: "neutral" | "accent" | "warning";
}) {
  const has = number !== null && number !== undefined && number !== "";
  return (
    <span className="gd-disc" data-tone={tone} data-empty={!has || undefined}>
      {has && <span className="sr-only">Jersey </span>}
      <span aria-hidden={has ? true : undefined}>{has ? number : ""}</span>
    </span>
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
  tone,
  trailing,
  onPress,
  pressLabel,
  className = "",
}: {
  number?: number | string | null;
  name: string;
  detail?: ReactNode;
  tone?: "neutral" | "accent" | "warning";
  trailing?: ReactNode;
  onPress?: () => void;
  /** What the button says to a screen reader, when the name alone is not enough. */
  pressLabel?: string;
  className?: string;
}) {
  const label = (
    <>
      <JerseyDisc number={number} tone={tone} />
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
  fixes,
  claim,
  dealt = false,
  onDismiss,
}: {
  title: ReactNode;
  fixes: Fix[];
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
  return (
    <div
      className="notice notice--warning gd-alert"
      data-dealt={dealt || undefined}
    >
      <span className="gd-alert-text">
        <strong>{title}</strong>
        {(dealt || taken) && (
          <small>{dealt ? "Dealt with" : `${claim?.by} is on it`}</small>
        )}
      </span>
      <span className="gd-alert-actions">
        {fixes.map((fix) => (
          <Button
            key={fix.label}
            disabled={dealt || fix.disabled}
            onClick={fix.onClick}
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
