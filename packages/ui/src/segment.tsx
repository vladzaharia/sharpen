import {
  type ComponentProps,
  type CSSProperties,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from "react";
import { clockFeature } from "./clock-feature.js";
import { move, useChangeMotion } from "./motion.js";

export type SegmentSize = "hero" | "compact";
type SegmentProps = Omit<
  ComponentProps<"span">,
  "children" | "role" | "dangerouslySetInnerHTML"
> & {
  size?: SegmentSize;
};

/** In an 18-unit em each digit occupies 11, the colon 5 and the dash 9.
 * Reserve the advance even before the font arrives. */
const ems = (text: string) =>
  Array.from(text).reduce(
    (sum, char) => sum + (char === ":" ? 5 : /\d/.test(char) ? 11 : 9),
    0,
  ) / 18;

const spell = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

/** What a screen reader says. Time that is left has units, a time of day has
 * its half of the day. */
export function clockWords(time: string, suffix?: string, running?: boolean) {
  if (!running || suffix) return suffix ? `${time} ${suffix}` : time;
  const parts = time.split(":").map(Number);
  if (parts.some(Number.isNaN)) return time;
  const units = ["hour", "minute", "second"].slice(-parts.length);
  return (
    parts
      .flatMap((count, index) =>
        count ? [spell(count, units[index] ?? "")] : [],
      )
      .join(" ") || "0 seconds"
  );
}

/** The stroke that is cut in color. The apps seed it before paint. Standalone
 * consumers also share one choice, even across portals, remounts and Strict
 * Mode's second setup. */
function useCut(node: { readonly current: HTMLElement | null }) {
  useLayoutEffect(() => {
    const root = node.current?.ownerDocument.documentElement;
    if (root && !root.style.getPropertyValue("--clock-feature"))
      root.style.setProperty("--clock-feature", clockFeature(Math.random()));
  }, [node]);
}

/** Each digit in a place of its own. The old one leaves upwards. */
function Digits({ time }: { time: string }) {
  const node = useRef<HTMLSpanElement>(null);
  const shown = useRef(time);
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = time;
    if (before === time || !node.current) return;
    const cells = [...node.current.children];
    let step = 0;
    for (let back = 1; back <= cells.length; back++) {
      const old = before.at(-back);
      const [now, was] = cells.at(-back)?.children ?? [];
      if (!now || !was || old === time.at(-back)) continue;
      const delay = step++ * 45;
      was.textContent = old ?? "";
      move(
        was,
        { translate: "0 -105%" },
        { from: { translate: "0 0" }, ms: 240, delay },
      );
      move(now, {}, { from: { translate: "0 105%" }, ms: 240, delay });
    }
  }, [time]);
  return (
    <span ref={node} className="ui-segment__digits" aria-hidden="true">
      {/* Places count from the right, so 9:59 keeps its seconds after 10:00. */}
      {Array.from(time, (char, index) => ({
        char,
        place: time.length - index,
      })).map(({ char, place }) => (
        <span
          key={place}
          className="ui-segment__digit"
          style={{ inlineSize: `${ems(char)}em` }}
        >
          <i>{char}</i>
          <i className="ui-segment__was" />
        </span>
      ))}
    </span>
  );
}

export type ClockProps = {
  /** Local digits such as 9:30, or null before there is a time. */
  time: string | null;
  suffix?: "AM" | "PM";
  /** "PT", where the reader's own clock says another hour. */
  zone?: string | null;
  /** Counts down or up: its digits turn, and it is said in units. */
  running?: boolean;
  /** Shows the segments that are not lit as well. */
  unlit?: boolean;
  dateTime?: string;
  /** Instead of the time in words. Needed without a time. */
  label?: string;
  className?: string;
};

/** Game and countdown times. It is as large as the text it stands in, one
 * color on paint and cut in the accent on the ground. */
export function Clock({
  time,
  suffix,
  zone,
  running,
  unlit,
  dateTime,
  label,
  className,
}: ClockProps) {
  const node = useRef<HTMLSpanElement>(null);
  useCut(node);
  const shape = (time ?? "8:88").replace(/\d/g, "8");
  return (
    <span
      ref={node}
      className={className ? `ui-segment ${className}` : "ui-segment"}
      {...{
        role: running ? "timer" : "img",
        "aria-label":
          label ??
          (time
            ? [clockWords(time, suffix, running), zone]
                .filter(Boolean)
                .join(" ")
            : "No time"),
      }}
    >
      <span
        className="ui-segment__face"
        data-unlit={unlit || time === null ? shape : undefined}
        style={{ inlineSize: `${ems(shape)}em` }}
      >
        {time === null ? null : running ? (
          <Digits time={time} />
        ) : dateTime ? (
          <time dateTime={dateTime}>{time}</time>
        ) : (
          time
        )}
      </span>
      {suffix && time !== null ? (
        <small> {[suffix, zone].filter(Boolean).join(" ")}</small>
      ) : null}
    </span>
  );
}

/** One selectable run, as old pages use it. */
function Reading({
  digits,
  label,
  suffix,
  dateTime,
  size = "hero",
  className,
  style,
  ref,
  ...rest
}: SegmentProps & {
  digits: string;
  label: string;
  suffix?: string;
  dateTime?: string;
}) {
  const node = useChangeMotion<HTMLSpanElement>(
    digits.includes(":") ? undefined : label,
    "pop",
  );
  useImperativeHandle(ref, () => node.current as HTMLSpanElement, [node]);
  useCut(node);
  return (
    <span
      ref={node}
      role="img"
      aria-label={label}
      {...rest}
      className={`ui-segment nr-seg nr-seg--${size}${className ? ` ${className}` : ""}`}
      data-wide={digits.length > 4 || undefined}
      style={
        {
          ...style,
          gridTemplateColumns: `${ems(digits)}em auto`,
        } as CSSProperties
      }
    >
      {dateTime ? <time dateTime={dateTime}>{digits}</time> : digits}
      {suffix ? <small> {suffix}</small> : null}
    </span>
  );
}

/** The caller supplies the local clock reading and optionally the original instant. */
export function SegmentTime({
  time,
  period,
  dateTime,
  ...props
}: SegmentProps & {
  time: string;
  period?: "AM" | "PM";
  dateTime?: string;
}) {
  const [digits = time, suffix = period] = time.split(/\s+(?=[AP]M$)/);
  return (
    <Reading
      {...props}
      digits={digits}
      suffix={suffix}
      dateTime={dateTime}
      label={suffix ? `${digits} ${suffix}` : digits}
    />
  );
}

export function SegmentScore({
  home,
  away,
  ...props
}: SegmentProps & {
  home: number;
  away: number;
}) {
  return (
    <Reading
      {...props}
      digits={`${home}–${away}`}
      label={`${home} to ${away}`}
    />
  );
}
