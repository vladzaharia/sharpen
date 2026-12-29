import { Play } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useReducedMotion } from "../../../../packages/ui/src";
import { ICE } from "../../../../packages/ui/src/ice";
import type { Scene } from "../../../../src/training/motion";
import { LessonView } from "../../../ice/lesson/view";
import { useSignal } from "../../../offline/signal";
import { iceStyle } from "../lesson/ice";
import { useJerseys } from "../lesson/jersey";
import type { usePlayback } from "../lesson/playback";
import { Rink } from "../lesson/rink";
import { LessonStyles } from "../lesson/styles";
import type { FilmPictureProps } from "./engine";
import { Picture } from "./picture";
import { useFilmValue } from "./playhead";
import href from "./reel.css?url";
import { useStops } from "./stops";
import { FilmStyles } from "./styles";

type Frame = {
  /** Runs on to the edges of its page or block. */
  bleed?: boolean;
};
const frame = (bleed?: boolean, more = "") =>
  `hone-reel${bleed ? " hone-reel--bleed" : ""}${more}`;

const troubles = {
  signal: "Film needs a signal",
  failed: "Film didn’t load",
  gone: "Film no longer available",
  format: "This clip can’t play on this device",
} as const;

/** The film from edge to edge, cut above and below. Its controls are under it:
 * put `FilmRuler` right after it. */
const connection = (changed: () => void) => {
  addEventListener("online", changed);
  addEventListener("offline", changed);
  return () => {
    removeEventListener("online", changed);
    removeEventListener("offline", changed);
  };
};

export function Reel({
  film,
  view,
  net,
  label,
  picture,
  draws,
  height,
  bleed,
  out,
  children,
}: Frame &
  FilmPictureProps & {
    /** What the film shows: "Sunday, your entry". */
    label: string;
    /** The address of a picture that stands there until the film does. */
    picture?: string;
    /** Loads the film when it comes into view, to show where it stands. */
    draws?: boolean;
    /** Its height in CSS. A desktop keeps at least 420 px. */
    height?: string;
    /** The way out when the film was taken away. */
    out?: ReactNode;
    /** What belongs on the picture. It comes with the pointer or a press. */
    children?: ReactNode;
  }) {
  const box = useRef<HTMLDivElement>(null);
  const reel = useRef<HTMLElement>(null);
  const playing = useFilmValue(film, (state) => state.playing);
  const loading = useFilmValue(film, (state) => state.loading);
  const shown = useFilmValue(film, (state) => state.shown);
  const failed = useFilmValue(film, (state) => state.trouble);
  // The signal hears of a lost connection only from a request that failed, and
  // a film is not one of those.
  const connected = useSyncExternalStore(
    connection,
    () => navigator.onLine,
    () => true,
  );
  const online = useSignal().on && connected;
  const [over, setOver] = useState(0);
  useStops(box, playing, film.pause);
  // A film that waited for the signal shows where it stood when that is back.
  const trouble = failed === "signal" && online ? undefined : failed;
  const off = trouble ?? (!online && !shown ? "signal" : undefined);

  useEffect(() => {
    const element = box.current;
    if (!draws || !online || !element) return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.at(-1)?.isIntersecting) return;
      observer.disconnect();
      film.open();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [film, draws, online]);
  useEffect(() => {
    if (!over) return;
    const timer = setTimeout(() => setOver(0), 3000);
    return () => clearTimeout(timer);
  }, [over]);

  /** The button that was pressed goes away, so the focus stays with the film. */
  const press = (act: () => void) => {
    act();
    reel.current?.focus({ preventScroll: true });
  };

  return (
    <section
      ref={reel}
      className={frame(bleed)}
      aria-label={label}
      tabIndex={-1}
    >
      <FilmStyles href={href} />
      <div
        ref={box}
        className="hone-reel__cut"
        style={height ? ({ "--reel": height } as CSSProperties) : undefined}
        data-shown={shown ? "" : undefined}
        data-net={net?.shows}
        data-over={over ? "" : undefined}
        onPointerDown={() => setOver(Date.now())}
      >
        {picture && !shown && (
          <img className="hone-reel__still" src={picture} alt="" />
        )}
        <Picture film={film} view={view} net={net} />
        {!shown && !off && !playing && !loading && (
          <button
            type="button"
            className="hone-reel__play"
            aria-label={`Play ${label}`}
            onClick={() => press(() => film.play())}
          >
            <span>
              <Play size={28} strokeWidth={2.6} aria-hidden />
            </span>
          </button>
        )}
        {children !== undefined && (
          <div className="hone-reel__over">{children}</div>
        )}
        {loading && !off && (
          <span className="hone-reel__wait" role="status">
            <span className="sr-only">Loading film</span>
          </span>
        )}
        {off && (
          <p className="hone-reel__off" role="status">
            {troubles[off]}
            {off === "failed" && (
              <button type="button" onClick={() => press(() => film.retry())}>
                Try again
              </button>
            )}
            {off === "gone" && out}
          </p>
        )}
      </div>
    </section>
  );
}

