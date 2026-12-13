import { useChangeMotion } from "./motion";

export type SegmentSize = "hero" | "compact";

/** Game time and score use the same condensed display face as the plates. */
export function SegmentTime({
  time,
  period,
  size = "hero",
  dateTime,
}: {
  time: string;
  period?: "AM" | "PM";
  size?: SegmentSize;
  dateTime?: string;
}) {
  const value = period ? `${time} ${period}` : time;
  const [digits, suffix] = value.split(/\s+(?=[AP]M$)/);
  return (
    <span
      role="img"
      className={`nr-seg nr-seg--${size}`}
      aria-label={value.replace(/\s/g, " ")}
    >
      {dateTime ? <time dateTime={dateTime}>{digits}</time> : digits}
      {suffix ? <small> {suffix}</small> : null}
    </span>
  );
}

export function SegmentScore({
  home,
  away,
  size = "hero",
}: {
  home: number;
  away: number;
  size?: SegmentSize;
}) {
  const value = `${home} to ${away}`;
  const ref = useChangeMotion<HTMLSpanElement>(value, "pop");
  return (
    <span
      className={`nr-seg nr-seg--${size}`}
      role="img"
      aria-label={value}
      ref={ref}
    >
      {home}–{away}
    </span>
  );
}
