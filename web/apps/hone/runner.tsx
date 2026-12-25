import {
  Check,
  Droplets,
  ListOrdered,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Route,
  SkipBack,
  SkipForward,
  Volume2,
  X,
} from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  Action,
  Actions,
  Button,
  Climb,
  Clock,
  ConfirmDialog,
  Poster,
  Sheet,
} from "../../../packages/ui/src";
import { feel } from "../../../packages/ui/src/feel";
import { ICE } from "../../../packages/ui/src/ice";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { Plate } from "../../../packages/ui/src/plate";
import { END_SESSION } from "../../../src/copy";
import { activity } from "../../../src/training/practice";
import { cueTime } from "../../../src/training/resources";
import { validSetup } from "../../../src/training/summary";
import { maxAgoSeconds, maxWorkoutSeconds } from "../../../src/training/timing";
import { Styles } from "../../shell/styles";
import { plural } from "../../team/format";
import { DrillNotes } from "./drill-page";
import { Lesson, stopPlayback } from "./lesson";
import { DrillJerseys } from "./lesson/jersey";
import { posterLines } from "./library-words";
import { useHonePages } from "./pages";
import { type Editor, roles, type Skate } from "./practice/session";
import css from "./runner.css?url";
import {
  skate as begin,
  hold,
  more,
  resume,
  useAwake,
  useRun,
} from "./runner-clock";
import { LiveIce } from "./runner-ice";
import { dropSession, type Kept, keepSession } from "./runner-keep";
import {
  OptionRows,
  SOUND_AND_VIBRATION,
  useSessionOptions,
} from "./runner-options";

/** Next and Done share a place: a press this soon after a change is its twin. */
const TWICE = 500;

const WATER: Paint = { team: "#82d4f7", second: ICE.ink };

/** Over the whole screen, frame and all: on the ice there is one thing to press.
 * Dialogs and receipts still come above it. */
function Cover({
  paint,
  held,
  rest,
  children,
}: {
  paint: Paint;
  held: boolean;
  rest: boolean;
  children: ReactNode;
}) {
  const place = useRef<HTMLSpanElement>(null);
  const layer = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const app = place.current?.closest<HTMLElement>("body > *");
    if (!app) return;
    app.inert = true;
    layer.current?.focus({ preventScroll: true });
    return () => {
      app.inert = false;
    };
  }, []);
  const cover = (
    <main
      ref={layer}
      className="hone-runner"
      tabIndex={-1}
      data-held={held ? "" : undefined}
      data-rest={rest ? "" : undefined}
      {...paintProps(paint)}
    >
      <Styles href={css} />
      <div className="hone-runner__in">{children}</div>
    </main>
  );
  return (
    <>
      <span ref={place} hidden />
      {typeof document === "undefined"
        ? cover
        : createPortal(cover, document.body)}
    </>
  );
}

const Bottle = ({ level }: { level: number }) => (
  <svg
    className="hone-runner__bottle"
    viewBox="0 0 40 92"
    style={{ "--level": level, "--water": ICE.blue } as CSSProperties}
    aria-hidden
  >
    <path d="M13 2h14v10H13zM9 15h22v8q6 4 6 13v46q0 8-8 8H11q-8 0-8-8V36q0-9 6-13z" />
    <rect x="7" y="38" width="26" height="48" rx="3" />
  </svg>
);

type Props = {
  skate: Skate;
  editor: Editor;
  /** Where it stood when the page was loaded again. */
  kept?: Kept;
  back: () => void;
  /** It ended without a log, whatever opens next. */
  ended?: () => void;
  /** Moves on to what was done: its minutes and how many drills. */
  logged: (minutes: number, done: number) => void;
  /** Stands when the session was taken away. */
  gone: ReactNode;
};

