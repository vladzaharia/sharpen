import { Check } from "lucide-react";
import type { CSSProperties } from "react";
import { ICE } from "../../../../packages/ui/src/ice";
import type { Activity } from "../../../../src/training/practice";
import { iceStyle } from "../lesson/ice";
import { DrillPreview } from "../lesson/preview";
import href from "./drills.css?url";
import { FilmStyles } from "./styles";

const sheet = { ...iceStyle, "--sheet": ICE.sheet } as CSSProperties;

/** A drill as it is drawn on the ice, standing still. `cut` gives it the shape
 * of a still from the film, for a row or a corner. */
export function DrillStill({ drill, cut }: { drill: Activity; cut?: boolean }) {
  return (
    <span
      className={`hone-drills__still${cut ? " hone-drills__still--cut" : ""}`}
      style={sheet}
      aria-hidden
    >
      <FilmStyles href={href} />
      <DrillPreview x={drill} />
    </span>
  );
}

export type DrillItem = {
  id: string;
  drill: Activity;
  name: string;
  /** "8 min". */
  note?: string;
  done?: boolean;
  /** An address opens the drill. Otherwise a press picks it. */
  to?: string;
};

/** Drills side by side on one slope. */
export function DrillRow({
  label,
  drills,
  current,
  across = 3,
  onPick,
}: {
  label: string;
  drills: readonly DrillItem[];
  current?: string;
  across?: number;
  onPick?(id: string): void;
}) {
  return (
    <div className="hone-drills">
      <FilmStyles href={href} />
      <ul
        className="hone-drills__row"
        aria-label={label}
        style={{ "--across": across } as CSSProperties}
      >
        {drills.map(({ id, drill, name, note, done, to }) => {
          const inner = (
            <>
              <DrillStill drill={drill} />
              <b className="hone-drills__name">{name}</b>
              {(done || note) && (
                <small>
                  {done && <Check size={16} strokeWidth={3.2} aria-hidden />}
                  {done ? "Done" : note}
                </small>
              )}
            </>
          );
          const is = id === current ? "true" : undefined;
          return (
            <li key={id}>
              {to ? (
                <a href={to} aria-current={is} onClick={() => onPick?.(id)}>
                  {inner}
                </a>
              ) : (
                <button
                  type="button"
                  aria-current={is}
                  onClick={() => onPick?.(id)}
                >
                  {inner}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
