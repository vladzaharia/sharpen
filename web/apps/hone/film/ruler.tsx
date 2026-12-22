import { Slider } from "@base-ui/react/slider";
import { Pause, Play, RotateCcw } from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { feel } from "../../../../packages/ui/src/feel";
import { rulerTicks } from "../../../../packages/ui/src/ruler-state";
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
};

/** The time of a film under its picture, true to scale. The flag follows the
 * finger at once, the picture as soon as it can. */
export function FilmRuler({
  film,
  ...look
}: Look & {
  film: Playhead;
}) {
  const seconds = useFilmValue(film, (state) => state.seconds);
  const playing = useFilmValue(film, (state) => state.playing);
  const ended = useFilmValue(film, (state) => state.ended);
  const { start, end } = film.source;
  return (
    <Strip
      {...look}
      film
      min={start}
      max={end}
      value={seconds}
      say={replayClock}
      playing={playing}
      ended={ended}
      toggle={() => film.toggle()}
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
      value={(time * scene.duration) / 100}
      say={(seconds) => seconds.toFixed(1)}
      playing={playing}
      ended={time >= 100}
      toggle={playing ? pause : play}
      seek={(next) => {
        resumes.current ??= playing;
        seek((next / scene.duration) * 100);
      }}
      drop={() => {
        if (resumes.current && time < 100) play();
        resumes.current = undefined;
      }}
    />
  );
}

function Strip({
  label,
  marks = none,
  bare,
  bleed,
  film,
  min,
  max,
  value,
  say,
  playing,
  ended,
  toggle,
  seek,
  drop,
}: Look & {
  film?: boolean;
  min: number;
  max: number;
  value: number;
  say: (seconds: number) => string;
  playing: boolean;
  ended: boolean;
  toggle: () => void;
  seek: (seconds: number) => void;
  drop: () => void;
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
  const ticks = rulerTicks(min, max, filmTicks(span));
  const said = say(value);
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
        <Slider.Root
          className="hone-ruler__slider"
          min={min}
          max={max}
          step={0.1}
          largeStep={1}
          value={value}
          thumbAlignment="center"
          onKeyDown={keys}
          onValueChange={(next) => {
            const to = next as number;
            if (passes(inside, value, to))
              feel("tick", track.current ?? undefined);
            seek(to);
          }}
          onValueCommitted={drop}
        >
          <Slider.Control className="hone-ruler__room">
            <Slider.Track className="hone-ruler__track" ref={track}>
              <svg aria-hidden viewBox="0 0 1000 58" preserveAspectRatio="none">
                <path d={ticks.short} />
                <path className="hone-ruler__long" d={ticks.long} />
              </svg>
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
              <Slider.Thumb
                className="hone-ruler__flag"
                aria-label={label}
                getAriaValueText={() => said}
              >
                <b aria-hidden data-end={part(value) > 0.72 || undefined}>
                  {said}
                </b>
              </Slider.Thumb>
            </Slider.Track>
          </Slider.Control>
        </Slider.Root>
      </div>
    </div>
  );
}
