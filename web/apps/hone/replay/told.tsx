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
import {
  Drawings,
  drawnBy,
  drawnIn,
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
  pick(name: "film" | "above"): void;
  small(shapes: Shape[], bare?: boolean): ReactNode;
};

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
  const [stop, setStop] = useState<{ clip: string; since: number }>();
  const was = useRef<number>(undefined);
  const ran = useRef(new Set<string>());
  const turned = useRef(false);

  const meet = useEffectEvent(() => {
    const before = was.current;
    was.current = seconds;
    for (const { cue, at } of told) {
      if (at === undefined) continue;
      if (seconds < at - 0.5) ran.current.delete(cue.clip);
      if (
        !playing ||
        off ||
        desk.again ||
        before === undefined ||
        ran.current.has(cue.clip) ||
        !ranOver(at, before, seconds)
      )
        continue;
      ran.current.add(cue.clip);
      was.current = at;
      desk.go(at, true);
      setStop({ clip: cue.clip, since: performance.now() });
      if (!filmed && pictures.shown === "film") {
        turned.current = true;
        pictures.pick("above");
      }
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
    over: here && shapes && (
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
