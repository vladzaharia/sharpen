import { useChangeMotion } from "./motion";

export type SegmentSize = "hero" | "compact";

// Reserve the font's advance while it loads. In 18 units per em a digit
// occupies 11, a colon 5 and the score dash 9. The period sizes itself.
function layout(text: string) {
  const units = (text.length - 1) * 11 + (text.includes(":") ? 5 : 9);
  return {
    "data-wide": text.length > 4 || undefined,
    style: { gridTemplateColumns: `${units / 18}em auto` },
  };
}

/** Only the digits use Sharpen Clock. Keep the period and the original instant intact. */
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
  const [digits = time, suffix] = value.split(/\s+(?=[AP]M$)/);
  return (
    <span
      role="img"
      className={`nr-seg nr-seg--${size}`}
      {...layout(digits)}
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
  const score = `${home}–${away}`;
  const ref = useChangeMotion<HTMLSpanElement>(value, "pop");
  return (
    <span
      className={`nr-seg nr-seg--${size}`}
      role="img"
      {...layout(score)}
      aria-label={value}
      ref={ref}
    >
      {score}
    </span>
  );
}
