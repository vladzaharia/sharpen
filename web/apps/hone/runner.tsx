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
  Fragment,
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
import { type Activity, activity } from "../../../src/training/practice";
import { cueTime } from "../../../src/training/resources";
import { validSetup } from "../../../src/training/summary";
import { maxAgoSeconds, maxWorkoutSeconds } from "../../../src/training/timing";
import { Styles } from "../../shell/styles";
import { plural } from "../../team/format";
import { DrillFilm, useDrillFilm } from "./drill-band";
import { DrillNotes } from "./drill-page";
import { stopPlayback } from "./lesson";
import { leadOf } from "./lesson/geometry";
import { DrillJerseys } from "./lesson/jersey";
import { posterLines } from "./library-words";
import { useHonePages } from "./pages";
import { type Editor, roles, type Skate, slotOf } from "./practice/session";
import css from "./runner.css?url";
import {
  skate as begin,
  hold,
  leftOf,
  more,
  resume,
  skated,
  useAwake,
  useRun,
} from "./runner-clock";
import { LiveIce } from "./runner-ice";
import { dropSession, type Kept, keepSession } from "./runner-keep";
import {
  OptionRows,
  SOUND_AND_VIBRATION,
  useSessionOptions,
  vibrate,
} from "./runner-options";
import { blowWhistle, restWhistle, wakeWhistle } from "./runner-whistle";

/** One place holds Start now, Pause, Next and Done: a press this soon after a
 * change is its twin. */
const TWICE = 500;

const PREVIOUS = "Previous drill";

const long = (minutes: number, whole: boolean, part: number) =>
  ({ "--m": minutes, "--p": whole ? 1 : part }) as CSSProperties;

const WATER: Paint = { team: "#82d4f7", second: ICE.ink };

/** Over the whole screen, frame and all: on the ice there is one thing to press.
 * Dialogs and receipts still come above it. */
