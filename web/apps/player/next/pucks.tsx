import { type CSSProperties, useEffect, useRef } from "react";
import { move, useMotion } from "../../../../packages/ui/src";
import floor from "../../../shell/floor.css?url";
import { rinkInks } from "../../../shell/inks";
import { Styles } from "../../../shell/styles";
import styles from "./pucks.css?url";

/** A stick left on the blue line, and the pucks somebody has yet to shoot. The last one slides
 * in and stops at the blade. */
export function Pucks() {
  const puck = useRef<SVGGElement>(null);
  const { still } = useMotion();
  // biome-ignore lint/correctness/useExhaustiveDependencies: it slides once, when the ice comes up
  useEffect(() => {
    if (still || !puck.current) return;
    const run = move(
      puck.current,
      { translate: "0px 0px" },
      { from: { translate: "-420px 26px" }, ms: 760 },
    );
    return () => run.stop();
  }, []);
  return (
    <>
      <Styles href={floor} />
      <Styles href={styles} />
      <div
        className="shell-floor stride-pucks"
        style={rinkInks as CSSProperties}
        aria-hidden="true"
      >
        <div />
        <svg
          aria-hidden="true"
          viewBox="0 0 390 230"
          preserveAspectRatio="xMinYMid slice"
          fill="none"
        >
          <path data-line="blue" d="M118 0V230" />
          <path data-line="red" d="M26 0V230" />
        </svg>
        <svg
          aria-hidden="true"
          data-stick
          viewBox="0 0 320 190"
          preserveAspectRatio="xMaxYMax"
        >
          <g data-shade>
            <path d="M112 150 1180-304" />
          </g>
          <path data-shaft d="M120 135.2 1180-316" />
          <path data-tape d="M250 80 306 56" />
          <path
            data-blade
            d="M121 127.5C107 133 104 150 78 152 56 153 36 149 20 143 11 141 6 153 14 157 34 168 58 173 84 171 116 169 118 147 127 139.5Z"
          />
          <path data-wrap d="M34 150l4 19M50 153l3 19M66 154l2 19" />
          <circle data-puck cx="206" cy="150" r="13" />
          <circle data-puck cx="244" cy="128" r="13" />
          <circle data-puck cx="250" cy="164" r="13" />
          <g ref={puck}>
            <circle data-puck cx="44" cy="124" r="13" />
          </g>
        </svg>
      </div>
    </>
  );
}
