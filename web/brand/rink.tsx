import { Plus } from "lucide-react";
import { JerseyDisc } from "../../packages/ui/src/jersey-disc";
import { runningLateWords } from "../../src/copy";
import { slotKind, slotLine } from "../../src/team/lineup-slots";
import { useChangeMotion } from "./motion";

const places = {
  LW: { name: "Left wing", x: 22, y: 25 },
  C: { name: "Center", x: 43, y: 20 },
  RW: { name: "Right wing", x: 64, y: 25 },
  LD: { name: "Left defense", x: 29, y: 49 },
  RD: { name: "Right defense", x: 57, y: 49 },
  G: { name: "Goalie", x: 43, y: 9 },
} as const;
export type RinkPosition = keyof typeof places;
export const rinkPositionName = (position: RinkPosition) =>
  places[position].name;
const positions = Object.keys(places) as RinkPosition[];

/** Use the published place, never the player's position preference. */
export function rinkPositionForSlot(slot: string): RinkPosition | null {
  if (/^L\d+W1$/.test(slot)) return "LW";
  if (/^L\d+C$/.test(slot)) return "C";
  if (/^L\d+W2$/.test(slot)) return "RW";
  if (/^P\d+L$/.test(slot)) return "LD";
  if (/^P\d+R$/.test(slot)) return "RD";
  if (/^G\d+$/.test(slot)) return "G";
  return null;
}

/** A shared goalie appears on each line. A second goalie or pair only
 * belongs to its own line, even when the next line has a vacancy. */
export function rinkLines(slots: readonly string[], choice?: number) {
  const ice = slots.filter((slot) => rinkPositionForSlot(slot) !== null);
  const goalies = ice.filter((slot) => slotKind(slot) === "goal");
  const numbered = ice.filter(
    (slot) => slotKind(slot) !== "goal" || goalies.length > 1,
  );
  const numbers = [...new Set(numbered.map(slotLine))].sort((a, b) => a - b);
  const line = choice && numbers.includes(choice) ? choice : numbers[0];
  return {
    line,
    options: numbers.map((number) => {
      const unit = numbered.filter((slot) => slotLine(slot) === number);
      const label = unit.some((slot) => slotKind(slot) === "line")
        ? "Line"
        : unit.some((slot) => slotKind(slot) === "pair")
          ? "Pair"
          : "Goalie";
      return { number, label: `${label} ${number}` };
    }),
    positions: new Map(
      ice.flatMap((slot) => {
        const position = rinkPositionForSlot(slot);
        if (
          !position ||
          (slotLine(slot) !== line &&
            !(position === "G" && goalies.length === 1))
        )
          return [];
        return [[slot, position] as const];
      }),
    ),
  };
}

/** Beside a written position. If only the role is known, highlight both
 * possible wings or both defenders without assigning a side. */
export function LineDiagram({
  position,
}: {
  position: RinkPosition | "W" | "D" | "X" | null | undefined;
}) {
  if (!position || position === "X") return null;
  return (
    <svg className="line-diagram" viewBox="0 0 86 60" aria-hidden="true">
      <g stroke="currentColor" fill="none" opacity=".35">
        <path d="M2 59V24Q2 2 25 2h36q23 0 23 22v35Z" strokeWidth="1.5" />
        <path d="M5 12h75M3 42h80M37 12q6 12 12 0" />
        <circle cx="22" cy="25" r="12" />
        <circle cx="64" cy="25" r="12" />
      </g>
      {positions.map((spot) => {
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
            fill={active ? "var(--primary)" : "currentColor"}
            stroke={active ? "var(--primary-edge)" : "none"}
            strokeWidth="1.5"
          />
        );
      })}
    </svg>
  );
}

function Markings() {
  return (
    <svg
      className="rink-markings"
      viewBox="0 0 510 330"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <g stroke="currentColor" strokeWidth="1.7" fill="none">
        <path d="M1 1h508v205c0 72-46 123-121 123H122C47 329 1 278 1 206Z" />
        <path d="M1 32h507" strokeWidth="5" />
        <path d="M14 272h482M61 271l-8 41M449 271l8 41M224 272v-10a31 31 0 0 1 62 0v10M237 272v11h36v-11" />
        <path d="M198 1a57 57 0 0 0 114 0" />
        {[84, 426].map((x) => (
          <g key={x} transform={`translate(${x} 190)`}>
            <circle r="45" />
            <circle r="5" fill="var(--muted)" />
            <path d="M-11-45v-8m22 8v-8m-22 98v8m22-8v8M-25-6h15v-14M25-6H10v-14M-25 6h15v14M25 6H10v14" />
          </g>
        ))}
      </g>
    </svg>
  );
}

export type RinkSlot = {
  position: RinkPosition;
  /** Only null represents an actual vacancy. */
  name: string | null;
  number?: string | number | null;
  lateMinutes?: number | null;
  runningLate?: boolean;
  mine?: boolean;
  onSelect?: () => void;
  openLabel?: string;
};

function Slot({
  position,
  name,
  number,
  lateMinutes,
  runningLate,
  mine,
  onSelect,
  openLabel,
}: RinkSlot) {
  const open = name === null;
  const late = !open && (runningLate || (lateMinutes ?? 0) > 0);
  const label = open
    ? openLabel || (position === "G" ? "Open goal" : "Open")
    : name.trim() || "Player";
  // The plate owns this motion. A number, vacancy and newly resolved
  // name can change together without playing a second jersey animation.
  const plate = JSON.stringify([open, label, number, mine, late, lateMinutes]);
  const ref = useChangeMotion<HTMLSpanElement>(plate, "pop");
  const content = (
    <>
      <span className="rink-plate" ref={ref}>
        {open && onSelect ? (
          <span className="rink-open">
            <Plus aria-hidden />
          </span>
        ) : late && !String(number ?? "").trim() ? (
          <span className="rink-late" aria-hidden="true">
            Late
          </span>
        ) : (
          <JerseyDisc
            key={plate}
            number={number}
            variant={open ? "gap" : mine ? "me" : "default"}
            size={position === "G" ? 44 : 32}
          />
        )}
      </span>
      <span className="rink-name">
        {label}
        {mine && !String(number ?? "").trim() && (
          <span className="sr-only">, you</span>
        )}
      </span>
      <span className="rink-position">{places[position].name}</span>
      {late && (
        <span className="rink-delay">{runningLateWords(lateMinutes)}</span>
      )}
    </>
  );
  return (
    <li
      data-place={position}
      data-open={open || undefined}
      data-late={late || undefined}
    >
      {onSelect ? (
        <button type="button" className="rink-slot" onClick={onSelect}>
          {content}
        </button>
      ) : (
        <span className="rink-slot">{content}</span>
      )}
    </li>
  );
}

/** Only supplied places appear. Keep the position and its button mounted as
 * names or vacancies change, preserving keyboard focus on the same place. */
export function TacticalRink({ slots }: { slots: readonly RinkSlot[] }) {
  if (!slots.length) return null;
  return (
    <div className="tactical-rink">
      <Markings />
      <ul className="rink-line">
        {positions.map((position) => {
          const slot = slots.find((item) => item.position === position);
          return slot ? <Slot key={position} {...slot} /> : null;
        })}
      </ul>
    </div>
  );
}
