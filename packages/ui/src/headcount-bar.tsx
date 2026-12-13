import type { Ref } from "react";
import { useChangeMotion } from "./motion.js";

export type Headcount = {
  in: number;
  waitlist?: number;
  maybe: number;
  out: number;
  noReply: number;
};

const KINDS = [
  ["in", "In"],
  ["waitlist", "Waitlist"],
  ["maybe", "Maybe"],
  ["out", "Out"],
  ["noReply", "No reply"],
] as const;

/** Zero answers are meaningful. A waitlist is optional on this read. */
export function headcountLegend(counts: Headcount) {
  return KINDS.flatMap(([key, label]) =>
    key === "waitlist" && counts.waitlist === undefined
      ? []
      : [{ key, label, count: counts[key] ?? 0 }],
  );
}

function RollCount({ value }: { value: number }) {
  const ref = useChangeMotion<HTMLElement>(value, "count");
  return <b ref={ref}>{value}</b>;
}

export function HeadcountBar({
  ref,
  counts,
  roll,
}: {
  ref?: Ref<HTMLUListElement>;
  counts: Headcount;
  roll?: boolean;
}) {
  return (
    <ul ref={ref} className="nr-headcount">
      {headcountLegend(counts).map(({ key, label, count }) => (
        <li key={key}>
          {label} {roll ? <RollCount value={count} /> : <b>{count}</b>}
        </li>
      ))}
    </ul>
  );
}
