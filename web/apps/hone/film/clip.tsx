import { ChevronLeft, ChevronRight, Ellipsis } from "lucide-react";
import {
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Menu, MenuItem } from "../../../../packages/ui/src";
import type { ClipMarker } from "../../../../src/team/coaching/topics";
import { FullScreenButton, useFullScreen } from "../full-screen";
import { OpensWide } from "../replay/context";
import { JerseyFrames, jerseyFrames } from "../replay/jersey-frames";
import href from "./clip.css?url";
import { type Playhead, useFilmValue } from "./playhead";
import { Reel } from "./reel";
import { FilmRuler } from "./ruler";
import { FilmStyles } from "./styles";

/** Where a clip stands among its likes. */
export type ClipStep = {
  index: number;
  count: number;
  go: (index: number) => void;
};

/** At either end the arrow stays where it is and keeps the focus. */
function Steps({ index, count, go }: ClipStep) {
  const arrow = (label: string, to: number, Sign: typeof ChevronLeft) => {
    const none = to < 0 || to >= count;
    return (
      <button
        type="button"
        aria-label={label}
        aria-disabled={none || undefined}
        onClick={() => !none && go(to)}
      >
        <Sign size={22} strokeWidth={2.6} aria-hidden />
      </button>
    );
  };
  return (
    <div className="hone-clip__steps">
      {arrow("Previous clip", index - 1, ChevronLeft)}
      <span aria-live="polite" aria-atomic="true">
        <span>Clip </span>
        {index + 1} of {count}
      </span>
      {arrow("Next clip", index + 1, ChevronRight)}
    </div>
  );
}

/** Stops the film where the number was read. */
function Jersey({
  film,
  print,
}: {
  film: Playhead;
  print: NonNullable<ClipMarker["print"]>;
}) {
  const { start, end } = film.source;
  const frames = useMemo(
    () => jerseyFrames(print, [{ start, end }]),
    [print, start, end],
  );
  const stopped = useFilmValue(film, ({ playing, wanted, seconds }) =>
    wanted && !playing ? seconds : undefined,
  );
  return frames ? (
    <JerseyFrames
      frames={frames}
      current={stopped}
      freeze={(time) => {
        film.pause();
        film.seek(time);
      }}
    />
  ) : null;
}

/** Stands where a recording did not come. */
function Instead({ go }: { go: () => void }) {
  const once = useRef(go);
  useEffect(() => once.current(), []);
  return null;
}

/** One clip, the same everywhere: the film at the slant, its time under it with
 * the button that plays, and the way to its neighbors at the end of that line. */
export function Clip({
  film,
  label,
  picture,
  near,
  draws,
  step,
  more,
  recorded,
  full,
  print,
  out,
  hidden,
  over,
  bar,
  className = "",
  stand,
  children,
}: {
  film: Playhead;
  /** What the film shows: "Sunday, Falcons". */
  label: string;
  /** The still that stands there until the film does, and where to watch for it. */
  picture?: string;
  near?: Ref<HTMLElement>;
  draws?: boolean;
  step?: ClipStep;
  /** More `MenuItem`s. */
  more?: ReactNode;
  /** The player of the whole recording. It takes over in full screen. */
  recorded?: (instead: ReactNode) => ReactNode;
  /** Goes to another place for full screen. */
  full?: () => void;
  print?: ClipMarker["print"];
  out?: ReactNode;
  /** A drawing lies over the film. */
  hidden?: boolean;
  over?: ReactNode;
  /** The drawing's own time, where the film's stood. */
  bar?: ReactNode;
  className?: string;
  /** Takes the focus when another clip was chosen elsewhere. */
  stand?: Ref<HTMLElement>;
  children?: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const { wide, fullscreen, expand } = useFullScreen(frame);
  const [large, enlarge] = useState<"clip" | "game">();
  const [slow, slowly] = useState(false);
  const gone = useFilmValue(film, (state) => state.trouble === "gone");
  useEffect(() => film.speed(slow ? 0.5 : 1), [film, slow]);
  const back = useCallback(() => {
    enlarge(undefined);
    frame.current
      ?.querySelector<HTMLElement>("[data-full] > button:last-child")
      ?.focus({ preventScroll: true });
  }, []);
  const enter = (what: "clip" | "game") => {
    film.pause();
    enlarge(what);
  };
  const [inClip, inGame] = useMemo(
    () => [
      { back, whole: false },
      { back, whole: true },
    ],
    [back],
  );
  const open = () => {
    if (full) return full();
    if (!recorded || wide) return fullscreen();
    enter("clip");
  };
  const speed = slow ? "Normal speed" : "Half speed";
  return (
    <div
      ref={frame}
      className={`hone-clip ${className}`}
      data-wide={wide || undefined}
    >
      <FilmStyles href={href} />
      <section
        className="hone-clip__cut"
        ref={near}
        data-film={film.source.id}
        aria-label={label}
      >
        {/* Under a drawing the film takes no focus. */}
        <section
          className="hone-clip__film"
          inert={hidden}
          ref={stand}
          tabIndex={-1}
          aria-label="Film"
        >
          <Reel
            film={film}
            label={label}
            picture={picture}
            draws={draws}
            out={out}
          />
        </section>
        {over}
        {!hidden && !gone && (
          <div className="hone-clip__keys" data-full>
            {/* A menu opens under a film that fills the screen. */}
            {wide ? (
              <button
                type="button"
                className="hone-clip__key"
                aria-label="Half speed"
                aria-pressed={slow}
                onClick={() => slowly(!slow)}
              >
                0.5×
              </button>
            ) : (
              <Menu
                label="More"
                trigger={
                  <button
                    type="button"
                    className="hone-clip__key"
                    aria-label="More"
                    title="More"
                  >
                    <Ellipsis aria-hidden />
                  </button>
                }
              >
                <MenuItem onClick={() => slowly(!slow)}>{speed}</MenuItem>
                {recorded && (
                  <MenuItem onClick={() => enter("game")}>
                    Watch in the game
                  </MenuItem>
                )}
                {more}
              </Menu>
            )}
            <FullScreenButton
              wide={wide}
              onClick={open}
              className="hone-clip__key"
            />
          </div>
        )}
      </section>
      {hidden && bar}
      {!hidden && (
        <>
          <FilmRuler
            film={film}
            label="Time of the clip"
            bare={gone}
            bleed
            end={step && step.count > 1 && <Steps {...step} />}
          />
          {print && !gone && <Jersey film={film} print={print} />}
          {children}
        </>
      )}
      {large && recorded && (
        <div className="hone-clip__whole">
          <OpensWide value={large === "game" ? inGame : inClip}>
            {recorded(
              <Instead
                go={() => {
                  enlarge(undefined);
                  expand(true);
                }}
              />,
            )}
          </OpensWide>
        </div>
      )}
    </div>
  );
}
