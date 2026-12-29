import { type CSSProperties, memo } from "react";
import { RinkLines } from "../../../../packages/ui/src/rink-lines";
import { clamp } from "./geometry";

/** The sheet itself. */
export const iceColor = "#e6f2f7";
/** The sheet's color for a stylesheet that carries it on past the boards. */
export const iceStyle = { "--hone-ice": iceColor } as CSSProperties;
const red = "#c96070";
const blue = "#4485c3";
const crease = "#88c9ee";
/** The same light ice for a drawing that takes its colors from the page. */
export const lightIce = {
  "--sheet": iceColor,
  "--mark": "#04182e",
  "--route": "#006c7a",
  "--rink-red": red,
  "--rink-blue": blue,
  "--crease": crease,
} as CSSProperties;

function EndZone({ width, mini }: { width: number; mini: boolean }) {
  const unit = width / 500;
  const seam = clamp(unit * 2.35, 0.2, 0.75);
  return (
    <g stroke={red} fill="none">
      {[20.5, 64.5].map((y) => (
        <g key={y} transform={`translate(31 ${y})`}>
          <circle r={15} />
          {!mini && (
            <>
              <path d="M-2-14.87v-2M2-14.87v-2M-2 14.87v2M2 14.87v2M-6-1.5h4v-3M6-1.5h-4v-3M-6 1.5h4v3M6 1.5h-4v3" />
              {/* An open spot: a full one reads as a puck. */}
              <circle r={1} />
              <circle cx={49} r={1} />
            </>
          )}
        </g>
      ))}
      <path
        d="M11 38.5H15.5Q17.2 39.8 17.2 42.5T15.5 46.5H11Z"
        fill={crease}
        stroke="#ca4357"
        strokeWidth={Math.max(unit * 1.75, 0.15)}
      />
      <path
        d="M11 39.5H9.1Q7.4 39.5 7.4 41.3V43.7Q7.4 45.5 9.1 45.5H11Z"
        fill="#627a8c"
        stroke="#ad2138"
        strokeWidth={seam}
      />
      {!mini && (
        <path
          d="M7.7 40.5h2.9M7.7 41.5h2.9M7.7 42.5h2.9M7.7 43.5h2.9M7.7 44.5h2.9M8.6 40v5M9.7 40v5"
          stroke="#f8ffff"
          strokeWidth={0.24}
        />
      )}
      <path d="M11 39.5V45.5" stroke="#cf243a" strokeWidth={seam} />
      <g fill="#b30d27" stroke="none">
        <circle cx={11} cy={39.5} r={0.42} />
        <circle cx={11} cy={45.5} r={0.42} />
      </g>
    </g>
  );
}

// The inside edge is always at the real playing boundary. Draw the yellow
// kick plate, dasher, top rail and glass uprights outside it, never on a crop.
function Boards({ unit, mini }: { unit: number; mini: boolean }) {
  const size = clamp(unit * (mini ? 2.1 : 1), 0.067, 0.32);
  const edge = (
    offset: number,
    fill: string,
    stroke: string,
    thickness: number,
    dashes?: string,
  ) => {
    const w = offset * size;
    return (
      <rect
        x={-w}
        y={-w}
        width={200 + 2 * w}
        height={85 + 2 * w}
        rx={28 + w}
        fill={fill}
        stroke={stroke}
        strokeWidth={size * thickness}
        strokeDasharray={dashes}
      />
    );
  };
  return (
    <g strokeLinecap="butt">
      {edge(14, "#acc4d2", "#537083", 2)}
      {!mini &&
        edge(
          11,
          "none",
          "#58798e",
          7,
          `${size * 1.8} ${clamp(unit * 42, 2.8, 6)}`,
        )}
      {edge(7.5, "#fff", "#263f54", 2.7)}
      {edge(1.5, "none", "#ffbf22", 3.4)}
    </g>
  );
}

export const Ice = memo(function Ice({
  width,
  mini = false,
}: {
  width: number;
  mini?: boolean;
}) {
  const unit = width / 500;
  return (
    <g
      strokeWidth={clamp(unit * (mini ? 4 : 1.55), 0.1, 0.59)}
      strokeLinejoin="round"
    >
      <Boards unit={unit} mini={mini} />
      <rect width={200} height={85} rx={28} fill={iceColor} />
      <circle cx={100} cy={42.5} r={15} stroke={blue} fill="none" />
      <RinkLines px={unit * (mini ? 1.6 : 1)} />
      <EndZone width={width} mini={mini} />
      <g transform="translate(200 0) scale(-1 1)">
        <EndZone width={width} mini={mini} />
      </g>
    </g>
  );
});