function Cover({
  paint,
  held,
  rest,
  press,
  children,
}: {
  paint: Paint;
  held: boolean;
  rest: boolean;
  /** Any press, before the control under it. */
  press?: () => void;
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
      onClickCapture={press}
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

/** The drill page's own band over the clock, with the numbers it shows. */
function Steps({
  i,
  x,
  next,
  onClose,
}: {
  i: number;
  x: Activity;
  next?: string;
  onClose: () => void;
}) {
  const film = useDrillFilm(x.pair);
  const paint = film.wrong ? "danger" : "accent";
  return (
    <Sheet
      title={x.title}
      sign={<ListOrdered />}
      paint={paint}
      className="hone-runner__steps"
      onClose={onClose}
    >
      <div {...paintProps(paint)} className="hone-runner__film">
        <DrillFilm film={film} name={x.title} bleed />
      </div>
      <DrillNotes i={i} x={x} />
      {next && <p>Next: {next}</p>}
    </Sheet>
  );
}

type Props = {
  skate: Skate;
  editor: Editor;
  /** Where it stood when the page was loaded again. */
  kept?: Kept;
  back: () => void;
  /** It ended without a log, whatever opens next. */
  ended?: () => void;
  /** Moves on to what was done: its minutes and its drills, by place. */
  logged: (minutes: number, done: number[]) => void;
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
    () => {
      if (options.whistle) blowWhistle();
      if (options.vibrate) vibrate();
    },
    kept?.run,
  );
  useAwake(options.awake);
  // A session opened again or a call in between leaves the whistle asleep.
  const wake = options.whistle ? () => void wakeWhistle() : undefined;
  useEffect(() => restWhistle, []);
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
  // A held clock ends the session when it last ran, not when this is pressed.
  const stoodAt = run.end === undefined ? run.stood : undefined;
  const sinceStart = () =>
    Math.floor(((stoodAt ?? Date.now()) - started) / 1000);
  async function log(done: number[]) {
    const until = stoodAt;
    const elapsed = sinceStart();
    const ago = until ? Math.floor((Date.now() - until) / 1000) : 0;
    const known = elapsed > 0 && elapsed <= maxWorkoutSeconds;
    stopPlayback();
    const change = {
      op: "complete" as const,
      ...(known ? { elapsed } : {}),
      ...(ago > 0 ? { ago: Math.min(ago, maxAgoSeconds) } : {}),
      drills: done.flatMap((at) => drills[at] ?? []),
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
          : done.reduce((sum, at) => sum + (minutes[at] ?? 0), 0),
        done,
      );
    }
  }
  const go = (to: number, sure = false) => {
    if (options.vibrate) feel("light");
    rotate(0);
    change((run, now) => ({
      ...begin(to, minutes[to] ?? 0, now),
      did: skated(run, leftOf(run, now), sure),
    }));
  };
  const place = `${step}:${rest}:${over}`;
  const shown = useRef({ at: place, since: 0 });
  useEffect(() => {
    if (shown.current.at !== place)
      shown.current = { at: place, since: Date.now() };
  }, [place]);
  const twin = () => Date.now() - shown.current.since < TWICE;
  function next() {
    if (twin()) return;
    if (rest) go(step);
    else if (!last) go(step + 1, over);
    else if (staff) end();
    else void log(skated(run, left, true));
  }
  const toggle = () => {
    // Start now becomes Pause under the same finger.
    if (twin()) return;
    if (options.vibrate) feel("tick");
    change((run, now) => (running ? hold(run, now) : resume(run, now)));
  };
  if (!drill) return null;
  const { i, x } = drill;

  // Only personal sessions put the viewer where the one who learns skates.
  // Resolve that slot before rotation, just like a named participant.
  const slots = [...skate.participants];
  if (!staff && !slots.some(Boolean) && state.self) {
    slots[slotOf(leadOf(x.pair.show), x)] = state.self.id;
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
  const you = Object.keys(assigned).find((id) => {
    const at =
      id === "G"
        ? lineup.goalie?.index
        : lineup.turns.find(({ letter }) => letter === id)?.name.index;
    return at !== undefined && state.self && slots[at] === state.self.id;
  });
  const who = [
    ...(lineup.goalie
      ? [{ name: lineup.goalie, letter: "G", role: "Goalie" }]
      : []),
    ...lineup.turns,
  ];
  const on = last
    ? { Sign: Check, word: "Done" }
    : { Sign: SkipForward, word: "Next" };
  const main = rest
    ? { Sign: Play, word: "Start now" }
    : over
      ? on
      : running
        ? { Sign: Pause, word: "Pause" }
        : { Sign: Play, word: "Go on" };
  const addMinute = () => {
    if (options.vibrate) feel("tick");
    change(more);
  };
  const cols = who.length === 4 ? 2 : Math.min(who.length, 3);
  const cells = { "--cols": cols } as CSSProperties;
  const spent = 1 - left / run.total;
  const done = skated(run, left);
  // With no drill finished, the minutes since the start can be logged.
  const onIce = done.length ? 0 : Math.min(120, Math.floor(sinceStart() / 60));

  return (
    <Cover
      paint={rest ? WATER : running || over ? "accent" : "steel"}
      held={!running && !over}
      rest={rest}
      press={wake}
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
          // biome-ignore lint/suspicious/noArrayIndexKey: the order never changes.
          <Fragment key={`${i} ${at}`}>
            {at > 0 && (
              <i
                data-water
                style={long(
                  1,
                  at < step || (at === step && !rest),
                  rest && at === step ? spent : 0,
                )}
              />
            )}
            <i
              style={long(x.minutes, at < step, rest || at > step ? 0 : spent)}
            />
          </Fragment>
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
            ? { assigned, you }
            : {
                self: staff ? undefined : state.self?.number,
                you: !staff || undefined,
              }
        }
      >
        <LiveIce
          key={`${step} ${rest}`}
          drill={x}
          on={running && !rest && !reading}
        />
        {who.length > 0 && (
          <ul
            className="hone-runner__who"
            data-three={cols === 3 || undefined}
            style={cells}
            aria-label="Roles"
          >
            {who.map(({ name, letter, role }) => {
              const person = personAt(name.index);
              return (
                <li key={name.index}>
                  <Plate number={person?.number || letter || null} />
                  <span>
                    <b>{person?.name ?? name.label}</b>
                    <small>
                      {letter && person?.number && letter !== "G"
                        ? `${letter}, ${role.toLowerCase()}`
                        : role}
                    </small>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {reading && (
          <Steps
            i={i}
            x={x}
            next={all[step + 1]?.x.title}
            onClose={() => read(false)}
          />
        )}
      </DrillJerseys.Provider>
      <div className="hone-runner__push">
        <div className="hone-runner__gloves" data-water={rest ? "" : undefined}>
          {rest ? (
            <Button disabled={busy} onClick={addMinute}>
              <Plus aria-hidden />1 min
            </Button>
          ) : (
            <Button
              aria-label={PREVIOUS}
              disabled={busy || !step}
              onClick={() => go(step - 1)}
            >
              <SkipBack aria-hidden />
            </Button>
          )}
          <Button
            variant="primary"
            data-main
            disabled={busy}
            onClick={rest || over ? next : toggle}
          >
            <main.Sign aria-hidden />
            {main.word}
          </Button>
          {!rest && !over && (
            <Button aria-label={on.word} disabled={busy} onClick={next}>
              <on.Sign aria-hidden />
            </Button>
          )}
        </div>
        <Actions>
          {!rest && (
            <Action sign={<Plus />} disabled={busy} onClick={addMinute}>
              1 min
            </Action>
          )}
          {!rest && (
            <Action
              sign={<RotateCcw />}
              disabled={busy}
              onClick={() => go(step)}
            >
              Start over
            </Action>
          )}
          {rest && (
            <Action
              sign={<SkipBack />}
              disabled={busy}
              onClick={() => go(step - 1)}
            >
              {PREVIOUS}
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
          <p>{`${done.length} of ${plural(all.length, "drill")} done`}</p>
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
              <Button
                disabled={busy || !(done.length || onIce)}
                onClick={() => void log(done)}
              >
                {onIce ? `Log ${onIce} min` : "Log what you did"}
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
