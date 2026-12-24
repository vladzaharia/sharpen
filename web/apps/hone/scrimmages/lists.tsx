import { type CSSProperties, type ReactNode, useState } from "react";
import { Slab } from "../../../../packages/ui/src/slab";
import { filmClock } from "../../../../src/team/film-facts";
import { type Playhead, useFilmValue } from "../film";
import { replayClock } from "../replay/clock";
import { type Goal, goalAt, type Shift, shiftAt } from "./hour-model";

type Play = { film: Playhead; busy: boolean; play(at: number): void };

function Goals({
  goals,
  viewer,
  film,
  busy,
  play,
}: Play & { goals: Goal[]; viewer?: number }) {
  const on = useFilmValue(film, (state) => goalAt(goals, state.seconds)?.title);
  return (
    <ol className="hone-scrim__rows" data-kind="goals" aria-label="Goals">
      {goals.map((goal, i) => {
        const jerseys = goal.onIce ?? [];
        const missing = goal.unmatched ?? 0;
        return (
          <li key={goal.title} data-on={goal.title === on ? "" : undefined}>
            <span
              className="hone-scrim__tab"
              data-ours={goal.forTeam ? "" : undefined}
            >
              <b>{goal.title}</b>
            </span>
            <button
              type="button"
              aria-label={`Watch goal ${i + 1}`}
              aria-current={goal.title === on ? "true" : undefined}
              disabled={busy}
              onClick={() => play(goal.from)}
            >
              {filmClock(goal.at)}
            </button>
            <span className="hone-scrim__said">
              <span>{goal.by}</span>
              {(jerseys.length > 0 || missing > 0) && (
                <small>
                  On the ice ·{" "}
                  {jerseys.map((number, n) => (
                    <span key={number}>
                      {n > 0 && ", "}
                      {number === viewer ? (
                        <strong>#{number}</strong>
                      ) : (
                        `#${number}`
                      )}
                    </span>
                  ))}
                  {missing > 0 &&
                    `${jerseys.length ? ", " : ""}${missing} not found`}
                </small>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Shifts({ shifts, film, busy, play }: Play & { shifts: Shift[] }) {
  const on = useFilmValue(
    film,
    (state) => shiftAt(shifts, state.seconds)?.index,
  );
  const longest = Math.max(...shifts.map(({ from, to }) => to - from));
  return (
    <ol className="hone-scrim__rows" data-kind="shifts" aria-label="Shifts">
      {shifts.map(({ index, from, to }) => (
        <li key={index} data-on={index === on ? "" : undefined}>
          <span className="hone-scrim__count">{index + 1}</span>
          <button
            type="button"
            aria-label={`Watch shift ${index + 1}`}
            aria-current={index === on ? "true" : undefined}
            disabled={busy}
            onClick={() => play(from)}
          >
            {replayClock(from)}
          </button>
          <i style={{ "--share": (to - from) / longest } as CSSProperties} />
          <b>{filmClock(to - from)}</b>
        </li>
      ))}
    </ol>
  );
}

type View = "shifts" | "goals" | "film";

/** What can be watched, one kind at a time. */
export function Lists({
  goals,
  shifts,
  viewer,
  lesson,
  children,
  ...playing
}: Play & {
  goals: Goal[];
  shifts: Shift[];
  viewer?: number;
  /** A lesson was asked for, so its list stands open. */
  lesson: boolean;
  /** The team's film, when there is any. */
  children?: ReactNode;
}) {
  const [asked, ask] = useState<View | null>(lesson ? "film" : null);
  const options = [
    ...(shifts.length ? [{ value: "shifts" as const, label: "Shifts" }] : []),
    ...(goals.length ? [{ value: "goals" as const, label: "Goals" }] : []),
    ...(children ? [{ value: "film" as const, label: "Team film" }] : []),
  ];
  const view =
    options.find(({ value }) => value === asked)?.value ?? options[0]?.value;
  if (!view) return null;
  return (
    <section className="hone-scrim__lists" aria-label="Moments">
      {options.length > 1 ? (
        <Slab
          views
          label="Moments"
          options={options}
          value={view}
          onChange={ask}
        />
      ) : null}
      {view === "shifts" && <Shifts shifts={shifts} {...playing} />}
      {view === "goals" && <Goals goals={goals} viewer={viewer} {...playing} />}
      {view === "film" && children}
    </section>
  );
}
