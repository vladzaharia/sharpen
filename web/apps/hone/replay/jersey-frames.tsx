import { Button } from "../../../../packages/ui/src";
import {
  printKey,
  printLabel,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import {
  type ClipMarker,
  type JerseyPoints,
  sightingTimes,
  validJerseyPoints,
} from "../../../../src/team/coaching/topics";
import { sameExposure, stamp } from "./clock";
import styles from "./jersey-frames.css?url";
import type { Window } from "./timeline";

type Frames = {
  label: string;
  times: [number, number];
  points?: JerseyPoints;
};

/** A review may contain a jersey citation even when no tactic was diagrammed. */
export function jerseyFrames(
  print: ClipMarker["print"],
  spans: Window[],
): Frames | undefined {
  if (!print || !Array.isArray(print.seenAt) || print.seenAt.length !== 2)
    return;
  const { number, color, points, seenAt: times } = print;
  if (
    !Number.isInteger(number) ||
    number < 0 ||
    number > 99 ||
    (color !== undefined && !validColor(color)) ||
    !spans.some((span) => sightingTimes(span, times))
  )
    return;
  return {
    label: printLabel(printKey(number, color)),
    times,
    ...(validJerseyPoints(points) && { points }),
  };
}

export function JerseyFrames({
  frames,
  current,
  freeze,
}: {
  frames: Frames;
  current?: number;
  freeze: (seconds: number) => void;
}) {
  const digits = frames.times.every(Number.isInteger) ? 0 : 1;
  return (
    <>
      {styles && <link rel="stylesheet" href={styles} />}
      <fieldset className="rp-print" aria-label="Jersey frames">
        <span>Jersey {frames.label}</span>
        {frames.times.map((t) => {
          const at = stamp(t, digits);
          const selected = current !== undefined && sameExposure(current, t);
          return (
            <Button
              key={t}
              variant={selected ? "primary" : "secondary"}
              aria-label={`Show ${frames.label} at ${at}`}
              aria-current={selected ? "step" : undefined}
              onClick={() => freeze(t)}
            >
              {at}
            </Button>
          );
        })}
      </fieldset>
    </>
  );
}
