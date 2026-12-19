import { memo } from "react";
import { clamp } from "./geometry";

const red = "#a45b67";
const blue = "#4688bc";
const boardsAtGoal = 28 - Math.sqrt(28 ** 2 - (28 - 11) ** 2);

function EndZone({ width }: { width: number }) {
  return (
    <g stroke={red} fill="none">
      <path d="M74.5 0V85" stroke={blue} strokeWidth={1} />
      <path d="M11 36.5a6 6 0 0 1 0 12Z" fill="#24577a" stroke="#dd7b84" />
      <path d={`M11 ${boardsAtGoal}V${85 - boardsAtGoal}`} />
      {[20.5, 64.5].map((y) => (
        <g key={y} transform={`translate(31 ${y})`}>
          <circle cx={49} r={1} fill={red} />
          <circle r={15} />
          <circle r={1} fill={red} />
          <path d="M-2-14.87v-2M2-14.87v-2M-2 14.87v2M2 14.87v2M-6-1.5h4v-3M6-1.5h-4v-3M-6 1.5h4v3M6 1.5h-4v3" />
        </g>
      ))}
      <path
        d="M11 39.5H8.7Q7.5 39.5 7.5 41V44Q7.5 45.5 8.7 45.5H11Z"
        fill="#0d1a21"
        stroke="#ec8690"
        strokeWidth={clamp(width / 260, 0.22, 0.6)}
      />
      {width < 100 && (
        <path
          d="M7.8 40.5h2.8M7.8 41.5h2.8M7.8 42.5h2.8M7.8 43.5h2.8M7.8 44.5h2.8M8.6 40v5M9.6 40v5"
          stroke="#6d777e"
          strokeWidth={0.12}
        />
      )}
      <g fill="#ffadb2" stroke="none">
        <circle cx={11} cy={39.5} r={0.38} />
        <circle cx={11} cy={45.5} r={0.38} />
      </g>
    </g>
  );
}

// Rink markings stay mounted as skaters and the puck move.
export const Ice = memo(function Ice({ width }: { width: number }) {
  return (
    <g strokeWidth={clamp(width / 540, 0.08, 0.39)}>
      <rect width={200} height={85} rx={28} fill="#192d38" />
      <path d="M100 0V85" stroke={red} strokeWidth={1} />
      <circle cx={100} cy={42.5} r={15} stroke={blue} fill="none" />
      <circle cx={100} cy={42.5} r={0.5} fill={blue} />
      <EndZone width={width} />
      <g transform="translate(200 0) scale(-1 1)">
        <EndZone width={width} />
      </g>
      <rect
        width={200}
        height={85}
        rx={28}
        stroke="#8ba6b3"
        fill="none"
        strokeWidth={clamp(width / 192, 0.14, 0.83)}
      />
    </g>
  );
});
