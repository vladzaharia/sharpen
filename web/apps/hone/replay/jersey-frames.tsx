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

// A jersey number alone is never a map selection. Use a private, positioned
// citation on this very replay, and abstain if any personal readings disagree.
export function personalJersey(
  jumps: { moment?: Window & { scope: string; print?: ClipMarker["print"] } }[],
  catalog: ReadonlyMap<number, number[]>,
  hint?: number,
) {
  let candidate: number | undefined;
  let number = hint;
  let color: number | undefined;
  for (const { moment } of jumps) {
    if (moment?.scope !== "You" || !moment.print) continue;
    const p = moment.print;
    if (number !== undefined && number !== p.number) return;
    number = p.number;
    if (p.color === undefined) continue;
    const key = printKey(number, p.color);
    if (!validColor(p.color) || (color !== undefined && color !== p.color))
      return;
    color = p.color;
    if (jerseyFrames(p, [moment])?.points) candidate = key;
  }
  return candidate !== undefined && catalog.get(candidate)?.length
    ? candidate
    : undefined;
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
