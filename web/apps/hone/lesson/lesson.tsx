import { memo } from "react";
import { Button } from "../../../../packages/ui/src";
import type { SweaterColors } from "../../../../packages/ui/src/ice";
import type { Scene } from "../../../../src/training/motion";
import { leadOf } from "./geometry";
import {
  JerseyKey,
  markerNumber,
  readerOf,
  side,
  type Team,
  useJerseys,
} from "./jersey";

// Keep the toggle's name stable and include both visible voice commands.
export function SpeedButton({
  slow,
  speed,
  disabled,
  label = "Half speed",
}: {
  slow: boolean;
  speed: (half: boolean) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <Button
      variant="quiet"
      title={label}
      aria-label={`${label} · 1× to 0.5×`}
      aria-pressed={slow}
      disabled={disabled}
      onClick={() => speed(!slow)}
    >
      {slow ? "0.5×" : "1×"}
    </Button>
  );
}

/** Who is who on the ice. */
export const Legend = memo(function Legend({
  scene,
  colors,
}: {
  scene: Scene;
  colors?: Record<Team, SweaterColors>;
}) {
  const kit = useJerseys();
  const players = Object.keys(scene.tracks).filter((id) => id !== "p");
  const lead = leadOf(scene);
  const you = readerOf(scene, kit);
  // The reader first, then the others who have a number.
  const marker = you && scene.tracks[you] ? you : lead;
  const role = scene.role.replace(/^[A-Z0-9]+ [·-] /, "");
  const assigned = players.filter(
    (id) => id !== marker && markerNumber(scene, id, kit),
  );
  function group(opponent: boolean) {
    const ids = players.filter(
      (id) =>
        id !== marker &&
        !assigned.includes(id) &&
        id.startsWith("-") === opponent,
    );
    if (!ids.length) return null;
    const single = ids.length === 1 ? ids[0]?.replace(/^-/, "") : undefined;
    const kind = opponent ? "opponent" : "teammate";
    const label = opponent
      ? "Opponent"
      : single === "G"
        ? "Goalie"
        : "Teammate";
    return (
      <span>
        <JerseyKey
          colors={colors?.[kind]}
          team={kind}
          letter={single}
          goalie={single === "G"}
        />
        {single ? label : `${label}s`}
        {!single && (
          <span className="sr-only">
            {" "}
            {ids.map((id) => id.replace(/^-/, "")).join(", ")}
          </span>
        )}
      </span>
    );
  }
  return (
    <div className="hone-legend">
      {[...(marker ? [marker] : []), ...assigned].map((id) => {
        const number = markerNumber(scene, id, kit);
        const team = side(scene, id, kit);
        const label = id === lead ? role : id === "G" ? "Goalie" : "Teammate";
        return (
          <span key={id}>
            <JerseyKey
              team={team}
              colors={colors?.[team]}
              letter={id}
              number={number}
              goalie={id === "G"}
            />
            {number && <span className="sr-only">Number {number} · </span>}
            {id === you ? "You · " : number && `${id} · `}
            {label}
          </span>
        );
      })}
      {scene.tracks.p && (
        <span>
          <i data-kind="puck" />
          Puck
        </span>
      )}
      {group(false)}
      {group(true)}
      {scene.facing && (
        <span>
          <i data-kind="facing" />
          Facing
        </span>
      )}
    </div>
  );
});
