import type { ReactNode } from "react";
import { Poster } from "../packages/ui/src";
import { SkateArt } from "./apps/player/skates/skate-art";

/** The closed page: the fact, the skate greyed out, and the way on at the foot. */
export function SharpeningOff({ actions }: { actions: ReactNode }) {
  return (
    <div className="sharpening-off">
      <Poster lines={["Sharpening", "is off"]} cap={0.27} />
      <div className="sharpening-off__art">
        <SkateArt bare />
      </div>
      <div className="sharpening-off__actions">{actions}</div>
    </div>
  );
}
