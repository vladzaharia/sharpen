import { Check, Plus } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { InFlight } from "../../../packages/ui/src";
import type { Activity } from "../../../src/training/practice";
import { DrillStill } from "./film";
import type { DrillChoice } from "./practice/session";

/** A session as one strip of ice, cut where a drill ends: each piece is as
 * wide as its drill is long. */
export function Strip({
  drills,
  open,
  film,
  near,
}: {
  drills: DrillChoice[];
  open?: (drill: DrillChoice) => void;
  /** A piece of film, ahead of the drills. */
  film?: ReactNode;
  /** Drawn large: only the first two pieces, cut close to their marks. */
  near?: boolean;
}) {
  const shown = near ? drills.slice(0, film ? 1 : 2) : drills;
  return (
    <span
      className="hone-library__ice"
      data-near={near || undefined}
      aria-hidden={open ? undefined : true}
    >
      <span className="hone-library__ice-in">
        {film}
        {shown.map((drill, at) => {
          const style = { "--m": drill.x.minutes } as CSSProperties;
          const key = `${drill.i} ${at}`;
          return open ? (
            <button
              key={key}
              type="button"
              className="hone-library__cut"
              style={style}
              aria-label={`${drill.x.title}, ${drill.x.minutes} min`}
              onClick={() => open(drill)}
            >
              <DrillStill drill={drill.x} />
            </button>
          ) : (
            <span key={key} className="hone-library__cut" style={style}>
              <DrillStill drill={drill.x} />
            </span>
          );
        })}
      </span>
    </span>
  );
}

export function Cut({ drill }: { drill: Activity }) {
  return (
    <span className="hone-library__small">
      <DrillStill drill={drill} />
    </span>
  );
}

/** Puts a drill in the plan and takes it out again. */
export function AddDrill({
  name,
  on,
  going,
  disabled,
  press,
}: {
  name: string;
  on: boolean;
  going: boolean;
  disabled: boolean;
  press: () => void;
}) {
  return (
    <button
      type="button"
      className="hone-library__add"
      aria-label={`${name} in my plan`}
      aria-pressed={on}
      aria-busy={going || undefined}
      disabled={disabled}
      onClick={press}
    >
      {going ? (
        <InFlight>{null}</InFlight>
      ) : on ? (
        <Check aria-hidden />
      ) : (
        <Plus aria-hidden />
      )}
    </button>
  );
}
