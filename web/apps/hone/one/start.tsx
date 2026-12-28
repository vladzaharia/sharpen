import { Check, Play, TrafficCone } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../../../packages/ui/src";
import type { Activity } from "../../../../src/training/practice";
import { FilmStyles } from "../film/styles";
import css from "./start.css?url";

const SIGN = {
  "Start drill": Play,
  "Practice from film": TrafficCone,
} as const;

/** The one large button of a page: it starts the clock at once, with the
 * minutes of the drill at its end. What follows it is smaller, in a pair. */
export function Start({
  drill: { minutes },
  label = "Start drill",
  working,
  disabled,
  onStart,
  done,
  children,
}: {
  drill: Pick<Activity, "minutes">;
  label?: keyof typeof SIGN;
  working?: boolean;
  disabled?: boolean;
  onStart: () => void;
  /** Says that it is done, without the clock. */
  done?: { on?: boolean; working?: boolean; disabled?: boolean; press(): void };
  /** A second button beside Done: the exercise away from the ice. */
  children?: ReactNode;
}) {
  const Sign = SIGN[label];
  return (
    <div className="hone-start">
      <FilmStyles href={css} />
      <Button
        variant="ink"
        size="big"
        wide
        className="hone-start__go"
        working={working}
        disabled={disabled}
        onClick={onStart}
      >
        <Sign aria-hidden data-full={Sign === Play ? "" : undefined} />
        <span className="hone-start__words">{label}</span>{" "}
        <span className="hone-start__min">{minutes} min</span>
      </Button>
      {(done || children) && (
        <div className="hone-start__more">
          {children}
          {done && (
            <Button
              wide
              aria-pressed={!!done.on}
              working={done.working}
              disabled={done.disabled}
              onClick={done.press}
            >
              <Check aria-hidden /> Done
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
