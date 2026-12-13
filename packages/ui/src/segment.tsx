import {
  type ComponentProps,
  useImperativeHandle,
  useLayoutEffect,
} from "react";
import { clockFeature } from "./clock-feature.js";
import { useChangeMotion } from "./motion.js";

export type SegmentSize = "hero" | "compact";
type SegmentProps = Omit<
  ComponentProps<"span">,
  "children" | "role" | "dangerouslySetInnerHTML"
> & {
  size?: SegmentSize;
};

/** One selectable run. In an 18-unit em each digit occupies 11, the colon
 * 5 and the score dash 9. Reserve the advance even before the font arrives. */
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
  const clock = digits.includes(":");
  const units = (digits.length - 1) * 11 + (clock ? 5 : 9);
  const node = useChangeMotion<HTMLSpanElement>(
    clock ? undefined : label,
    "pop",
  );
  useImperativeHandle(ref, () => node.current as HTMLSpanElement, [node]);

  // The apps seed this before paint. Standalone consumers also share one
  // choice, even across portals, remounts and Strict Mode's second setup.
  useLayoutEffect(() => {
    const root = node.current?.ownerDocument.documentElement;
    if (root && !root.style.getPropertyValue("--clock-feature"))
      root.style.setProperty("--clock-feature", clockFeature(Math.random()));
  }, [node]);

  return (
    <span
      ref={node}
      role="img"
      aria-label={label}
      {...rest}
      className={`nr-seg nr-seg--${size}${className ? ` ${className}` : ""}`}
      data-wide={digits.length > 4 || undefined}
      style={{ ...style, gridTemplateColumns: `${units / 18}em auto` }}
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
