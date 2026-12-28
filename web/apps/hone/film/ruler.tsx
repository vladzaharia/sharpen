import { Pause, Play, RotateCcw } from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Ruler } from "../../../../packages/ui/src";
import { feel } from "../../../../packages/ui/src/feel";
import type { Scene } from "../../../../src/training/motion";
import type { usePlayback } from "../lesson/playback";
import { replayClock } from "../replay/clock";
import { type Playhead, useFilmValue } from "./playhead";
import href from "./ruler.css?url";
import { filmTicks, type Mark, nameRows, passes } from "./ruler-state";
import { FilmStyles } from "./styles";

const none: readonly Mark[] = [];

type Look = {
  /** What the time belongs to: "Your entry". */
  label: string;
  marks?: readonly Mark[];
  /** Leaves out the play button. */
  bare?: boolean;
  bleed?: boolean;
  /** What stands at the end of the strip. */
  end?: ReactNode;
};

/** The time of a film under its picture, true to scale. The flag follows the
 * finger at once, the picture as soon as it can. */
export function FilmRuler({
  film,
  ...look
}: Look & {
  film: Playhead;
}) {
  const playing = useFilmValue(film, (state) => state.playing);
  const ended = useFilmValue(film, (state) => state.ended);
  const { start, end } = film.source;
  return (
    <Strip
      {...look}
      last={look.end}
      film
      min={start}
      max={end}
      playing={playing}
      ended={ended}
      toggle={() => film.toggle()}
      slider={(over) => <FilmFlag film={film} over={over} {...look} />}
    />
  );
}

/** Minutes, seconds and tenths: the arrows step a tenth. */
function filmTime(seconds: number) {
  const tenths = Math.round(seconds * 10);
  return `${replayClock(Math.floor(tenths / 10))}.${tenths % 10}`;
}

/** The only part that is drawn again while the film plays. */
function FilmFlag({
  film,
  ...slide
}: Look & { film: Playhead; over: RefObject<HTMLDivElement | null> }) {
  const seconds = useFilmValue(film, (state) => state.seconds);
  return (
    <Slide
      {...slide}
      min={film.source.start}
      max={film.source.end}
      value={seconds}
      say={filmTime}
      seek={(next) => film.scrub(next)}
      drop={() => film.drop()}
    />
  );
}

/** The same under a drill, in tenths of a second. */
export function DrillRuler({
  scene,
  playback,
  ...look
}: Look & { scene: Scene; playback: ReturnType<typeof usePlayback> }) {
  const { time, playing, play, pause, seek } = playback;
  const resumes = useRef<boolean>(undefined);
  return (
    <Strip
      {...look}
      min={0}
      max={scene.duration}
      playing={playing}
      ended={time >= 100}
      toggle={playing ? pause : play}
      slider={(over) => (
        <Slide
          {...look}
          over={over}
          min={0}
          max={scene.duration}
          value={(time * scene.duration) / 100}
          say={(seconds) => seconds.toFixed(1)}
          seek={(next) => {
            resumes.current ??= playing;
            seek((next / scene.duration) * 100);
          }}
          drop={() => {
            if (resumes.current && time < 100) play();
            resumes.current = undefined;
          }}
        />
      )}
    />
  );
}

/** `Ruler`, with a tick under the finger where a goal or a save goes past. */
function Slide({
  label,
  marks = none,
  min,
  max,
  value,
  say,
  seek,
  drop,
  over,
}: Look & {
  min: number;
  max: number;
  value: number;
  say: (seconds: number) => string;
  seek: (seconds: number) => void;
  drop: () => void;
  over: RefObject<HTMLDivElement | null>;
}) {
  return (
    <Ruler
      label={label}
      min={min}
      max={max}
      value={value}
      step={0.1}
      ticks={filmTicks(max - min || 1)}
      say={say}
      onSeek={(next) => {
        if (passes(marks, value, next)) feel("tick", over.current ?? undefined);
        seek(next);
      }}
      onCommit={drop}
    />
  );
}

/** The play button, the ruler and what is marked and written on it. */
function Strip({
  marks = none,
  bare,
  bleed,
  film,
  last,
  min,
  max,
  playing,
  ended,
  toggle,
  slider,
}: Omit<Look, "end"> & {
  film?: boolean;
  last?: ReactNode;
  min: number;
  max: number;
  playing: boolean;
  ended: boolean;
  toggle: () => void;
  slider: (over: RefObject<HTMLDivElement | null>) => ReactNode;
}) {
  const track = useRef<HTMLDivElement>(null);
  const span = max - min || 1;
  const part = (seconds: number) =>
    Math.max(0, Math.min(1, (seconds - min) / span));
  const inside = marks.filter(({ at }) => at >= min && at <= max);
  const names = inside
    .filter((mark) => mark.name)
    .sort((one, other) => one.at - other.at);
  const written = names.map(({ at, name }) => `${at} ${name}`).join("|");
  const [rows, setRows] = useState<ReturnType<typeof nameRows>>([]);
  useLayoutEffect(() => {
    const element = track.current;
    if (!element || !written) return setRows([]);
    const lay = () => {
      const room = element.clientWidth;
      setRows(
        nameRows(
          [...element.querySelectorAll<HTMLElement>("[data-ruler-name]")].map(
            (name) => ({
              left: Number(name.dataset.rulerName) * room,
              width: name.offsetWidth,
            }),
          ),
          room,
        ),
      );
    };
    const observer = new ResizeObserver(lay);
    observer.observe(element);
    lay();
    return () => observer.disconnect();
  }, [written]);
  const Sign = playing ? Pause : ended ? RotateCcw : Play;

  function keys(event: KeyboardEvent) {
    if (event.key !== " " || bare) return;
    event.preventDefault();
    toggle();
  }
  return (
    <div
      className={`hone-ruler${film ? " hone-ruler--film" : ""}${bleed ? " hone-ruler--bleed" : ""}`}
      style={
        {
          "--rows": Math.max(0, ...rows.map(({ row }) => row + 1)),
        } as CSSProperties
      }
    >
      <FilmStyles href={href} />
      <div className="hone-ruler__strip">
        {!bare && (
          <button
            type="button"
            className="hone-ruler__go"
            aria-label={playing ? "Pause" : ended ? "Play again" : "Play"}
            onClick={toggle}
          >
            <Sign size={24} aria-hidden data-line={ended || undefined} />
          </button>
        )}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: Space bubbles up from the slider inside. */}
        <div className="hone-ruler__slider" onKeyDown={keys}>
          <div ref={track} className="hone-ruler__over">
            {inside.map(({ at, kind, name }) => (
              <i
                key={`${at} ${kind} ${name}`}
                className="hone-ruler__mark"
                data-kind={kind}
                style={{ left: `${part(at) * 100}%` }}
              />
            ))}
            {names.map(({ at, name }, index) => (
              <span
                key={`${at} ${name}`}
                className="hone-ruler__name"
                data-ruler-name={part(at)}
                data-turned={rows[index]?.turned || undefined}
                style={
                  {
                    left: `${part(at) * 100}%`,
                    "--row": rows[index]?.row,
                  } as CSSProperties
                }
              >
                {name}
              </span>
            ))}
          </div>
          {slider(track)}
        </div>
        {last && <div className="hone-ruler__end">{last}</div>}
      </div>
    </div>
  );
}
