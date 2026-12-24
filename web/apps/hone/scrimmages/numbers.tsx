import { useLayoutEffect, useRef } from "react";
import type { ScrimmageSkater } from "../../../../src/team/coaching/scrimmage-types";

/** Whose evening is open: the team's, or that of one jersey. */
export function Numbers({
  skaters,
  value,
  viewer,
  nameOf,
  busy,
  onChange,
}: {
  skaters: readonly ScrimmageSkater[];
  value?: number;
  viewer?: number;
  nameOf(number: number): string | undefined;
  busy: boolean;
  onChange(number?: number): void;
}) {
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const on = row.current?.querySelector<HTMLElement>(
      value === undefined ? "button" : `[data-number="${value}"]`,
    );
    if (!row.current || !on) return;
    // Only the row moves, never the page.
    row.current.scrollLeft =
      on.offsetLeft - (row.current.clientWidth - on.offsetWidth) / 2;
  }, [value]);
  if (!skaters.length) return null;
  return (
    // biome-ignore lint/a11y/useSemanticElements: these are not form fields
    <div
      ref={row}
      className="hone-scrim__numbers"
      role="group"
      aria-label="Jersey"
    >
      <button
        type="button"
        aria-pressed={value === undefined}
        disabled={busy}
        onClick={() => onChange(undefined)}
      >
        <b data-team="">All</b>
        <span>Team</span>
      </button>
      {skaters.map(({ number }) => {
        const mine = number === viewer;
        const name = mine ? "You" : nameOf(number)?.split(" ")[0];
        return (
          <button
            key={number}
            type="button"
            data-number={number}
            data-me={mine ? "" : undefined}
            aria-pressed={value === number}
            aria-label={`#${number}${name ? `, ${name}` : ""}`}
            disabled={busy}
            onClick={() => onChange(number)}
          >
            <b>{number}</b>
            {name && <span aria-hidden="true">{name}</span>}
          </button>
        );
      })}
    </div>
  );
}
