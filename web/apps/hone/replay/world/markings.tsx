// The rink's markings that the night map (ice-map.tsx) and the view from above
// both draw, in feet. Each paints them its own way.

/** The crease of the left end, its goal line at 11 and its middle at 42.5. */
export const crease = "M11 38.5H15.5Q17.2 39.8 17.2 42.5T15.5 46.5H11Z";

/** A faceoff circle with its dot and hashes. `dot`: the dot's fill, when no
 * style sheet gives it. */
export function Circle({ x, y, dot }: { x: number; y: number; dot?: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <circle r={15} />
      <circle r={1} fill={dot} />
      <path d="M-2-14.87v-2M2-14.87v-2M-2 14.87v2M2 14.87v2M-6-1.5h4v-3M6-1.5h-4v-3M-6 1.5h4v3M6 1.5h-4v3" />
    </g>
  );
}

/** The left end of a sheet of 200 by 85: its circles and the dots by the blue
 * line. */
export function Spots() {
  return [20.5, 64.5].map((y) => (
    <g key={y}>
      <Circle x={31} y={y} />
      <circle cx={80} cy={y} r={1} />
    </g>
  ));
}
