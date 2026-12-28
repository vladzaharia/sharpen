// What a Captain or Alternate sent the reader on this film: the film stops at the
// drawn second with the drawing on it, and goes on when the reader lets it.
import { Play } from "lucide-react";
import {
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { useReducedMotion } from "../../../../packages/ui/src";
import type { Shape } from "../../../../src/team/coaching/clip-drawing";
import type { ClipCue } from "../../../../src/team/coaching/clip-sends";
import { Cues } from "../review/clip-send";
import { ReadContext } from "./context";
import { footOnRink } from "./drawing";
import {
  ahead,
  atFirst,
  Drawings,
  drawnBy,
  drawnIn,
  groundOf,
  myFindings,
  ranOver,
  toldOn,
} from "./drawings";
import type { Eye } from "./eye";
import { Flag, Ink } from "./ink";
import type { Desk } from "./use-desk";

/** The film as it is on screen: as much of it as the stop needs. */
type Pictures = {
  shown: string;
  /** The rink from above can stand in place of the film. */
  rises: boolean;
  /** What the film needs to say where its ice lies. */
  lines?: unknown;
  pick(name: "film" | "above"): void;
  small(shapes: Shape[], bare?: boolean): ReactNode;
};

/** Whose record holds the ice under a clip with a drawing. The film is asked
 * first whether it has one, so nothing is asked for that is refused. */
export function useGround(): string | undefined {
  const of = useContext(Drawings);
  const read = useContext(ReadContext);
  const reel = useMemo(() => groundOf(of), [of]);
  const [found, find] = useState<string>();
  useEffect(() => {
    if (!reel || !read) return;
    const stop = new AbortController();
    read(reel, {}, stop.signal).then(
      (film) => {
        if (!stop.signal.aborted && film.headers.get("X-Replay-Record") === "1")
          find(reel);
      },
      // The drawing is then shown on a rink of its own.
      () => {},
    );
    return () => stop.abort();
  }, [reel, read]);
  return found === reel ? found : undefined;
}

export function useTold({
  desk,
  eye,
  pictures,
  filmed,
  off,
}: {
  desk: Desk;
  eye: Eye;
  pictures: Pictures;
  /** The film says where its ice lies. */
  filmed: boolean;
  /** Somebody draws. */
  off: boolean;
}) {
  const of = useContext(Drawings);
  const told = useMemo(() => toldOn(of), [of]);
  const { seconds, playing } = desk.state;
  // The one the film stopped at by itself, and when.
  const [stop, setStop] = useState<{
    clip: string;
    since: number;
    /** It stopped with the drawing on a rink of its own, and keeps it. */
    flat: boolean;
  }>();
  const was = useRef<number>(undefined);
  const ran = useRef(new Set<string>());
  const turned = useRef(false);

  /** Nothing on screen says where the ice is. */
  const lost =
    pictures.shown === "film"
      ? !filmed || !pictures.lines
      : pictures.shown !== "above";
  const halt = (cue: ClipCue, at: number) => {
    ran.current.add(cue.clip);
    was.current = at;
    desk.go(at, true);
    const rises = lost && pictures.shown === "film" && pictures.rises;
    setStop({
      clip: cue.clip,
      since: performance.now(),
      flat: lost && !rises,
    });
    if (rises) {
      turned.current = true;
      pictures.pick("above");
    }
  };
  const meet = useEffectEvent(() => {
    const before = was.current ?? (of?.clip ? seconds : undefined);
    was.current = seconds;
    for (const { cue, marker, at } of told) {
      if (at === undefined) continue;
      if (ahead(at, before, seconds)) ran.current.delete(cue.clip);
      if (
        !playing ||
        off ||
        desk.again ||
        before === undefined ||
        ran.current.has(cue.clip) ||
        !ranOver(
          at,
          before,
          seconds,
          of?.clip ? marker.replay?.start : undefined,
        )
      )
        continue;
      halt(cue, at);
      return;
    }
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: with every second of the film
  useEffect(() => meet(), [seconds, playing]);

  const here =
    off || playing || desk.again
      ? undefined
      : told.find(
          ({ at }) => at !== undefined && Math.abs(at - seconds) <= 0.06,
        );
  const own = !!here && stop?.clip === here.cue.clip;
  const shapes = here?.cue.drawing?.shapes;
  const flat = (own && stop?.flat) || lost;

  const goOn = useEffectEvent(() => {
    setStop(undefined);
    if (turned.current && pictures.shown === "above") pictures.pick("film");
    turned.current = false;
  });
  // Playing again, or somewhere else: the drawing is gone with it.
  const from = told.find(({ cue }) => cue.clip === stop?.clip)?.at;
  const left =
    from !== undefined && Math.abs(seconds - from) > (playing ? 0.15 : 0.5);
  useEffect(() => {
    if (left) goOn();
  }, [left]);

  const calm = useReducedMotion();
  const again = useRef(() => {});
  const since = own && !calm ? stop?.since : undefined;
  const count = shapes?.length ?? 0;
  useEffect(() => {
    if (since === undefined) return;
    let frame = 0;
    const step = () => {
      again.current();
      if (performance.now() - since < drawnIn(count))
        frame = requestAnimationFrame(step);
    };
    step();
    return () => cancelAnimationFrame(frame);
  }, [since, count]);

  function watch(cue: ClipCue) {
    const one = told.find((t) => t.cue.clip === cue.clip);
    const start = one?.marker.replay?.start;
    if (start === undefined) return;
    if (one?.at !== undefined && atFirst(one.at, start))
      return halt(cue, one.at);
    ran.current.delete(cue.clip);
    was.current = undefined;
    desk.go(one?.at === undefined ? start : Math.max(start, one.at - 4));
    if (!playing) desk.toggle();
  }

  return {
    /** The film has to say where its ice lies while a drawing is on it. */
    shows: !!shapes,
    /** It stopped by itself: turned, the keys stay away from the drawing. */
    stopped: own,
    shapes,
    marks: told.flatMap(({ at }) => at ?? []),
    over:
      here && shapes && flat ? (
        <div className="hone-draw__flat">
          {pictures.small(shapes, true)}
          <p
            className="hone-draw__plate"
            data-foot={footOnRink(shapes, { length: 200, width: 85 })}
          >
            From {here.cue.from}
          </p>
        </div>
      ) : (
        here &&
        shapes && (
          <>
            <Ink
              eye={eye}
              shapes={shapes}
              drawn={
                since === undefined
                  ? undefined
                  : (i) => drawnBy(performance.now() - since)(i)
              }
              again={again}
            />
            <Flag eye={eye} shapes={shapes}>
              From {here.cue.from}
            </Flag>
          </>
        )
      ),
    said: (
      <p className="sr-only" role="status" data-stopped-said>
        {own && here && `Stopped. Drawing from ${here.cue.from}`}
      </p>
    ),
    play: own && (
      <button
        type="button"
        className="hone-draw__goon"
        aria-label="Play"
        onClick={desk.toggle}
      >
        <Play aria-hidden />
      </button>
    ),
    card: of?.game && !!told.length && (
      <Cues
        surface={of.surface}
        findings={myFindings(of)}
        game={of.game}
        watch={watch}
        drawn={(cue) => cue.drawing && pictures.small(cue.drawing.shapes, true)}
      />
    ),
  };
}
