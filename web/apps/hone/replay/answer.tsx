import {
  Check,
  GripVertical,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
} from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { Plate, Poster } from "../../../../packages/ui/src";
import { feel } from "../../../../packages/ui/src/feel";
import { unseen, useMotion } from "../../../../packages/ui/src/motion";
import { runOf } from "../../../../packages/ui/src/poster-shape";
import type { ReplayPlay } from "../../../../src/team/coaching/replay-plays";
import type { Scene } from "../../../../src/training/motion";
import { LessonView } from "../../../ice/lesson/view";
import type { Playhead } from "../film";
import { FilmStyles } from "../film/styles";
import { HalfSwitch } from "../one/half";
import href from "./answer.css?url";
import { PlayClock } from "./answer-clock";
import { cross, crossing, leaveCrossing, takePresses } from "./answer-cut";
import { REST, stepAt, stepTimes, takeOver } from "./answer-ice";
import type { AnswerSide, Clubs } from "./answer-paint";
import { AnswerRink, cheer } from "./answer-rink";
import { answerScene } from "./answer-scene";
import { type AnswerWords, answerWords } from "./answer-words";
import type { Moment } from "./moments";

export { type AnswerSide, answerPaint, type Clubs } from "./answer-paint";
/** The drawn play takes the play button while it is the side that shows. */
export type AnswerPlay = { toggle(): void };

type Asked = Pick<Moment, "key" | "matched" | "print" | "decision">;
type Drawn = NonNullable<AnswerWords["play"]>;

/** Something is drawn for this moment. Without it there is no switch. */
export const answered = (moment: Asked, goalie: boolean) =>
  !!answerWords(moment, goalie).play;

/** The sides in the order of their buttons. */
const SIDES: AnswerSide[] = ["film", "do"];

type AnswerProps = {
  moment: Asked;
  /** The moment's own stretch, in seconds of the game's clock. */
  film: Playhead;
  /** The reader guards the net. */
  goalie: boolean;
  side: AnswerSide;
  /** Comes inside the move, so the page must set it at once. */
  onSide: (side: AnswerSide) => void;
  /** The picture's box. The drawing covers it. */
  stage: HTMLElement | null;
  /** Where the filmstrip stands. */
  strip: HTMLElement | null;
  /** The row under the picture, and the words of its moments. */
  row?: HTMLElement | null;
  names?: HTMLElement | null;
  compare?: HTMLElement | null;
  play?: Ref<AnswerPlay>;
  onPlaying?: (playing: boolean) => void;
  clubs?: Clubs;
  /** The reader's own number, for the one the play is about. */
  self?: string;
  /** Numbers of a whole line, by role. */
  numbers?: Record<string, string>;
  /** The words run under the picture at every width, never beside it. */
  under?: boolean;
  /** The words take two lines at every width: something stands beside them. */
  stacked?: boolean;
  /** Stands large over the film: the play's own word, on both sides. What the
   * film shows then leads its line. */
  lead?: string;
  /** Draws the end picture at once. */
  steady?: boolean;
  /** Upright, the switch heads its answer, above the app's bar. */
  heads?: boolean;
  /** The full replay room requested this perspective. */
  three?: boolean;
  /** The drawing covers all of the film, on light ice. */
  whole?: boolean;
};

/** What happened, and what to do. Both answers keep the room of the taller
 * one, so the switch stays under the same finger. */
export function Answer(props: AnswerProps) {
  const { moment, goalie, self, numbers, lead } = props;
  const words = useMemo(() => answerWords(moment, goalie), [moment, goalie]);
  const drawn = useMemo(
    () =>
      words.play && {
        ...words.play,
        numbers: {
          ...ownNumber(words.play.scene, self),
          ...words.play.numbers,
          ...numbers,
        },
      },
    [words, self, numbers],
  );
  const film = (
    <Says
      title={lead ?? words.film}
      hidden={!!drawn && props.side !== "film"}
      under={props.under}
      stacked={props.stacked}
    >
      {words.good && <Check aria-hidden />}
      {lead && lead !== words.film ? (
        <span>
          <b>{words.film}.</b> {words.asks}
        </span>
      ) : (
        words.asks
      )}
    </Says>
  );
  return (
    <>
      <FilmStyles href={href} />
      {drawn ? (
        <Both {...props} drawn={drawn} assigned={words.play?.numbers}>
          {film}
        </Both>
      ) : (
        <div className="hone-answer">
          <div className="hone-answer__says">{film}</div>
        </div>
      )}
    </>
  );
}

