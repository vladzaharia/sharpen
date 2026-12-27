import { ICE } from "./ice.js";

/** A sheet in feet: its size, and how far along it its lines stand. */
export type Sheet = {
  length: number;
  width: number;
  goals: readonly [number, number];
  blue: readonly [number, number];
};
const usual: Sheet = {
  length: 200,
  width: 85,
  goals: [11, 189],
  blue: [74.5, 125.5],
};

/** How far in from the boards a line ends, where their corner turns in. */
const corner = (x: number, length: number) => {
  const far = Math.max(0, 28 - Math.min(x, length - x));
  return 28 - Math.sqrt(28 ** 2 - far ** 2);
};

/** The five lines across a sheet, the same on every drawn ice: two solid blue
 * ones, a red one with white blocks in it, and the thin red goal lines. Paint
 * that is no ice puts a light edge around them. A night sheet lights them with
 * `--rink-red` and `--rink-blue`. The sheet is 200 by 85 feet where none is
 * given. */
export function RinkLines({
  px,
  edged,
  sheet = usual,
}: {
  px: number;
  edged?: boolean;
  sheet?: Sheet;
}) {
  const { length, width } = sheet;
  const across = (x: number, end = 0) => `M${x} ${end}V${width - end}`;
  const goals = sheet.goals.map((x) => across(x, corner(x, length))).join("");
  const blues = sheet.blue.map((x) => across(x)).join("");
  const middle = length / 2;
  const wide = Math.max(1, px * 5);
  const thin = Math.max(0.35, px * 2);
  const edge = edged ? px * 3 : 0;
  const red = `var(--rink-red, ${ICE.red})`;
  return (
    <g fill="none" strokeLinecap="butt" data-rink-lines="">
      {edged && (
        <g stroke={ICE.sheet}>
          <path d={blues + across(middle)} strokeWidth={wide + edge} />
          <path d={goals} strokeWidth={thin + edge} />
        </g>
      )}
      <path
        d={blues}
        stroke={`var(--rink-blue, ${ICE.blue})`}
        strokeWidth={wide}
      />
      <path d={across(middle)} stroke={red} strokeWidth={wide} />
      <path
        d={across(middle, 1)}
        stroke={ICE.sheet}
        strokeWidth={wide * 0.5}
        strokeDasharray={`${wide * 1.6} ${wide * 1.6}`}
      />
      <path d={goals} stroke={red} strokeWidth={thin} />
    </g>
  );
}
