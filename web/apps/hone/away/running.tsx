import {
  Check,
  Ellipsis,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SkipBack,
  Timer,
  Volume2,
  X,
} from "lucide-react";
import {
  type CSSProperties,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button, Clock, Poster, Sheet } from "../../../../packages/ui/src";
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
import { useWide } from "../replay/use-wide";
import { useAwake } from "../runner-clock";
import {
  OptionRows,
  SOUND_AND_VIBRATION,
  useSessionOptions,
  vibrate,
} from "../runner-options";
import { blowWhistle, restWhistle, wakeWhistle } from "../runner-whistle";
import { usePlayer } from "../workouts/demo";
import { linesOf, type Room, short } from "../workouts/model";
import { Pic, Place } from "../workouts/parts";
import { MovingStage, type StageHandle } from "./moving";
import {
  type Apply,
  bare,
  type Changes,
  Dial,
  setState,
  Tiles,
  weighted,
} from "./sets";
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

/** The main action is disabled while it saves, which drops the keyboard to the page. A press
 * made from it gives the focus back to it, or to the action that has taken its place. */
function useMainFocus(off: boolean, line: string | undefined) {
  const field = useRef<HTMLDivElement>(null);
  const held = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another exercise brings another button
  useEffect(() => {
    if (off || !held.current || document.activeElement !== document.body)
      return;
    field.current
      ?.querySelector<HTMLButtonElement>(".hone-workout__main .button:enabled")
      ?.focus({ preventScroll: true });
  }, [off, line]);
  return {
    ref: field,
    onClickCapture() {
      held.current = !!document.activeElement?.matches(
        ".hone-workout__main .button, .hone-workout__pause",
      );
    },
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
  picked,
  pick,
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
  /** The exercise somebody chose, and nothing where the workout says what is next. */
  picked?: ExerciseId;
  pick: (id?: ExerciseId) => void;
}) {
  const online = useSignal();
  const off = busy || !online;
  const paused = active.paused !== undefined;
  const { elapsed, left } = useWorkoutClock(active, now, receivedAt);
  const resting = !!active.rest && left > 0;
  const rested = !paused && !!active.rest && left <= 0;
  const [options, choose] = useSessionOptions();
  const [tuning, tune] = useState(false);
  useAwake(options.awake && !paused);
  useEffect(() => restWhistle, []);
  const signalEnd = () => {
    if (options.whistle) blowWhistle();
    if (options.vibrate) vibrate();
  };
  // Heard when a rest runs out here, and not for one that was over before.
  const counted = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the end of the rest is heard
  useEffect(() => {
    if (rested && counted.current) signalEnd();
    counted.current = resting;
  }, [rested, resting]);
  const next = nextSet(sheet);
  const line: Movement | undefined =
    sheet.lines.find((l) => l.id === picked) ??
    next?.line ??
    sheet.lines.at(-1);
  const at = line ? sheet.lines.indexOf(line) : -1;
  const current = line?.sets.findIndex((s) => !s.order) ?? -1;
  const total = setCount(sheet);
  const main = useMainFocus(off, line?.id);
  // On a wide screen the exercises run on sideways: the one that is on is in view.
  const strip = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const list = strip.current;
    const item = list?.children[at];
    if (list && item instanceof HTMLElement)
      list.scrollLeft =
        item.offsetLeft - (list.clientWidth - item.offsetWidth) / 2;
  }, [at]);
  const fact = sheet.lines.length
    ? [paused && "Paused", `${at + 1} of ${sheet.lines.length}`]
        .filter(Boolean)
        .join(", ")
    : paused
      ? "Paused"
      : undefined;
  return (
    <>
      <Place
        title={sheet.name || "Workout"}
        className={`hone-workout hone-workout--cover${paused ? " hone-workout--paused" : ""}`}
        paint={paused ? "steel" : "plus"}
        fact={fact}
        {...{ back, browse, busy }}
        cover
        action={
          <div className="hone-workout__corner">
            <button
              type="button"
              aria-label={SOUND_AND_VIBRATION}
              onClick={() => {
                if (options.whistle) void wakeWhistle();
                tune(true);
              }}
            >
              <Volume2 aria-hidden />
            </button>
            <button
              type="button"
              aria-label="Close"
              disabled={busy}
              onClick={back}
            >
              <X aria-hidden />
            </button>
          </div>
        }
        field={
          <div
            className="hone-workout__field"
            ref={main.ref}
            onClickCapture={() => {
              main.onClickCapture();
              if (options.whistle) void wakeWhistle();
            }}
          >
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
                  elapsed,
                  log,
                  openSet,
                  setup,
                  finish,
                }}
                rested={rested}
                signalEnd={signalEnd}
                extend={left >= limits.rest}
                over={!next}
                onward={() => pick(undefined)}
                more={() => more(line.id)}
                paired={!!(line.pair || sheet.lines[at - 1]?.pair)}
                note={[sheet.note, line.note].filter(Boolean).join(", ")}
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
              <ul
                ref={strip}
                className="hone-workout__strip"
                aria-label={`Exercises, ${active.done} of ${plural(total, "set")} done`}
              >
                {sheet.lines.map((l) => (
                  <li key={l.id}>
                    <button
                      type="button"
                      aria-current={l === line ? "true" : undefined}
                      onClick={() => {
                        pick(l.id);
                        window.scrollTo(0, 0);
                      }}
                    >
                      <Pic id={l.id} />
                      <b>{movementFor(l.id).title}</b>
                      <small>{short(l)}</small>
                      <span className="hone-workout__ticks" aria-hidden>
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
      {tuning && (
        <Sheet
          title={SOUND_AND_VIBRATION}
          sign={<Volume2 />}
          paint="steel"
          onClose={() => tune(false)}
        >
          <OptionRows options={options} change={choose} />
        </Sheet>
      )}
    </>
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
  elapsed,
  over,
  log,
  openSet,
  setup,
  finish,
  onward,
  more,
  signalEnd,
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
  elapsed?: number;
  over: boolean;
  log: WorkoutLog[];
  openSet: (id: ExerciseId, set: number) => void;
  setup: (id: ExerciseId) => void;
  finish: () => void;
  onward: () => void;
  more: () => void;
  signalEnd: () => void;
  paired: boolean;
  note: string;
}) {
  const x = movementFor(line.id);
  const { timed, sides, label } = measure(x);
  const player = usePlayer();
  const wide = useWide();
  const stage = useRef<StageHandle>(null);
  const [turned, turn] = useState(false);
  const set = current >= 0 ? current : undefined;
  const state =
    set === undefined ? undefined : setState(line, set, unit, edits, write);
  const submit = () => {
    if (set === undefined || !state?.dose) return;
    void apply({ move: "check", exercise: x.id, set, dose: state.dose });
  };
  const { hold, start, stop } = useHold(sides, paused || off, () => {
    signalEnd();
    submit();
  });
  const last = line.sets.map((s) => !!s.order).lastIndexOf(true);
  const previous = previousSet(log, x.id, set ?? 0);
  const name = `Set ${(set ?? 0) + 1}, ${x.title}`;
  const seconds = Number(state?.fields.value);
  const gear =
    x.equipment !== "None"
      ? equipmentLabel(x.equipment)
      : /bodyweight/i.test(x.title)
        ? x.muscles
        : bare(x);
  const time = hold
    ? clock(Math.ceil(hold.left / 1000))
    : resting
      ? clock(left)
      : elapsed !== undefined && clock(elapsed);
  const said = hold
    ? hold.side === "change"
      ? "Change sides"
      : sides
        ? `Side ${hold.side}`
        : "Hold"
    : rested && "Rest complete";
  return (
    <div className="hone-workout__open">
      <div
        className="hone-workout__stage"
        data-rest={resting || undefined}
        data-hold={hold?.side}
        style={
          {
            "--level": resting ? Math.min(1, left / line.rest) : 1,
          } as CSSProperties
        }
      >
        <MovingStage
          ref={stage}
          id={x.id}
          label={`${x.title}. Drag to turn`}
          time={player.time}
          playing={player.playing && !paused && !resting && !hold}
          other={hold?.side === "two"}
          stands={resting}
          move={player.move}
          press={() => player.play(!player.playing)}
        />
        {time && (
          <div
            className="hone-workout__count"
            data-long={time.length > 5 || undefined}
          >
            <Clock
              time={time}
              running={!paused}
              label={hold ? "Time left" : resting ? "Rest" : "Workout time"}
            />
          </div>
        )}
        <button
          type="button"
          className="hone-workout__play"
          aria-label={
            player.playing ? "Pause the movement" : "Play the movement"
          }
          disabled={resting}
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
          lines={
            x.title.length > (wide ? 12 : 18) ? linesOf(x.title) : [x.title]
          }
          cap={0.13}
        />
        <p className="hone-workout__cue">
          {said ? (
            <b role="status">{said}</b>
          ) : (
            <b>
              {[gear, sides && "Each side", paired && "Superset"]
                .filter(Boolean)
                .join(", ")}
            </b>
          )}
          {previous && (
            <span>
              Last{" "}
              {[previous.value, weightText(previous.grams, unit)]
                .filter(Boolean)
                .join(" × ")}
              {previous.grams !== undefined && ` ${unit}`}
            </span>
          )}
        </p>
        {note && <p className="hone-workout__note">{note}</p>}
        <Tiles
          {...{ line, unit, edits, current: set }}
          half={sides ? hold?.side : undefined}
          busy={off}
          pick={(i) => openSet(x.id, i)}
        />
        {state && (
          <div className="hone-workout__dials">
            <Dial
              label={`${name}, ${label}`}
              says={label}
              unit={timed ? "s" : "reps"}
              step={timed ? 5 : 1}
              value={state.fields.value}
              disabled={off || !!hold}
              change={(value) => state.patch({ value })}
            />
            {(weighted(x) || state.fields.load) && (
              <Dial
                label={`${name}, ${unit}`}
                says="load"
                unit={unit}
                none={bare(x)}
                step={unit === "lb" ? 5 : 2.5}
                value={state.fields.load}
                disabled={off || !!hold}
                change={(load) => state.patch({ load })}
              />
            )}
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
            aria-label={`Undo set ${last + 1}, ${x.title}`}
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
              <Check aria-hidden />
              Set done
            </Button>
          )}
          <button
            type="button"
            className="hone-workout__undo hone-workout__pause"
            aria-label="Pause"
            disabled={off || paused}
            onClick={() => void apply({ move: "pause" })}
          >
            <Pause aria-hidden />
          </button>
        </div>
        <div className="hone-workout__small">
          {state && timed && (
            <Button
              variant="quiet"
              disabled={off || paused || resting || !!hold || !state.dose}
              onClick={submit}
            >
              <Check aria-hidden />
              Set done
            </Button>
          )}
          {resting ? (
            <Button
              variant="quiet"
              disabled={off || paused || extend}
              onClick={() => void apply({ move: "extend-rest" })}
            >
              <Plus aria-hidden />
              15 s rest
            </Button>
          ) : (
            <Button variant="quiet" disabled={off} onClick={() => setup(x.id)}>
              <Timer aria-hidden />
              Rest {line.rest} s
            </Button>
          )}
          <Button variant="quiet" onClick={more}>
            <Ellipsis aria-hidden />
            More
          </Button>
        </div>
      </div>
    </div>
  );
}
