import { type ReactNode, useLayoutEffect, useRef } from "react";
import { move } from "./motion.js";
import { durations } from "./tokens.js";

/** A value and the one it replaced. The old one is struck out while you look,
 * and stands struck out when it already was. */
export function WasNow({ was, now }: { was?: ReactNode; now: ReactNode }) {
  const line = useRef<HTMLSpanElement>(null);
  const fresh = useRef<HTMLModElement>(null);
  const changed = was !== undefined && was !== null;
  const before = useRef(changed);
  useLayoutEffect(() => {
    const struck = before.current;
    before.current = changed;
    if (struck || !changed || !line.current || !fresh.current) return;
    const motions = [
      move(
        line.current,
        { scale: "1 1" },
        { from: { scale: "0 1" }, ms: durations.digits },
      ),
      move(
        fresh.current,
        { translate: "0 0", opacity: 1 },
        {
          from: { translate: "-14px 0", opacity: 0 },
          ms: durations.digits,
          delay: 160,
        },
      ),
    ];
    return () => {
      for (const motion of motions) motion.stop();
    };
  }, [changed]);
  return (
    <span className="ui-was-now">
      {changed ? (
        <>
          <del className="ui-was-now__was">
            {was}
            <span className="ui-was-now__line">
              <span className="ui-was-now__stroke" ref={line} />
            </span>
          </del>{" "}
          <ins className="ui-was-now__now" ref={fresh}>
            {now}
          </ins>
        </>
      ) : (
        now
      )}
    </span>
  );
}