/** A play taught from the film: what was seen, and the play as it should go. */
export function TaughtAnswer({
  play,
  controls,
  scene,
  self,
  ...props
}: Omit<AnswerProps, "moment" | "goalie" | "numbers" | "play"> & {
  play: ReplayPlay;
  controls?: AnswerProps["play"];
  scene: Scene;
}) {
  const middle = play.steps[Math.floor(play.steps.length / 2)] ?? play.steps[0];
  const decision = middle?.seconds ?? play.start;
  const moment = useMemo(() => ({ decision }), [decision]);
  const drawn = useMemo(() => {
    // The cue leads with the one thing to do. The rest of it stands under it.
    const [title = play.cue, ...rest] = play.cue.split(/(?<=\.)\s+/);
    const last = play.steps.length - 1;
    return {
      title: title.replace(/\.$/, ""),
      action: rest.join(" "),
      steps: last === 2 ? play.steps.map((step) => step.title) : scene.beats,
      scene,
      numbers: ownNumber(scene, self),
    };
  }, [play, scene, self]);
  return (
    <>
      <FilmStyles href={href} />
      <Both {...props} play={controls} moment={moment} drawn={drawn}>
        <Says
          title={play.focus}
          hidden={props.side !== "film"}
          under={props.under}
          stacked={props.stacked}
        />
      </Both>
    </>
  );
}

/** The one the play is about wears the reader's number, on our side only. */
function ownNumber({ focus }: Scene, self?: string): Record<string, string> {
  return self && focus !== "p" && !focus.startsWith("-")
    ? { [focus]: self }
    : {};
}

const wide = "(min-width: 1100px)";
function useBeside() {
  return useSyncExternalStore(
    onWide,
    () => matchMedia(wide).matches,
    () => false,
  );
}
function onWide(changed: () => void) {
  const query = matchMedia(wide);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
}
/** Beside the picture the words take two lines, as even as they can be. */
export function broken(title: string): string[] {
  const words = title.split(" ");
  const breaks = words
    .slice(1)
    .map((_, i) => [
      words.slice(0, i + 1).join(" "),
      words.slice(i + 1).join(" "),
    ]);
  const run = (lines: string[]) => Math.max(...lines.map(runOf));
  return breaks.length
    ? breaks.reduce((best, next) => (run(next) < run(best) ? next : best))
    : [title];
}

function Says({
  title,
  hidden,
  under,
  stacked,
  children,
}: {
  title: string;
  hidden: boolean;
  under?: boolean;
  stacked?: boolean;
  children?: ReactNode;
}) {
  const beside = useBeside();
  const column = stacked || (beside && !under);
  return (
    <div data-hidden={hidden || undefined}>
      <Poster
        lines={column || title.length > 30 ? broken(title) : [title]}
        as="h2"
        cap={column ? 0.157 : 0.105}
      />
      {children && <p className="hone-answer__line">{children}</p>}
    </div>
  );
}