export function Runner({ gone, ...props }: Props) {
  const { drills, people, goalie, shareId } = props.skate;
  // Asked at the start only: whoever is under way finishes and logs.
  const [open] = useState(
    () =>
      Boolean(props.kept) ||
      !shareId ||
      props.editor.state.shared.some((s) => s.id === shareId),
  );
  const there =
    open &&
    drills.length > 0 &&
    drills.every((i) => validSetup(i, people, goalie));
  useEffect(() => {
    if (!there) dropSession();
  }, [there]);
  return there ? <Live {...props} /> : gone;
}

function Live({
  skate,
  editor,
  kept,
  back,
  ended,
  logged,
}: Omit<Props, "gone">) {
  const { send, busy, state, staff } = editor;
  const { drills, people, goalie } = skate;
  const [started] = useState(() => kept?.started ?? Date.now());
  // One id from the start, so a second press, a reload or a second tab logs
  // the session once.
  const [id] = useState(() => kept?.id ?? crypto.randomUUID());
  const [offset, rotate] = useState(kept?.offset ?? 0);
  const [asking, ask] = useState(false);
  const [reading, read] = useState(false);
  const [tuning, tune] = useState(false);
  const [options, choose] = useSessionOptions();
  const all = drills.map((i) => ({ i, x: activity(i, people, goalie) }));
  const minutes = all.map(({ x }) => x.minutes);
  const waiting = asking || busy;
  const { run, left, change } = useRun(
    minutes,
    waiting,
    () => feel("time"),
    kept?.run,
  );
  useAwake();
  const { step, rest } = run;
  const running = run.end !== undefined;
  const over = !rest && !left;
  const last = step + 1 === all.length;
  const drill = all[step];

  // The session is the person's work on the ice: every way out asks first.
  const protectPlan = useHonePages()?.protectPlan;
  const finished = useRef(false);
  const self = state.self?.id;
  useEffect(() => {
    // A question holds the clock only until its answer.
    if (!waiting && !finished.current)
      keepSession({ id, skate, run, offset, started }, self);
  }, [waiting, id, skate, run, offset, started, self]);
  const going = useRef<HTMLButtonElement>(null);
  const leaving = useRef<(cancel: boolean) => void>(undefined);
  useEffect(() => {
    if (!protectPlan) return;
    const unblock = protectPlan(() => {
      if (finished.current) return Promise.resolve(false);
      return new Promise<boolean>((resolve) => {
        if (leaving.current) return resolve(true);
        leaving.current = resolve;
        read(false);
        tune(false);
        ask(true);
      });
    }, true);
    return () => {
      unblock();
      leaving.current?.(true);
      leaving.current = undefined;
    };
  }, [protectPlan]);
  /** Closes the question, and says whether another page was waiting on it. */
  const answer = useCallback((cancel: boolean) => {
    const waiting = leaving.current;
    leaving.current = undefined;
    ask(false);
    waiting?.(cancel);
    return Boolean(waiting);
  }, []);
  function end() {
    stopPlayback();
    finished.current = true;
    dropSession();
    const elsewhere = answer(false);
    ended?.();
    if (!elsewhere) back();
  }
  async function log(count: number) {
    // A held clock ends the session when it last ran, not when this is pressed.
    const until = run.end === undefined ? run.stood : undefined;
    const elapsed = Math.floor(((until ?? Date.now()) - started) / 1000);
    const ago = until ? Math.floor((Date.now() - until) / 1000) : 0;
    const known = elapsed > 0 && elapsed <= maxWorkoutSeconds;
    stopPlayback();
    const change = {
      op: "complete" as const,
      ...(known ? { elapsed } : {}),
      ...(ago > 0 ? { ago: Math.min(ago, maxAgoSeconds) } : {}),
      drills: drills.slice(0, count),
      people,
      goalie,
    };
    if (await send(change, id)) {
      finished.current = true;
      dropSession();
      answer(true);
      logged(
        known
          ? Math.max(1, Math.round(elapsed / 60))
          : minutes.slice(0, count).reduce((sum, m) => sum + m, 0),
        count,
      );
    }
  }
  const go = (to: number) => {
    feel("light");
    rotate(0);
    change((_, now) => begin(to, minutes[to] ?? 0, now));
  };
  const shown = useRef({ at: `${step}:${rest}`, since: 0 });
  useEffect(() => {
    const at = `${step}:${rest}`;
    if (shown.current.at !== at) shown.current = { at, since: Date.now() };
  }, [step, rest]);
  function next() {
    if (Date.now() - shown.current.since < TWICE) return;
    if (rest) go(step);
    else if (!last) go(step + 1);
    else if (staff) end();
    else void log(all.length);
  }
  const toggle = () => {
    feel("tick");
    change((run, now) =>
      over
        ? begin(step, minutes[step] ?? 0, now)
        : running
          ? hold(run, now)
          : resume(run, now),
    );
  };
  if (!drill) return null;
  const { i, x } = drill;

  // Only personal sessions put the viewer in an unassigned lead role.
  // Resolve that slot before rotation, just like a named participant.
  const slots = [...skate.participants];
  if (!staff && !slots.some(Boolean) && state.self) {
    const lead = goalie && x.pair.show.focus !== "G" && people > 1 ? 1 : 0;
    slots[lead] = state.self.id;
  }
  const lineup = roles(x, slots, state.roster, offset);
  const personAt = (index: number) =>
    state.self && slots[index] === state.self.id
      ? state.self
      : state.roster.find((p) => p.id === slots[index]);
  const assigned: Record<string, string | undefined> = {};
  if (lineup.goalie) assigned.G = personAt(lineup.goalie.index)?.number;
  for (const { letter, name } of lineup.turns)
    if (letter) assigned[letter] = personAt(name.index)?.number;
  const custom = slots.some(Boolean) && !x.parallel;
  const who = [
    ...(lineup.goalie
      ? [{ name: lineup.goalie, letter: "G", role: "Goalie" }]
      : []),
    ...lineup.turns,
  ];
  const SecondSign = over ? RotateCcw : running ? Pause : Play;
  const second = over ? "Start over" : running ? "Pause" : "Go on";
  const addMinute = () => {
    feel("tick");
    change(more);
  };
  const cells = { "--count": who.length } as CSSProperties;
  const done = over && !run.missed ? step + 1 : step;

  return (
    <Cover
      paint={rest ? WATER : running || over ? "accent" : "steel"}
      held={!running && !over}
      rest={rest}
    >
      <h1 className="sr-only">{`Drill ${step + 1} of ${all.length}`}</h1>
      <header className="hone-runner__strip">
        <Climb as="h2">
          {rest ? <Droplets aria-hidden /> : <Route aria-hidden />}
          <span>{rest ? "Water" : x.title}</span>
        </Climb>
        <div className="hone-runner__corner">
          <button
            type="button"
            aria-label={SOUND_AND_VIBRATION}
            onClick={() => tune(true)}
          >
            <Volume2 aria-hidden />
          </button>
          <button
            type="button"
            aria-label={END_SESSION}
            disabled={busy}
            onClick={() => ask(true)}
          >
            <X aria-hidden />
          </button>
        </div>
      </header>
      <div className="hone-runner__march" aria-hidden>
        {all.map(({ i, x }, at) => (
          <i
            // biome-ignore lint/suspicious/noArrayIndexKey: the order never changes.
            key={`${i} ${at}`}
            style={
              {
                "--m": x.minutes,
                "--p":
                  at < step ? 1 : at > step || rest ? 0 : 1 - left / run.total,
              } as CSSProperties
            }
          />
        ))}
      </div>
      <p className="sr-only" role="status">
        {rest
          ? `Water. Next, ${x.title}`
          : over
            ? "Time’s up"
            : running
              ? `${x.title}, ${plural(x.minutes, "minute")}`
              : "Paused"}
      </p>
      <div className="hone-runner__time">
        {rest && <Bottle level={left / run.total} />}
        <Clock
          time={cueTime(Math.ceil(left / 1000))}
          running={running}
          unlit={false}
        />
      </div>
      {rest && <Poster as="p" lines={posterLines(x.title)} cap={0.14} />}
      <DrillJerseys.Provider
        value={
          custom
            ? { assigned }
            : { self: staff ? undefined : state.self?.number }
        }
      >
        <LiveIce
          key={`${step} ${rest}`}
          drill={x}
          on={running && !rest && !reading}
        />
        {who.length > 0 && (
          <ul className="hone-runner__who" style={cells} aria-label="Roles">
            {who.map(({ name, letter, role }) => {
              const person = personAt(name.index);
              return (
                <li key={name.index}>
                  <Plate number={person?.number || letter || null} />
                  <span>
                    <b>{person?.name ?? name.label}</b>
                    <small>
                      {letter && person?.number && letter !== "G"
                        ? `${letter} · ${role}`
                        : role}
                    </small>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {reading && (
          <Sheet
            title={x.title}
            sign={<ListOrdered />}
            onClose={() => read(false)}
          >
            <Lesson pair={x.pair} />
            <DrillNotes i={i} x={x} />
            {!last && <p>Next: {all[step + 1]?.x.title}</p>}
          </Sheet>
        )}
      </DrillJerseys.Provider>
      <div className="hone-runner__push">
        {rest ? (
          <div className="hone-runner__gloves" data-water>
            <Button disabled={busy} onClick={addMinute}>
              <Plus aria-hidden />1 min
            </Button>
            {step > 0 && (
              <Button
                aria-label="Previous drill"
                disabled={busy}
                onClick={() => go(step - 1)}
              >
                <SkipBack aria-hidden />
              </Button>
            )}
            <Button variant="primary" disabled={busy} onClick={next}>
              <Play aria-hidden />
              Start now
            </Button>
          </div>
        ) : (
          <div className="hone-runner__gloves">
            <Button aria-label={second} disabled={busy} onClick={toggle}>
              <SecondSign aria-hidden />
            </Button>
            {step > 0 && (
              <Button
                aria-label="Previous drill"
                disabled={busy}
                onClick={() => go(step - 1)}
              >
                <SkipBack aria-hidden />
              </Button>
            )}
            <Button variant="primary" disabled={busy} onClick={next}>
              {last ? <Check aria-hidden /> : <SkipForward aria-hidden />}
              {last ? "Done" : "Next"}
            </Button>
          </div>
        )}
        <Actions>
          {!rest && (
            <Action sign={<Plus />} disabled={busy} onClick={addMinute}>
              1 min
            </Action>
          )}
          {!rest && !over && (
            <Action
              sign={<RotateCcw />}
              disabled={busy}
              onClick={() => go(step)}
            >
              Start over
            </Action>
          )}
          {lineup.rotate && (
            <Action
              sign={<Repeat />}
              disabled={busy}
              onClick={() => rotate((n) => n + 1)}
            >
              Switch roles
            </Action>
          )}
          <Action sign={<ListOrdered />} onClick={() => read(true)}>
            Steps
          </Action>
        </Actions>
      </div>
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
      {asking && (
        <ConfirmDialog
          title={`${END_SESSION}?`}
          cancel={null}
          paint="snow"
          initialFocus={going}
          onClose={() => answer(true)}
          busy={busy}
        >
          <p>{`${done} of ${plural(all.length, "drill")} done`}</p>
          <div className="hone-runner__answers">
            <Button
              ref={going}
              variant="primary"
              disabled={busy}
              onClick={() => answer(true)}
            >
              Keep going
            </Button>
            {!staff && (
              <Button disabled={busy || !done} onClick={() => void log(done)}>
                Log what you did
              </Button>
            )}
            <Button disabled={busy} onClick={end}>
              {staff ? END_SESSION : "Leave without logging"}
            </Button>
          </div>
        </ConfirmDialog>
      )}
    </Cover>
  );
}
