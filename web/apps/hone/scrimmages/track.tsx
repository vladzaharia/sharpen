import type { CSSProperties } from "react";
import type {
  Scrimmage,
  ScrimmageSkater,
} from "../../../../src/team/coaching/scrimmage-types";
import { filmClock } from "../../../../src/team/film-facts";
import { type Goal, lengthOf, shiftsOf, stepsOf } from "./hour-model";

/** A skater's shifts on the clock of the evening. */
export function Track({
  session,
  skater,
}: {
  session: Scrimmage;
  skater: ScrimmageSkater;
}) {
  const length = lengthOf(session);
  const shifts = shiftsOf(session, skater);
  if (!shifts.length) return null;
  return (
    <span className="hone-scrim__track">
      <span className="sr-only">
        {shifts
          .map(({ from, to }) => `${filmClock(from)}–${filmClock(to)}`)
          .join(", ")}
      </span>
      {shifts.map(({ index, from, to }) => (
        <i
          key={index}
          style={
            {
              "--at": from / length,
              "--wide": (to - from) / length,
            } as CSSProperties
          }
        />
      ))}
    </span>
  );
}

/** The lead of a whole evening at the size of a stamp. */
export function Lead({ goals, length }: { goals: Goal[]; length: number }) {
  const { even, steps } = stepsOf(goals, length);
  const y = (value: number) => 2 + value * 20;
  return (
    <svg className="hone-scrim__lead" viewBox="0 0 74 24" aria-hidden="true">
      {steps.map(
        ({ lead, from, to, y: at }) =>
          lead !== 0 && (
            <rect
              key={from}
              data-lead={lead > 0 ? "ours" : "theirs"}
              x={from * 74}
              width={(to - from) * 74}
              y={Math.min(y(at), y(even))}
              height={Math.abs(y(at) - y(even))}
            />
          ),
      )}
      <path d={`M0 ${y(even)}H74`} />
    </svg>
  );
}
