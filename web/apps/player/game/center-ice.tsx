import { ICE } from "../../../../packages/ui/src/ice";

const BLOCKS = Array.from({ length: 14 }, (_, at) => at * 40 - 40);

/** Center ice before anybody skates out: the lines lean as the two teams' own
 * line does, and a puck came to rest beside its spot. */
export function CenterIce() {
  return (
    <svg
      className="stride-game-before__center"
      viewBox="-800 -240 1600 480"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <rect x="-800" y="-240" width="1600" height="480" fill={ICE.sheet} />
      <g transform="skewX(-5)">
        <path
          d="M-340 -240V240M340 -240V240"
          stroke={ICE.blue}
          strokeWidth="40"
        />
        <path d="M0 -240V240" stroke={ICE.red} strokeWidth="26" />
        {BLOCKS.map((at) => (
          <rect
            key={at}
            x="-6"
            y={at - 240}
            width="12"
            height="20"
            fill={ICE.sheet}
          />
        ))}
      </g>
      <circle r="150" fill="none" stroke={ICE.blue} strokeWidth="10" />
      <circle r="22" fill={ICE.blue} />
      <circle cx="96" cy="66" r="38" fill={ICE.ink} />
      <circle
        cx="96"
        cy="66"
        r="26"
        fill="none"
        stroke={ICE.net}
        strokeWidth="4"
      />
    </svg>
  );
}
