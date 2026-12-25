import type { ReactNode } from "react";
import { Poster } from "../packages/ui/src";
import { SkateArt } from "./apps/player/skates/skate-art";

/** The closed page: the fact, the skate greyed out and one way on. Grind's stands on steel, Front Office's is calm. */
export function SharpeningOff({
  calm = false,
  action,
}: {
  calm?: boolean;
  action: ReactNode;
}) {
  return (
    <div
      className="sharpening-off"
      data-calm={calm || undefined}
      data-paint={calm ? undefined : "steel"}
    >
      <Poster lines={["Sharpening", "is off"]} cap={calm ? 0.14 : 0.2} />
      <div className="sharpening-off__art">
        <SkateArt bare />
      </div>
      <div className="sharpening-off__action">{action}</div>
    </div>
  );
}
