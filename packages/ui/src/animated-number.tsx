import { type ReactNode, useLayoutEffect, useRef } from "react";
import { animateResult } from "./motion-preference.js";

/** Anchor digits at the decimal separator so adding a comma or a new
 * leading digit doesn't roll every place to its right. */
function places(parts: Intl.NumberFormatPart[]) {
  let power = parts.reduce(
    (count, part) =>
      part.type === "integer" ? count + Array.from(part.value).length : count,
    0,
  );
  const children: ReactNode[] = [];
  for (const part of parts) {
    if (part.type !== "integer" && part.type !== "fraction") {
      children.push(part.value);
      continue;
    }
    for (const digit of part.value) {
      power--;
      children.push(
        <span data-place={power} key={power}>
          {digit}
        </span>,
      );
    }
  }
  return children;
}

export function AnimatedNumber({
  value,
  locale = "en-US",
  options,
  motion = true,
  reserve,
  className = "",
}: {
  value: number;
  locale?: string;
  options?: Intl.NumberFormatOptions;
  motion?: boolean;
  reserve?: number;
  className?: string;
}) {
  const formatter = new Intl.NumberFormat(locale, options);
  const parts = formatter.formatToParts(value);
  const reading = parts.map((part) => part.value).join("");
  const root = useRef<HTMLSpanElement>(null);
  const previous = useRef<{
    reading: string;
    places: Map<string, string>;
  } | null>(null);
  useLayoutEffect(() => {
    if (previous.current?.reading === reading) return;
    const last = previous.current?.places;
    const next = new Map<string, string>();
    const running: Animation[] = [];
    for (const digit of root.current?.querySelectorAll<HTMLElement>(
      "[data-place]",
    ) ?? []) {
      const key = digit.dataset.place ?? "";
      const text = digit.textContent ?? "";
      next.set(key, text);
      if (motion && last && last.get(key) !== text) {
        const animation = animateResult(digit, "count");
        if (animation) running.push(animation);
      }
    }
    previous.current = { reading, places: next };
    return () => {
      for (const animation of running) animation.cancel();
    };
  }, [reading, motion]);
  return (
    <span dir="ltr" className={`ui-animated-number ${className}`}>
      <span className="sr-only">{reading}</span>
      {reserve !== undefined && (
        <span aria-hidden className="ui-number-reserve">
          {formatter.format(reserve)}
        </span>
      )}
      <span aria-hidden ref={root}>
        {places(parts)}
      </span>
    </span>
  );
}
