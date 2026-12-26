import { type CSSProperties, useEffect, useRef } from "react";
import { move, useMotion } from "../../../packages/ui/src";
import floor from "../../shell/floor.css?url";
import { rinkInks } from "../../shell/inks";
import { Styles } from "../../shell/styles";
import css from "./bench.css?url";

const STICKS = [62, 106, 150, 194] as const;
const BOTTLES = [254, 278, 302] as const;

/** The players' bench from the ice, with nobody on it: sticks in the rack, bottles on the
 * boards. The last bottle rocks once and stands. */
export function Bench() {
  const bottle = useRef<SVGGElement>(null);
  const { still } = useMotion();
  // biome-ignore lint/correctness/useExhaustiveDependencies: it rocks once, when the bench comes up
  useEffect(() => {
    if (still || !bottle.current) return;
    const run = move(
      bottle.current,
      { rotate: "0deg" },
      { from: { rotate: "16deg" }, ms: 900 },
    );
    return () => run.stop();
  }, []);
  return (
    <>
      <Styles href={floor} />
      <Styles href={css} />
      <div
        className="shell-floor calendar-bench"
        style={rinkInks as CSSProperties}
        aria-hidden="true"
      >
        <svg
          aria-hidden="true"
          viewBox="0 -30 390 200"
          preserveAspectRatio="xMidYMax meet"
        >
          <path data-part="wall" d="M-900-600H1300V110H-900Z" />
          <path
            data-part="glass"
            d="M-900-600H48V90H-900ZM342-600H1300V90H342Z"
          />
          <path data-part="post" d="M44-600h8V90h-8ZM338-600h8V90h-8Z" />
          {STICKS.map((x) => (
            <g key={x} transform={`translate(${x} 30) rotate(7 0 90)`}>
              <path data-part="shaft" d="M0 120V30" />
              <path
                data-part="blade"
                transform="scale(0.76 1)"
                d="M-5 34 -3 8C-2 1 5-1 12-2L34-5C40-5 41 5 35 7L14 12C9 13 6 16 5 22V34Z"
              />
              <path data-part="tape" d="M0 52V40" />
            </g>
          ))}
          {BOTTLES.map((x, at) => (
            <g
              key={x}
              ref={at === BOTTLES.length - 1 ? bottle : undefined}
              style={{ transformBox: "fill-box", transformOrigin: "50% 100%" }}
            >
              <path data-part="bottle" d={`M${x - 7} 92V64q0-6 7-6t7 6V92Z`} />
              <path data-part="lid" d={`M${x - 6} 60h12l-3-8h-2v-7h-2v7h-2Z`} />
            </g>
          ))}
          <path data-part="boards" d="M-900 96H1300V146H-900Z" />
          <path data-part="cap" d="M-900 88H1300V97H-900Z" />
          <path
            data-part="seam"
            d="M-246 97V146M-99 97V146M48 97V146M195 97V146M342 97V146M489 97V146M636 97V146"
          />
          <path data-part="kick" d="M-900 142H1300V156H-900Z" />
          <path data-part="snow" d="M-900 156H1300V400H-900Z" />
        </svg>
      </div>
    </>
  );
}