function Both({
  moment,
  film,
  side,
  onSide,
  stage,
  strip,
  row,
  names,
  compare,
  play,
  onPlaying,
  clubs,
  under,
  stacked,
  steady,
  heads,
  three,
  whole,
  assigned,
  drawn,
  children,
}: Omit<AnswerProps, "moment" | "goalie"> & {
  moment: Pick<Asked, "decision">;
  drawn: Drawn;
  assigned?: Record<string, string>;
  children: ReactNode;
}) {
  const { scene, steps } = drawn;
  const lesson = useMemo(
    () =>
      three && side === "do" ? answerScene(scene, assigned, clubs) : undefined,
    [three, side, scene, assigned, clubs],
  );
  const [covered, setCovered] = useState(false);
  const { still } = useMotion();
  const times = useMemo(() => stepTimes(scene), [scene]);
  const clock = useMemo(() => {
    const made = new PlayClock(times);
    made.seek(times[steady ? 2 : 1]);
    return made;
  }, [times, steady]);
  const first = !useBeside() && heads;
  const root = useRef<HTMLDivElement>(null);
  const ice = useRef<HTMLDivElement>(null);
  const applied = useRef(side);
  const heading = useRef(side);

  const read = () => {
    const { seconds, playing, half } = clock.state;
    const place = seconds <= 0 ? "start" : seconds >= clock.end ? "end" : "";
    return [stepAt(times, seconds), playing, half, place].join(" ");
  };
  const [now, on, half, place] = useSyncExternalStore(
    clock.subscribe,
    read,
    read,
  ).split(" ");
  const step = Number(now);
  const playing = on === "true";
  const slow = half === "true";
  const failed = () => film.state.trouble;
  const trouble = useSyncExternalStore(film.subscribe, failed, failed);

  const start = useCallback(() => clock.toggle(still), [clock, still]);
  useImperativeHandle(play, () => ({ toggle: start }), [start]);
  const tell = useRef(onPlaying);
  tell.current = onPlaying;
  useEffect(() => tell.current?.(playing), [playing]);
  useEffect(() => clock.pause, [clock]);

  // Follow only while the film edge is visible. A full 3D example owns its
  // clock until apply() seeks the film once, relative to the decision.
  useEffect(() => {
    if (!playing || covered) return;
    const follow = () => {
      // Turned to the film, the reader has it now.
      if (applied.current === "do" && film.state.shown && !film.state.trouble)
        film.scrub(moment.decision + clock.state.seconds - times[1]);
    };
    const leave = clock.subscribe(follow);
    return () => {
      leave();
      // The film stands there already, or somebody has taken it elsewhere.
      film.cancel();
    };
  }, [playing, film, clock, moment, times, covered]);

  // It worked: ours lift their arms, once.
  const was = useRef(false);
  useEffect(() => {
    const ended = was.current && !playing && place === "end";
    was.current = playing;
    if (!ended) return;
    if (ice.current) feel("light", ice.current);
    if (!unseen()) cheer(ice.current);
  }, [playing, place]);

  function apply(next: AnswerSide) {
    const [, decision] = times;
    applied.current = next;
    if (next === "do") {
      const { playing: runs, seconds } = film.state;
      film.pause();
      if (!steady) clock.seek(takeOver(seconds - moment.decision, times, runs));
      onSide(next);
      if (runs) clock.play(still);
      return;
    }
    const { playing: runs, seconds } = clock.state;
    clock.pause();
    if (!film.state.trouble)
      film.seek(
        moment.decision + (seconds >= clock.end ? 0 : seconds - decision),
      );
    onSide(next);
    if (runs) film.play();
  }
  function go(next: AnswerSide) {
    if (next === heading.current) return;
    const before = heading.current;
    heading.current = next;
    const move = crossing();
    if (move) return move.turn();
    const block = root.current?.closest("[data-paint]") ?? root.current;
    if (!block) return apply(next);
    cross(
      block,
      next === "do",
      () => apply(next),
      () => apply(before),
      still,
    );
  }

  // Coming back to what to do, the film may have been started meanwhile.
  useLayoutEffect(() => {
    if (applied.current === "do") film.pause();
  }, [film]);

  // The page may turn to the other side on its own.
  useLayoutEffect(() => {
    if (applied.current === side) return;
    applied.current = side;
    heading.current = side;
    if (side === "film") clock.pause();
    else {
      film.pause();
      clock.seek(times[steady ? 2 : 1]);
    }
  }, [side, clock, film, times, steady]);

  // While the pictures cross, the switch is where it was and still answers.
  const press = useRef(go);
  press.current = go;
  useEffect(
    () =>
      takePresses(document, (event) => {
        if (!crossing()) return false;
        const halves = (compare ?? root.current)?.querySelectorAll(
          ".hone-answer__switch button",
        );
        for (const [i, next] of SIDES.entries()) {
          const half = halves?.[i];
          if (!half) return false;
          const box = half.getBoundingClientRect();
          if (
            event.clientX < box.left ||
            event.clientX >= box.right ||
            event.clientY < box.top ||
            event.clientY >= box.bottom
          )
            continue;
          press.current(next);
          feel("tick", half);
          return true;
        }
        return false;
      }),
    [compare],
  );
  useEffect(() => leaveCrossing, []);

  const shows = side === "do";
  // The cue, fallback and step thumbnails name the same role as the rink.
  const example = lesson ? { scene, numbers: assigned ?? {} } : drawn;
  const own = example.numbers[scene.focus];
  const kit = { ours: clubs?.ours, theirs: clubs?.theirs };
  const spoken = steps.map((text, i) => `${i + 1}. ${text}.`).join(" ");
  const label = playing ? "Pause" : place === "end" ? "Play again" : "Play";
  const Sign = playing ? Pause : place === "end" ? RotateCcw : Play;

  const picture = (
    <Picture bare={whole || !!trouble}>
      <div className="hone-answer__sheet" ref={ice}>
        <AnswerRink play={example} clock={clock} whole={whole} {...kit} />
        <button
          type="button"
          aria-label={`${label}: ${drawn.title}`}
          onClick={start}
        />
      </div>
    </Picture>
  );

  const says = (
    <div className="hone-answer__says" key="says">
      {children}
      <Says title={drawn.title} hidden={!shows} under={under} stacked={stacked}>
        {(own || drawn.action) && (
          <>
            {own && /^\d+$/.test(own) && <Plate number={own} size={44} />}
            {drawn.action}
          </>
        )}
      </Says>
    </div>
  );
  const switcher = (
    <div key="sides" className="hone-answer__switch">
      <HalfSwitch
        value={side === "do" ? "todo" : "happened"}
        onChange={(half) => go(half === "todo" ? "do" : "film")}
      />
    </div>
  );

  return (
    <div className="hone-answer" data-under={under || undefined} ref={root}>
      {compare
        ? [createPortal(switcher, compare, "compare"), says]
        : first
          ? [switcher, says]
          : [says, switcher]}
      <span className="sr-only" role="status">
        {shows ? `${drawn.title}. ${spoken}` : ""}
      </span>
      {shows &&
        stage &&
        createPortal(
          lesson ? (
            <LessonView
              lesson={lesson}
              clock={clock}
              label={`${label}: ${drawn.title}`}
              play={start}
              onShown={setCovered}
            >
              {picture}
            </LessonView>
          ) : (
            picture
          ),
          stage,
        )}
      {shows &&
        strip &&
        createPortal(
          <Steps clock={clock} times={times} pictured={!!names}>
            {steps.map((text, i) => (
              <button
                type="button"
                key={text}
                aria-label={`${i + 1}. ${text}`}
                aria-current={i === step ? "step" : undefined}
                onClick={() => clock.toStep(i)}
              >
                {names && (
                  <AnswerRink play={example} at={times[i]} small {...kit} />
                )}
                <b>{i + 1}</b>
                <span>{text}</span>
              </button>
            ))}
          </Steps>,
          strip,
        )}
      {shows &&
        row &&
        createPortal(
          <div className="hone-answer__row">
            <button
              type="button"
              aria-label="Step before"
              disabled={place === "start"}
              onClick={() => clock.move(-1)}
            >
              <SkipBack aria-hidden />
            </button>
            <button
              type="button"
              className="hone-answer__go"
              aria-label={label}
              onClick={start}
            >
              <Sign aria-hidden />
            </button>
            <button
              type="button"
              aria-label="Next step"
              disabled={place === "end"}
              onClick={() => clock.move(1)}
            >
              <SkipForward aria-hidden />
            </button>
            {compare && (
              <span className="hone-answer__now">
                <b>
                  {step + 1} / {steps.length}
                </b>
                <span>{steps[step]}</span>
              </span>
            )}
            <button
              type="button"
              className="hone-answer__half"
              aria-label="Half speed"
              aria-pressed={slow}
              onClick={() => clock.slow(!slow)}
            >
              ½×
            </button>
          </div>,
          row,
        )}
      {shows &&
        names &&
        createPortal(
          <ol className="hone-answer__names">
            {steps.map((text, i) => (
              <li key={text} data-now={i === step || undefined}>
                <button type="button" onClick={() => clock.toStep(i)}>
                  <b>{i + 1}</b> {text}
                </button>
              </li>
            ))}
          </ol>,
          names,
        )}
    </div>
  );
}

