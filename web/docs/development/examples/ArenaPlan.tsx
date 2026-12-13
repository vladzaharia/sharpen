import { type MapPlace, VenueMap } from "@sharpen/ui";
import { useState } from "react";

const places: MapPlace[] = [
  {
    id: "entry",
    label: "Players’ entrance",
    detail: "West doors",
    x: 11,
    y: 66,
  },
  {
    id: "bench",
    label: "Skate counter",
    detail: "Across from rental return",
    x: 37,
    y: 29,
  },
  {
    id: "room",
    label: "Locker room 4",
    detail: "First door after the turn",
    x: 65,
    y: 68,
  },
  {
    id: "rink",
    label: "North rink",
    detail: "Gate beside the home bench",
    x: 84,
    y: 30,
  },
];

export default function ArenaPlan() {
  const [stop, choose] = useState("room");
  return (
    <VenueMap
      label="Rink access"
      places={places}
      value={stop}
      onValueChange={choose}
    >
      <svg viewBox="0 0 400 250" fill="none" aria-hidden>
        <g fill="var(--raised)" stroke="var(--ice-line)" strokeWidth="2">
          <rect x="18" y="16" width="65" height="97" rx="6" />
          <rect x="96" y="16" width="109" height="62" rx="6" />
          <rect x="233" y="16" width="149" height="105" rx="40" />
          <rect x="236" y="158" width="46" height="76" rx="6" />
          <rect x="288" y="158" width="44" height="76" rx="6" />
          <rect x="338" y="158" width="44" height="76" rx="6" />
          <path d="M307.5 16v105M275 16v105M340 16v105" />
          <circle cx="307.5" cy="68" r="16" />
          <path d="M18 194h164v40H18z" />
        </g>
        <path
          d="M0 165h147v-57h71v30h118V75M147 108V72M260 138v32"
          stroke="var(--muted)"
          strokeWidth="3"
          strokeDasharray="6 6"
        />
      </svg>
    </VenueMap>
  );
}
