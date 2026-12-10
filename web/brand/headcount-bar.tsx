import { useLayoutEffect, useRef } from "react";
import { countRoll } from "./motion";

export type Headcount = {
  in: number;
  waitlist?: number;
  maybe: number;
  out: number;
  noReply: number;
};

/** A non-zero segment is never narrower than this. */
export const HEADCOUNT_MIN_PX = 4;

const KINDS = [
  ["in", "In", "in"],
  ["waitlist", "Waitlist", "waitlist"],
  ["maybe", "Maybe", "maybe"],
  ["out", "Out", "out"],
  ["noReply", "No reply", "none"],
] as const;

/** The bar's segments in order: zero counts are left out. */
export function headcountSegments(counts: Headcount) {
  return KINDS.flatMap(([key, label, tone]) => {
    const count = counts[key] ?? 0;
    return count > 0 ? [{ key, label, tone, count }] : [];
  });
}

/** The legend: a word and its count; a waitlist appears only when one is given. */
export function headcountLegend(counts: Headcount) {
  return KINDS.flatMap(([key, label, tone]) =>
    key === "waitlist" && counts.waitlist === undefined
      ? []
      : [{ key, label, tone, count: counts[key] ?? 0 }],
  );
}

/** A count that rolls from its previous value, or from zero when it appears; reduced motion shows it at once, and unmounting cancels the roll. The layout effect runs before paint, so the final value never shows first. */
function RollCount({ value }: { value: number }) {
  const ref = useRef<HTMLElement>(null);
  const previous = useRef(0);
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = value;
    return ref.current ? countRoll(ref.current, value, from) : undefined;
  }, [value]);
  return <b ref={ref}>{value}</b>;
}

export function HeadcountBar({
  counts,
  roll,
}: {
  counts: Headcount;
  roll?: boolean;
}) {
  return (
    <div className="nr-headcount">
      <div className="nr-headcount__bar" aria-hidden="true">
        {headcountSegments(counts).map((segment) => (
          <i
            key={segment.key}
            className={`nr-headcount__${segment.tone}`}
            style={{
              flexGrow: segment.count,
              minInlineSize: `${HEADCOUNT_MIN_PX}px`,
            }}
          />
        ))}
      </div>
      <ul className="nr-headcount__legend">
        {headcountLegend(counts).map((entry) => (
          <li key={entry.key}>
            <i className={`nr-headcount__${entry.tone}`} aria-hidden="true" />
            {entry.label}{" "}
            {roll ? <RollCount value={entry.count} /> : <b>{entry.count}</b>}
          </li>
        ))}
      </ul>
    </div>
  );
}
