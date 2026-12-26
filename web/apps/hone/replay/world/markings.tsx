// The rink's markings that the night map (ice-map.tsx) and the view from above
// both draw, in feet on a 200 by 85 sheet. Each paints them its own way.

/** The crease of the left end. */
export const crease = "M11 38.5H15.5Q17.2 39.8 17.2 42.5T15.5 46.5H11Z";

/** The left end's faceoff circles, with their dots, hashes and the dot by the
 * blue line. `dot`: the dots' fill, when no style sheet gives it. */
export function Spots({ dot }: { dot?: string }) {
  return [20.5, 64.5].map((y) => (
    <g key={y} transform={`translate(31 ${y})`}>
      <circle r={15} />
      <circle r={1} fill={dot} />
      <circle cx={49} r={1} fill={dot} />
      <path d="M-2-14.87v-2M2-14.87v-2M-2 14.87v2M2 14.87v2M-6-1.5h4v-3M6-1.5h-4v-3M-6 1.5h4v3M6 1.5h-4v3" />
    </g>
  ));
}
