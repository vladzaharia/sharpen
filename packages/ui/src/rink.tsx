import type { Ref } from "react";
import { type RinkPosition, rinkPositions } from "./ice.js";
import { Drawn } from "./iced.js";

export { type RinkPosition, rinkPositionName } from "./ice.js";

const places: Record<RinkPosition, { x: number; y: number }> = {
  LW: { x: 22, y: 25 },
  C: { x: 43, y: 20 },
  RW: { x: 64, y: 25 },
  LD: { x: 29, y: 49 },
  RD: { x: 57, y: 49 },
  G: { x: 43, y: 9 },
};

/** Beside a written position. If only the role is known, highlight both
 * possible wings or both defenders without assigning a side. */
export function LineDiagram({
  position,
  ref,
}: {
  ref?: Ref<SVGSVGElement>;
  position: RinkPosition | "W" | "D" | "X" | null | undefined;
}) {
  if (!position || position === "X") return null;
  return (
    <svg
      ref={ref}
      className="line-diagram"
      viewBox="0 0 86 60"
      aria-hidden="true"
    >
      <g stroke="currentColor" fill="none" opacity=".35">
        <path d="M2 59V24Q2 2 25 2h36q23 0 23 22v35Z" strokeWidth="1.5" />
        <path d="M5 12h75M3 42h80M37 12q6 12 12 0" />
        <circle cx="22" cy="25" r="12" />
        <circle cx="64" cy="25" r="12" />
      </g>
      {rinkPositions.map((spot) => {
        const active = spot.endsWith(position);
        if (spot === "G" && !active) return null;
        return (
          <circle
            key={spot}
            data-place={spot}
            data-active={active || undefined}
            cx={places[spot].x}
            cy={places[spot].y}
            r={active ? 6 : 4}
            fill={active ? "var(--accent)" : "currentColor"}
            stroke={active ? "var(--accent)" : "none"}
            strokeWidth="1.5"
          />
        );
      })}
    </svg>
  );
}

export type RinkSlot = {
  position: RinkPosition;
  /** Only null represents an actual vacancy. */
  name: string | null;
  number?: string | number | null;
  /** The announced late arrival, only when the reader may see it. */
  delay?: string;
  mine?: boolean;
  onSelect?: () => void;
  openLabel?: string;
};

/** Only supplied places appear. Keep the position and its button mounted as
 * names or vacancies change, preserving keyboard focus on the same place. */
export function TacticalRink({
  slots,
  label,
  ref,
}: {
  slots: readonly RinkSlot[];
  label?: string;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <Drawn
      old
      ref={ref}
      label={label}
      line={slots.map(({ number, delay, mine, openLabel, ...slot }) => ({
        ...slot,
        number: number == null ? null : String(number),
        me: mine,
        state: slot.name !== null && delay ? "late" : undefined,
        note: slot.name !== null ? delay : undefined,
        openLabel:
          openLabel || (slot.position === "G" ? "Open goal" : undefined),
      }))}
    />
  );
}