/** A drill that plays, drawn on the ice. Its controls are under it: put
 * `DrillRuler` right after it. It needs no signal. */
export function DrillReel({
  scene,
  playback,
  path,
  wrong,
  bleed,
  plays,
  three,
  turned,
  calls = true,
}: Frame & {
  scene: Scene;
  /** The other way of the same drill: both are drawn in one cut. */
  turned?: Scene;
  /** From `usePlayback(scene, slow)`; the ruler and the steps share it. */
  playback: ReturnType<typeof usePlayback>;
  /** The whole way of the skater and the puck. */
  path?: boolean;
  /** The mistake: its way is broken and crossed out. */
  wrong?: boolean;
  /** Plays once by itself when it is in view. */
  plays?: boolean;
  /** Writes what they call out on the ice. A small picture has no room for it. */
  calls?: boolean;
  /** Only the full drill viewer supplies a reviewed pair. */
  three?: { other: Scene; onShown(shown: boolean): void; failure(): void };
}) {
  const { stage, time, playing, pause } = playback;
  const kit = useJerseys();
  const other = three?.other;
  const lesson = useMemo(
    () => ({ scene, kit, wrong, other }),
    [scene, kit, wrong, other],
  );
  const guides = !!path || (time === 0 && !playing);
  const near = useMemo(() => (turned ? [turned] : []), [turned]);
  const rink = (
    <Rink
      scene={scene}
      time={time}
      path={guides}
      calls={calls}
      wrong={wrong}
      near={near}
    />
  );
  const still = useReducedMotion();
  const began = useRef<Scene>(undefined);
  useStops(stage, playing, pause);
  const begin = useEffectEvent(() => {
    if (began.current === scene) return;
    began.current = scene;
    playback.play();
  });
  useEffect(() => {
    const element = stage.current;
    if (!plays || still || !element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if ((entries.at(-1)?.intersectionRatio ?? 0) >= 0.6) begin();
      },
      { threshold: 0.6 },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [plays, still, stage]);
  return (
    <fieldset
      ref={stage}
      className={frame(bleed, " hone-reel--drill")}
      aria-label={scene.title}
      style={{ ...iceStyle, "--sheet": ICE.sheet } as CSSProperties}
    >
      <LessonStyles />
      <FilmStyles href={href} />
      <div className="hone-reel__cut">
        {three ? (
          <LessonView
            lesson={lesson}
            time={time}
            guides={guides}
            play={playing ? pause : playback.play}
            label={`${playing ? "Pause" : "Play"}: ${scene.title}`}
            onShown={three.onShown}
            failure={three.failure}
          >
            {rink}
          </LessonView>
        ) : (
          rink
        )}
      </div>
    </fieldset>
  );
}
