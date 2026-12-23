import { ICE } from "./ice.js";

const across = (x: number, end = 0) => `M${x} ${end}V${85 - end}`;
/** Where the corner of the boards meets the goal line. */
const corner = 28 - Math.sqrt(28 ** 2 - 17 ** 2);
const goals = `${across(11, corner)}${across(189, corner)}`;
const blues = `${across(74.5)}${across(125.5)}`;

/** The five lines across a sheet of 200 by 85 feet, the same on every drawn
 * ice: two solid blue ones, a red one with white blocks in it, and the thin
 * red goal lines. Paint that is no ice puts a light edge around them. A night
 * sheet lights them with `--rink-red` and `--rink-blue`. */
export function RinkLines({ px, edged }: { px: number; edged?: boolean }) {
  const wide = Math.max(1, px * 5);
  const thin = Math.max(0.35, px * 2);
  const edge = edged ? px * 3 : 0;
  const red = `var(--rink-red, ${ICE.red})`;
  return (
    <g fill="none" strokeLinecap="butt" data-rink-lines="">
      {edged && (
        <g stroke={ICE.sheet}>
          <path d={blues + across(100)} strokeWidth={wide + edge} />
          <path d={goals} strokeWidth={thin + edge} />
        </g>
      )}
      <path
        d={blues}
        stroke={`var(--rink-blue, ${ICE.blue})`}
        strokeWidth={wide}
      />
      <path d={across(100)} stroke={red} strokeWidth={wide} />
      <path
        d={across(100, 1)}
        stroke={ICE.sheet}
        strokeWidth={wide * 0.5}
        strokeDasharray={`${wide * 1.6} ${wide * 1.6}`}
      />
      <path d={goals} stroke={red} strokeWidth={thin} />
    </g>
  );
}
