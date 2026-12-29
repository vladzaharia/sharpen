import { type CSSProperties, useId } from "react";
import { FilmStyles } from "../film/styles";
import css from "./marks.css?url";

/** More than this are not counted at a glance: the words say it alone. */
const MOST = 9;

/** How often a habit was seen: one slat a time, filled where it went well. */
export function Marks({
  hits,
  seen,
  bare,
}: {
  hits: number;
  seen: number;
  /** The words stand large beside it already. */
  bare?: boolean;
}) {
  return (
    <span className="hone-marks">
      <FilmStyles href={css} />
      {seen > 0 && seen <= MOST && (
        <span className="hone-marks__slats" aria-hidden="true">
          {Array.from({ length: seen }, (_, n) => (
            <i
              // biome-ignore lint/suspicious/noArrayIndexKey: A slat is its place.
              key={n}
              data-on={n < hits ? "" : undefined}
              style={{ "--n": n } as CSSProperties}
            />
          ))}
        </span>
      )}
      <span className={bare ? "sr-only" : "hone-marks__words"}>
        {hits} of {seen}
      </span>
    </span>
  );
}

/** One stop of a path: a drill of the practice, or a step of the learning. */
export type Stop = { id: string; name: string; done?: boolean };
type Path = { steps: readonly Stop[]; at: number };

const stateOf = ({ steps, at }: Path, n: number) =>
  n === at ? "here" : n < at || steps[n]?.done ? "done" : undefined;

/** The path in one line: the name of the step, its stops, how far it is. With
 * `onOpen` it leads to the whole of it, as `Route` shows it. */
export function Rail({
  steps,
  at,
  name = steps[at]?.name,
  onOpen,
}: Path & { name?: string; onOpen?: () => void }) {
  const words = (
    <>
      <span className="hone-marks__name">{name}</span>
      <span className="hone-marks__at">
        <span className="hone-marks__stops" aria-hidden="true">
          {steps.map(({ id }, n) => (
            <i key={id} data-stop={stateOf({ steps, at }, n)} />
          ))}
        </span>
        {at + 1} of {steps.length}
      </span>
    </>
  );
  return (
    <>
      <FilmStyles href={css} />
      {onOpen ? (
        <button
          type="button"
          className="hone-marks__rail"
          aria-haspopup="dialog"
          onClick={onOpen}
        >
          {words}
        </button>
      ) : (
        <p className="hone-marks__rail">{words}</p>
      )}
    </>
  );
}

/** The same path one under the other, each stop with its name. */
export function Route({
  steps,
  at,
  label,
  onPick,
}: Path & { label: string; onPick?: (id: string) => void }) {
  const id = useId();
  return (
    <ol className="hone-marks__route" aria-label={label}>
      <FilmStyles href={css} />
      {steps.map((step, n) => {
        const state = stateOf({ steps, at }, n);
        const done = state === "done" && (
          <span className="sr-only" id={`${id}${n}`}>
            Done
          </span>
        );
        return (
          <li
            key={step.id}
            data-stop={state}
            aria-current={state === "here" ? "step" : undefined}
          >
            {onPick ? (
              <button
                type="button"
                aria-describedby={done ? `${id}${n}` : undefined}
                onClick={() => onPick(step.id)}
              >
                {step.name}
              </button>
            ) : (
              <span>{step.name}</span>
            )}
            {done}
          </li>
        );
      })}
    </ol>
  );
}
