import { type CSSProperties, type ReactNode, useId } from "react";
import { ICE } from "./ice.js";

export type NetProps = {
  /** What is in the net: words, a clock, or a sweater for whoever stands there. */
  children: ReactNode;
  /** On the ice in front of it: one link, or words. Two parts stand at both ends. */
  ice?: ReactNode;
};

const colors = {
  "--ice-sheet": ICE.sheet,
  "--ice-shade": ICE.crease,
  "--ice-line": ICE.red,
  "--ice-ink": ICE.ink,
} as CSSProperties;

/** An empty net, seen from the blue line. It stands in the ice, runs to both
 * edges of its block and takes the height that is left. */
export function Net({ children, ice }: NetProps) {
  const mesh = useId();
  return (
    <div className="ui-net" style={colors}>
      <div className="ui-net__frame">
        <svg className="ui-net__mesh" aria-hidden="true">
          <defs>
            <pattern
              id={mesh}
              width="22"
              height="22"
              patternUnits="userSpaceOnUse"
            >
              <path d="M0 11 11 0 22 11 11 22Z" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill={`url(#${mesh})`} />
          <g>
            <line x1="0" y1="0" x2="8%" y2="14%" />
            <line x1="100%" y1="0" x2="92%" y2="14%" />
            <line x1="8%" y1="14%" x2="92%" y2="14%" />
            <line x1="8%" y1="14%" x2="5%" y2="100%" />
            <line x1="92%" y1="14%" x2="95%" y2="100%" />
          </g>
        </svg>
        <div className="ui-net__in">{children}</div>
      </div>
      {ice && <div className="ui-net__ice">{ice}</div>}
    </div>
  );
}
