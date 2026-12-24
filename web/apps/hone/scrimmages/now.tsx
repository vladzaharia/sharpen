import { ChevronLeft, ChevronRight, Play } from "lucide-react";
import type { ReactNode } from "react";
import { Button, Climb, IconButton } from "../../../../packages/ui/src";
import { type Playhead, useFilmValue } from "../film";
import { replayClock } from "../replay/clock";
import {
  type Goal,
  goalAt,
  type Shift,
  scoreAt,
  shiftAt,
  stopsOf,
} from "./hour-model";

/** The jerseys that were read when a goal went in. Any of them can be opened. */
function OnIce({
  goal,
  viewer,
  known,
  choose,
  busy,
}: {
  goal: Goal;
  viewer?: number;
  known: ReadonlySet<number>;
  choose(number: number): void;
  busy: boolean;
}) {
  const jerseys = goal.onIce ?? [];
  const missing = goal.unmatched ?? 0;
  if (!jerseys.length && missing <= 0) return null;
  return (
    // biome-ignore lint/a11y/useSemanticElements: these are not form fields
    <div className="hone-scrim__on" role="group" aria-label="On the ice">
      {jerseys.map((number) => (
        <button
          key={number}
          type="button"
          disabled={busy || !known.has(number)}
          aria-label={`#${number}${number === viewer ? ", you" : ""}`}
          data-me={number === viewer ? "" : undefined}
          onClick={() => choose(number)}
        >
          <b>{number}</b>
        </button>
      ))}
      {missing > 0 && <span>{missing} not found</span>}
    </div>
  );
}

/** What the film stands at, and the way to the next one. */
export function Now({
  film,
  goals,
  shifts,
  who,
  number,
  viewer,
  known,
  choose,
  busy,
  watch,
  children,
}: {
  film: Playhead;
  goals: Goal[];
  /** Those of the open jersey. */
  shifts: Shift[];
  who?: string;
  number?: number;
  viewer?: number;
  known: ReadonlySet<number>;
  choose(number: number): void;
  busy: boolean;
  watch(at: number, shift?: number): void;
  children?: ReactNode;
}) {
  const seconds = useFilmValue(film, (state) => Math.floor(state.seconds));
  const goal = goalAt(goals, seconds);
  const shift = shiftAt(shifts, seconds);
  const during =
    shift &&
    number !== undefined &&
    goals.findLast(
      ({ at, onIce }) =>
        at >= shift.from && at < shift.to && (!onIce || onIce.includes(number)),
    );
  const stops = stopsOf(goals, shifts);
  const before = stops.findLast((stop) => stop < seconds);
  const after = stops.find((stop) => stop > seconds);
  const kind = shifts.length ? "shift" : "goal";
  const name = shift
    ? `Shift ${shift.index + 1} of ${shifts.length}`
    : goal
      ? `${goal.title}, ${goal.forTeam ? "ours" : goal.by}`
      : shifts.length
        ? "On the bench"
        : scoreAt(goals, seconds);
  return (
    <section className="hone-scrim__now" aria-label="At this time">
      <Climb as="h2">
        <span>{name}</span>
        <small>
          {shift
            ? replayClock(shift.to - shift.from)
            : replayClock(goal?.at ?? seconds)}
        </small>
      </Climb>
      {stops.length > 0 && (
        <div className="hone-scrim__step">
          <IconButton
            label={`Previous ${kind}`}
            variant="quiet"
            disabled={busy || before === undefined}
            onClick={() => before !== undefined && film.seek(before)}
          >
            <ChevronLeft size={26} aria-hidden />
          </IconButton>
          <IconButton
            label={`Next ${kind}`}
            variant="quiet"
            disabled={busy || after === undefined}
            onClick={() => after !== undefined && film.seek(after)}
          >
            <ChevronRight size={26} aria-hidden />
          </IconButton>
        </div>
      )}
      <div className="hone-scrim__go">
        <Button
          variant="primary"
          size="big"
          disabled={busy}
          onClick={() => {
            film.pause();
            watch(seconds, seconds ? shift?.index : undefined);
          }}
        >
          <Play size={20} aria-hidden /> Watch replay
        </Button>
        {children}
      </div>
      {goals.length > 0 && (
        <div className="hone-scrim__also">
          {goal && (
            <OnIce
              goal={goal}
              viewer={viewer}
              known={known}
              choose={choose}
              busy={busy}
            />
          )}
          {during && !goal && (
            <p>
              {who} {who === "You" ? "were" : "was"} on when{" "}
              {during.forTeam ? "we" : during.by} made it {during.title}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