/** The three steps, each with the part of it that has been drawn. */
function Steps({
  clock,
  times,
  pictured,
  children,
}: {
  clock: PlayClock;
  times: ReturnType<typeof stepTimes>;
  pictured: boolean;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const [, decision, end] = times;
    const show = () => {
      const { seconds } = clock.state;
      const parts = [
        seconds / decision,
        (seconds - decision) / (end - decision),
        seconds >= end ? 1 : 0,
      ];
      for (const [i, part] of parts.entries()) {
        const button = root.current?.children[i];
        if (button instanceof HTMLElement)
          button.style.setProperty(
            "--done",
            Math.min(1, Math.max(0, part)).toFixed(3),
          );
      }
    };
    show();
    return clock.subscribe(show);
  }, [clock, times]);
  return (
    <div
      ref={root}
      className="hone-answer__steps"
      data-pictured={pictured || undefined}
    >
      {children}
    </div>
  );
}

const OPEN = 0.55;
/** The drawing over the film, and the edge between them. */
function Picture({ bare, children }: { bare: boolean; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(REST);
  const [held, setHeld] = useState(false);
  const from = useRef<{ x: number; at: number; moved: boolean }>(undefined);

  const keep = (value: number) => {
    const width = root.current?.clientWidth || 390;
    const least = 46 / width;
    return Math.min(1 - least, Math.max(least, value));
  };
  const swing = () =>
    setAt((value) => (value > (REST + OPEN) / 2 ? REST : OPEN));
  function down(event: PointerEvent<HTMLButtonElement>) {
    if (event.button) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    from.current = { x: event.clientX, at, moved: false };
  }
  function drag(event: PointerEvent) {
    const start = from.current;
    const width = root.current?.clientWidth;
    if (!start || !width) return;
    const by = event.clientX - start.x;
    if (!start.moved && Math.abs(by) < 4) return;
    start.moved = true;
    setHeld(true);
    setAt(keep(start.at + by / width));
  }
  function up() {
    if (from.current && !from.current.moved) swing();
    from.current = undefined;
    setHeld(false);
  }
  function key(event: KeyboardEvent) {
    const steps: Record<string, () => number> = {
      ArrowLeft: () => at - 0.04,
      ArrowDown: () => at - 0.04,
      ArrowRight: () => at + 0.04,
      ArrowUp: () => at + 0.04,
      Home: () => 0,
      End: () => 1,
    };
    const to = steps[event.key];
    if (to) setAt(keep(to()));
    else if (event.key === "Enter" || event.key === " ") swing();
    else return;
    // The page moves the film with the same keys.
    event.preventDefault();
    event.stopPropagation();
  }
  const percent = Math.round(at * 100);
  return (
    <div
      ref={root}
      className="hone-answer__picture"
      data-bare={bare || undefined}
      data-held={held || undefined}
      style={{ "--hone-answer-film": at } as CSSProperties}
    >
      {children}
      {!bare && (
        <button
          type="button"
          role="slider"
          className="hone-answer__edge"
          aria-label="Edge between film and drawing"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={`${percent}% film`}
          onPointerDown={down}
          onPointerMove={drag}
          onPointerUp={up}
          onPointerCancel={() => {
            from.current = undefined;
            setHeld(false);
          }}
          onKeyDown={key}
        >
          <GripVertical aria-hidden />
        </button>
      )}
    </div>
  );
}
