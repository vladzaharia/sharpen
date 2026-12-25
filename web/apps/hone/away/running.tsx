import {
  Ellipsis,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SkipBack,
  Timer,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button, Clock, Poster } from "../../../../packages/ui/src";
import type { ExerciseId } from "../../../../src/training/away/catalog";
import { equipmentLabel } from "../../../../src/training/away/session";
import {
  type ActiveWorkout,
  elapsedSeconds,
  type LoadUnit,
  limits,
  type Movement,
  measure,
  movementFor,
  nextSet,
  previousSet,
  secondsLeft,
  setCount,
  type Workout,
  type WorkoutLog,
  weightText,
} from "../../../../src/training/away/workout";
import { plural } from "../../../team/format";
import { stopPlayback } from "../lesson";
import { usePlayer } from "../workouts/demo";
import { linesOf, type Room, short } from "../workouts/model";
import { Pic, Place } from "../workouts/parts";
import { MovingStage, type StageHandle } from "./moving";
import { type Apply, type Changes, Dial, setState, Tiles } from "./sets";
import { clock } from "./tools";

const signal = (heard: () => void) => {
  window.addEventListener("online", heard);
  window.addEventListener("offline", heard);
  return () => {
    window.removeEventListener("online", heard);
    window.removeEventListener("offline", heard);
  };
};
/** No workout write is kept for later, so without a signal nothing can be written. */
export const useSignal = () =>
  useSyncExternalStore(
    signal,
    () => navigator.onLine,
    () => true,
  );

