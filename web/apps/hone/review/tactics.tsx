import { Button } from "../../../../packages/ui/src";
import type { Metric } from "../../../../src/team/coaching/topics";
import { DrillPreview } from "../lesson/preview";
import { drillFor } from "../training-choice";
import type { Surface } from "./model";
import styles from "./scouting.css?url";

export function ScoutStyles() {
  return styles ? (
    <link rel="stylesheet" href={styles} precedence="hone-scouting" />
  ) : null;
}

export function DrillLink({
  surface,
  metric,
  goalie = false,
  target = false,
}: {
  surface: Surface;
  metric: Metric;
  goalie?: boolean;
  target?: boolean;
}) {
  const drill = drillFor(metric, goalie);
  if (!drill) return null;
  const { i, x, detail } = drill;
  return (
    <>
      <Button
        variant="quiet"
        className="hs-drill"
        onClick={() => surface.practice(i, detail)}
      >
        <DrillPreview x={x} />
        <span>
          {x.title}
          <span className="hr-meta">
            {x.players} · {x.minutes} min
          </span>
        </span>
      </Button>
      {target && (
        <p>
          <strong>Target</strong> · {x.target}
        </p>
      )}
    </>
  );
}
