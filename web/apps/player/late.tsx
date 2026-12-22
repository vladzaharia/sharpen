import { useState } from "react";
import {
  Button,
  Foot,
  type LateMinutes,
  LatePick,
} from "../../../packages/ui/src";
import { DetailsPlace } from "../../shell/place";
import type { PlayerGameRow } from "./api";
import type { useAnswerer } from "./shared";

export const lateNow = (row: PlayerGameRow) => row.mine?.runningLate != null;

/** A press is the answer. The minutes stand in the place of the answer until Done. */
export function Late({
  answerer: { row, isBusy, runningLate, onTime },
  close,
}: {
  answerer: ReturnType<typeof useAnswerer>;
  close(): void;
}) {
  const [pressed, setPressed] = useState<LateMinutes | null>(null);
  const minutes = row.mine?.runningLate?.minutes ?? null;
  const busy = isBusy("running-late");
  return (
    <Foot>
      <LatePick
        value={lateNow(row) ? ((minutes ?? null) as LateMinutes | null) : 0}
        pending={busy ? pressed : null}
        onChange={(next) => {
          setPressed(next);
          void (next === 0 ? onTime() : runningLate(next));
        }}
      />
      <div className="stride-late">
        <p>Captains and Alternates see it</p>
        <Button variant="primary" onClick={close}>
          Done
        </Button>
      </div>
      {/* While the minutes are picked, nothing else is offered. */}
      <span hidden>
        <DetailsPlace />
      </span>
    </Foot>
  );
}