export function useWorkoutClock(
  active: ActiveWorkout | undefined,
  now: number,
  receivedAt: number,
) {
  const [tick, set] = useState(() => Date.now());
  const running = !!active && active.paused === undefined;
  useEffect(() => {
    if (!running) return;
    const update = () => set(Date.now());
    update();
    const timer = window.setInterval(update, 1000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [running]);
  if (!active) return { elapsed: undefined, left: 0 };
  const time =
    active.paused ?? now + Math.max(0, Math.floor((tick - receivedAt) / 1000));
  return {
    elapsed: elapsedSeconds(active, time),
    left: secondsLeft(active, time),
  };
}

const CHANGE = 5;
type Side = "one" | "change" | "two";
/** A hold counted to a wall-clock end; with two sides there is a moment to change. */
function useHold(sides: boolean, paused: boolean, finished: () => void) {
  const [hold, set] = useState<{
    side: Side;
    total: number;
    hold: number;
    left: number;
  }>();
  const end = useRef(0);
  const then = useRef(finished);
  then.current = finished;
  const side = hold?.side;
  // biome-ignore lint/correctness/useExhaustiveDependencies: each side and each pause starts the count anew
  useEffect(() => {
    if (!hold || paused) return;
    end.current = Date.now() + hold.left;
    const refresh = () => {
      const left = Math.max(0, end.current - Date.now());
      if (left) return set({ ...hold, left });
      if (sides && hold.side === "one")
        set({ ...hold, side: "change", total: CHANGE, left: CHANGE * 1000 });
      else if (hold.side === "change")
        set({
          ...hold,
          side: "two",
          total: hold.hold,
          left: hold.hold * 1000,
        });
      else {
        set(undefined);
        then.current();
      }
    };
    const timer = window.setInterval(refresh, 250);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [side, paused]);
  return {
    hold,
    start(seconds: number) {
      stopPlayback();
      set({
        side: "one",
        total: seconds,
        hold: seconds,
        left: seconds * 1000,
      });
    },
    stop: () => set(undefined),
  };
}

export function RunningWorkout({
  active,
  sheet,
  unit,
  edits,
  write,
  apply,
  busy,
  now,
  receivedAt,
  log,
  back,
  browse,
  openSet,
  add,
  more,
  setup,
  finish,
}: Pick<Room, "back" | "browse"> & {
  active: ActiveWorkout;
  sheet: Workout;
  unit: LoadUnit;
  edits: Changes;
  write: (next: Changes) => void;
  apply: Apply;
  busy: boolean;
  now: number;
  receivedAt: number;
  log: WorkoutLog[];
  openSet: (id: ExerciseId, set: number) => void;
  add: () => void;
  more: (id?: ExerciseId) => void;
  setup: (id: ExerciseId) => void;
  finish: () => void;
}) {
  const online = useSignal();
  const off = busy || !online;
  const paused = active.paused !== undefined;
  const { elapsed, left } = useWorkoutClock(active, now, receivedAt);
  const resting = !!active.rest && left > 0;
  const next = nextSet(sheet);
  const [picked, pick] = useState<ExerciseId>();
  const line: Movement | undefined =
    sheet.lines.find((l) => l.id === picked) ??
    next?.line ??
    sheet.lines.at(-1);
  const at = line ? sheet.lines.indexOf(line) : -1;
  const current = line?.sets.findIndex((s) => !s.order) ?? -1;
  const total = setCount(sheet);
  const fact = sheet.lines.length
    ? [paused && "Paused", `${at + 1} of ${sheet.lines.length}`]
        .filter(Boolean)
        .join(", ")
    : paused
      ? "Paused"
      : undefined;
  return (
    <Place
      title={sheet.name || "Workout"}
      className={`hone-workout${paused ? " hone-workout--paused" : ""}`}
      paint={paused ? "steel" : "plus"}
      fact={fact}
      {...{ back, browse, busy }}
      field={
        <div className="hone-workout__field">
          <div className="hone-workout__top">
            {elapsed !== undefined && (
              <strong
                className="hone-workout__time"
                role="timer"
                aria-label="Workout time"
              >
                <Timer aria-hidden />
                {clock(elapsed)}
              </strong>
            )}
            {total > 0 && (
              <span>
                {active.done} / {plural(total, "set")}
              </span>
            )}
          </div>
          {line ? (
            <Exercise
              key={line.id}
              {...{
                line,
                current,
                unit,
                edits,
                write,
                apply,
                off,
                paused,
                resting,
                left,
                log,
                openSet,
                setup,
                finish,
              }}
              rested={!paused && !!active.rest && left <= 0}
              extend={left >= limits.rest}
              over={!next}
              onward={() => pick(undefined)}
              more={() => more(line.id)}
              paired={!!(line.pair || sheet.lines[at - 1]?.pair)}
              note={[sheet.note, line.note].filter(Boolean).join(" · ")}
            />
          ) : (
            <div className="hone-workout__deck hone-workout__deck--empty">
              <Poster as="h2" lines={["Nothing added"]} cap={0.12} />
              <Button
                variant="primary"
                size="big"
                wide
                disabled={off || paused}
                onClick={add}
              >
                <Plus aria-hidden />
                Add exercise
              </Button>
              <div className="hone-workout__small">
                <Button variant="quiet" onClick={() => more()}>
                  <Ellipsis aria-hidden />
                  More
                </Button>
              </div>
            </div>
          )}
          {sheet.lines.length > 1 && (
            <ul className="hone-workout__strip" aria-label="Exercises">
              {sheet.lines.map((l) => (
                <li key={l.id}>
                  <button
                    type="button"
                    aria-current={l === line ? "true" : undefined}
                    onClick={() => pick(l.id)}
                  >
                    <Pic id={l.id} />
                    <b>{movementFor(l.id).title}</b>
                    <small>{short(l)}</small>
                    <span aria-hidden>
                      {l.sets.map((s, i) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: a set is its place
                        <i key={i} data-done={!!s.order || undefined} />
                      ))}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      }
    />
  );
}

function Exercise({
  line,
  current,
  unit,
  edits,
  write,
  apply,
  off,
  paused,
  resting,
  rested,
  extend,
  left,
  over,
  log,
  openSet,
  setup,
  finish,
  onward,
  more,
  paired,
  note,
}: {
  line: Movement;
  current: number;
  unit: LoadUnit;
  edits: Changes;
  write: (next: Changes) => void;
  apply: Apply;
  off: boolean;
  paused: boolean;
  resting: boolean;
  rested: boolean;
  extend: boolean;
  left: number;
  over: boolean;
  log: WorkoutLog[];
  openSet: (id: ExerciseId, set: number) => void;
  setup: (id: ExerciseId) => void;
  finish: () => void;
  onward: () => void;
  more: () => void;
  paired: boolean;
  note: string;
}) {
  const x = movementFor(line.id);
  const { timed, sides, label } = measure(x);
  const player = usePlayer();
  const stage = useRef<StageHandle>(null);
  const [turned, turn] = useState(false);
  const set = current >= 0 ? current : undefined;
  const state =
    set === undefined ? undefined : setState(line, set, unit, edits, write);
  const submit = () => {
    if (set === undefined || !state?.dose) return;
    void apply({ move: "check", exercise: x.id, set, dose: state.dose });
  };
  const { hold, start, stop } = useHold(sides, paused || off, submit);
  const last = line.sets.map((s) => !!s.order).lastIndexOf(true);
  const previous = previousSet(log, x.id, set ?? 0);
  const name = `Set ${(set ?? 0) + 1} · ${x.title}`;
  const seconds = Number(state?.fields.value);
  return (
    <div className="hone-workout__open">
      <div
        className="hone-workout__stage"
        data-rest={resting || undefined}
        data-hold={hold?.side}
      >
        <MovingStage
          ref={stage}
          id={x.id}
          label={`${x.title}. Drag to turn`}
          time={player.time}
          playing={player.playing && !paused && !resting && !hold}
          other={hold?.side === "two"}
          move={player.move}
          press={() => player.play(!player.playing)}
        />
        {hold ? (
          <div className="hone-workout__count">
            <Clock
              time={clock(Math.ceil(hold.left / 1000))}
              running
              label="Time left"
            />
            <b role="status">
              {hold.side === "change"
                ? "Change sides"
                : sides
                  ? `Side ${hold.side}`
                  : "Hold"}
            </b>
          </div>
        ) : resting ? (
          <div className="hone-workout__count">
            <Clock time={clock(left)} running label="Rest" />
            <b>Rest</b>
          </div>
        ) : (
          rested && (
            <b className="hone-workout__rested" role="status">
              Rest complete
            </b>
          )
        )}
        <button
          type="button"
          className="hone-workout__play"
          aria-label={
            player.playing ? "Pause the movement" : "Play the movement"
          }
          onClick={() => player.play(!player.playing)}
        >
          {player.playing ? <Pause aria-hidden /> : <Play aria-hidden />}
        </button>
        <button
          type="button"
          className="hone-workout__turn"
          aria-label="Turn the figure"
          aria-pressed={turned}
          onClick={() => {
            stage.current?.turn(turned ? "side" : "front");
            turn(!turned);
          }}
        >
          <RotateCcw aria-hidden />
        </button>
      </div>
      <div className="hone-workout__deck">
        <Poster
          as="h2"
          lines={x.title.length > 18 ? linesOf(x.title) : [x.title]}
          cap={0.1}
        />
        <p className="hone-workout__about">
          <span>
            {[
              equipmentLabel(x.equipment),
              sides && "Each side",
              paired && "Superset",
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          <button type="button" disabled={off} onClick={() => setup(x.id)}>
            Rest {line.rest}s
          </button>
        </p>
        {note && <p className="hone-workout__note">{note}</p>}
        {previous && (
          <p className="hone-workout__last">
            Last{" "}
            <b>
              {[previous.value, weightText(previous.grams, unit)]
                .filter(Boolean)
                .join(" × ")}
              {previous.grams !== undefined && ` ${unit}`}
            </b>
          </p>
        )}
        <Tiles
          {...{ line, unit, edits, current: set }}
          busy={off}
          pick={(i) => openSet(x.id, i)}
        />
        {state && (
          <div className="hone-workout__dials">
            <Dial
              label={`${name} · ${label}`}
              says={label}
              unit={timed ? "s" : "reps"}
              step={timed ? 5 : 1}
              value={state.fields.value}
              disabled={off || !!hold}
              change={(value) => state.patch({ value })}
            />
            <Dial
              label={`${name} · ${unit}`}
              says="load"
              unit={unit}
              step={unit === "lb" ? 5 : 2.5}
              value={state.fields.load}
              disabled={off || !!hold}
              change={(load) => state.patch({ load })}
            />
          </div>
        )}
        {state?.invalid && (
          <p className="hone-workout__invalid" role="alert">
            {state.invalid}
          </p>
        )}
        <div className="hone-workout__main">
          <button
            type="button"
            className="hone-workout__undo"
            aria-label={`Undo set ${last + 1} · ${x.title}`}
            disabled={off || last < 0}
            onClick={() =>
              void apply({ move: "uncheck", exercise: x.id, set: last })
            }
          >
            <SkipBack aria-hidden />
          </button>
          {paused ? (
            <Button
              variant="primary"
              size="big"
              wide
              disabled={off}
              onClick={() => void apply({ move: "resume" })}
            >
              <Play aria-hidden />
              Resume
            </Button>
          ) : resting ? (
            <Button
              variant="primary"
              size="big"
              wide
              disabled={off}
              onClick={() => void apply({ move: "skip-rest" })}
            >
              <Play aria-hidden />
              Go now
            </Button>
          ) : over ? (
            <Button
              variant="primary"
              size="big"
              wide
              disabled={off}
              onClick={finish}
            >
              Finish workout
            </Button>
          ) : !state ? (
            <Button variant="primary" size="big" wide onClick={onward}>
              Next exercise
            </Button>
          ) : hold ? (
            <Button variant="primary" size="big" wide onClick={stop}>
              <X aria-hidden />
              Stop
            </Button>
          ) : timed ? (
            <Button
              variant="primary"
              size="big"
              wide
              disabled={off || !state.dose || seconds > 3600}
              onClick={() => start(seconds)}
            >
              <Timer aria-hidden />
              Start {seconds} s
            </Button>
          ) : (
            <Button
              variant="primary"
              size="big"
              wide
              disabled={off || !state.dose}
              onClick={submit}
            >
              Set done
            </Button>
          )}
        </div>
        <div className="hone-workout__small">
          {state && timed && !paused && !resting && !hold && (
            <Button
              variant="quiet"
              disabled={off || !state.dose}
              onClick={submit}
            >
              Set done
            </Button>
          )}
          <Button
            variant="quiet"
            disabled={off || paused || !resting || extend}
            onClick={() => void apply({ move: "extend-rest" })}
          >
            <Plus aria-hidden />
            15 s rest
          </Button>
          <Button variant="quiet" onClick={more}>
            <Ellipsis aria-hidden />
            More
          </Button>
        </div>
      </div>
    </div>
  );
}
