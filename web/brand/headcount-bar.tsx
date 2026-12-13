import { useChangeMotion } from "./motion";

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
  counts,
  roll,
}: {
  counts: Headcount;
  roll?: boolean;
}) {
  return (
    <ul className="nr-headcount">
      {headcountLegend(counts).map(({ key, label, count }) => (
        <li key={key}>
          {label} {roll ? <RollCount value={count} /> : <b>{count}</b>}
        </li>
      ))}
    </ul>
  );
}
