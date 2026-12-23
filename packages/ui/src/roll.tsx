import { useLayoutEffect, useRef, useState } from "react";
import { move } from "./motion.js";

const amount = (text: string) => Number.parseFloat(text.replace(":", "."));

/** A number or a time whose digits turn when it changes: up when it grows,
 * down when it falls. Assistive technology reads only the new value. */
export function Roll({ value }: { value: string | number }) {
  const text = String(value);
  const [shown, setShown] = useState({ now: text, was: "" });
  if (shown.now !== text) setShown({ now: text, was: shown.now });
  const cells = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const { now, was } = shown;
    if (!was || !cells.current) return;
    const way = amount(now) < amount(was) ? -105 : 105;
    const turning = [...cells.current.children]
      .filter((cell) => cell.children.length > 1)
      .reverse();
    const motions = turning.flatMap(({ children: [fresh, old] }, index) => {
      if (!fresh || !old) return [];
      const how = { spring: "digit", delay: index * 50 } as const;
      return [
        move(
          fresh,
          { translate: "0 0" },
          { from: { translate: `0 ${way}%` }, ...how },
        ),
        // From its place, also when the turn before this one was cut short.
        move(
          old,
          { translate: `0 ${-way}%` },
          { from: { translate: "0 0" }, ...how },
        ),
      ];
    });
    let current = true;
    void Promise.all(motions.map(({ finished }) => finished)).then(() => {
      if (current) setShown({ now, was: "" });
    });
    return () => {
      current = false;
      for (const motion of motions) motion.stop();
    };
  }, [shown]);

  const digits = [...shown.now];
  const before = [...shown.was];
  return (
    <span className="ui-roll" data-rolling={shown.was ? "" : undefined}>
      <span className="sr-only">{text}</span>
      <span className="ui-roll__cells" ref={cells} aria-hidden="true">
        {digits.map((digit, index) => {
          // Counted from the end, so that 9:55 and 10:05 share their minutes.
          const place = digits.length - index;
          const old = before[before.length - place];
          return (
            <span className="ui-roll__cell" key={place}>
              <span className="ui-roll__digit">{digit}</span>
              {old !== undefined && old !== digit && (
                <span className="ui-roll__digit ui-roll__digit--was">
                  {old}
                </span>
              )}
            </span>
          );
        })}
      </span>
    </span>
  );
}
