import { ChevronLeft, ChevronRight, Play, Route, X } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Poster } from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
import type { Pair } from "../../../src/training/motion";
import { useRinkBar } from "../../ice/controls";
import { lessonColors, scriptFor } from "../../ice/lesson/plays";
import { type Pane, PaneContext } from "../../shell/frame";
import { Styles } from "../../shell/styles";
import css from "./drill-page.css?url";
import { DrillReel, DrillRuler } from "./film";
import { FullScreenButton, useFullScreen } from "./full-screen";
import { stopPlayback } from "./lesson";
import { rinkCue, useJerseys } from "./lesson/jersey";
import { Legend } from "./lesson/lesson";
import { phaseAt, usePlayback } from "./lesson/playback";
import { posterLines } from "./library-words";

// A tablet can gain or lose its side pane when it turns. Keep the
// fullscreen drill in the same DOM tree until it returns to the page.
const HoldPane = createContext<((pane: Pane | null) => void) | null>(null);
export function DrillLayout({ children }: { children: ReactNode }) {
  const pane = useContext(PaneContext);
  const [held, hold] = useState<Pane | null>(null);
  return (
    <HoldPane value={hold}>
      <PaneContext value={held ?? pane}>{children}</PaneContext>
    </HoldPane>
  );
}

type Way = "show" | "avoid";
/** One word for the mistake, wherever a drill is drawn. */
const NOT_THIS = "Not this";

/** A drill and its mistake on one clock: what is on the ice, and how it runs. */
export function useDrillFilm(pair: Pair) {
  const [way, set] = useState<Way>("show");
  const [slow, setSlow] = useState(false);
  const [path, setPath] = useState(true);
  const spatial = useMemo(
    () =>
      (typeof document === "undefined" ||
        typeof WebGL2RenderingContext !== "undefined") &&
      !!scriptFor(pair.show) &&
      !!scriptFor(pair.avoid),
    [pair],
  );
  const scene = pair[way];
  const playback = usePlayback(scene, slow);
  const turn = (next: Way) => {
    stopPlayback();
    playback.seek(0);
    set(next);
  };
  const wrong = way === "avoid";
  return {
    way,
    wrong,
    turn,
    scene,
    playback,
    slow,
    setSlow,
    path,
    setPath,
    spatial,
    other: pair[wrong ? "show" : "avoid"],
  };
}
type Film = ReturnType<typeof useDrillFilm>;

/** Small boards keep their own layout and clock. Only load the Playbook
 * renderer after a press, and only for a complete pair of movements. */
export function DrillPreview({
  drill: { pair, title },
  board = false,
}: {
  drill: { pair: Pair; title: string };
  board?: boolean;
}) {
  const film = useDrillFilm(pair);
  if (film.spatial)
    return (
      <DrillFilm
        film={film}
        name={title}
        bleed
        preview={board ? "board" : "reel"}
      />
    );
  return (
    <>
      <DrillReel
        scene={film.scene}
        turned={film.other}
        playback={film.playback}
        path={board}
        calls={false}
        bleed
        plays
      />
      {!board && (
        <DrillRuler
          scene={film.scene}
          playback={film.playback}
          label={title}
          bleed
        />
      )}
    </>
  );
}

/** The words of a drill's button: what it does, and the minutes at its end. */
export function StartWords({ minutes }: { minutes: number }) {
  return (
    <>
      <Styles href={css} />
      <Play aria-hidden /> Start drill{" "}
      <b className="hone-drill-page__mins">{minutes} min</b>
    </>
  );
}

/** The ice, its time, the head with the two ways and the three moments. The
 * drill page, the pane and a running session all show a drill with this. */
export function DrillFilm({
  film,
  name,
  bleed,
  preview,
  titled: Titled,
  lead,
  start,
  children,
}: {
  film: Film;
  name: string;
  /** Runs on to the edges of its page or sheet. */
  bleed?: boolean;
  preview?: "board" | "reel";
  /** The drill's name is the large word, its cue the line beneath. Without
   * it the cue is large, as a running session wants it. */
  titled?: "h1" | "h2" | "h3";
  /** The page says the name: its cue is the large word, this line beneath. */
  lead?: string;
  /** What starts it, straight under its name. */
  start?: ReactNode;
  /** What one can do with it, after its moments. */
  children?: ReactNode;
}) {
  const { way, wrong, turn, scene, playback, path } = film;
  const [view, setView] = useState<"above" | "three">("above");
  const [shown, setShown] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const { wide, fullscreen, expand } = useFullScreen(frame);
  // On wider rinks the step is already above the ice.
  useRinkBar(frame, wide, "(width <= 560px)");
  // Fullscreen takes this film out of the scrollable page. A turn can
  // also move the very same rink into or out of the side pane.
  const back = useRef(false);
  useLayoutEffect(() => {
    if (wide) {
      back.current = true;
      return;
    }
    if (!back.current) return;
    const rink = frame.current?.querySelector(
      preview ? ".hone-reel" : ".hone-drill-page__rink",
    );
    if (!rink) return;
    // The pane has restored its own scroll by the first inline layout.
    const returned = new ResizeObserver(() => {
      returned.disconnect();
      back.current = false;
      const { top, bottom, height } = rink.getBoundingClientRect();
      // Steps scrolls below a heading. Centering a taller rink there
      // would hide the button needed to open it again.
      const sheet = rink.closest(".layer-body")?.getBoundingClientRect();
      const start = Math.max(0, sheet?.top ?? 0);
      const end = Math.min(innerHeight, sheet?.bottom ?? innerHeight);
      if (top >= start && bottom <= end) return;
      rink.scrollIntoView({
        block: height > end - start ? "start" : "center",
        inline: "nearest",
        behavior: "instant",
      });
    });
    returned.observe(rink);
    return () => returned.disconnect();
  }, [wide, preview]);
  const small = !!preview && !wide;
  // A compact board's caption always describes the recommended play.
  useLayoutEffect(() => {
    if (small && wrong) turn("show");
  }, [small, wrong, turn]);
  const hold = useContext(HoldPane);
  const pane = useContext(PaneContext);
  useLayoutEffect(() => {
    if (!wide || !hold) return;
    hold(pane);
    return () => hold(null);
  }, [wide, hold, pane]);
  const kit = useJerseys();
  const title = rinkCue(scene.title, scene, kit);
  return (
    <div
      ref={frame}
      className={small ? "hone-drill-page__preview" : "hone-drill-page__film"}
      data-full={wide || undefined}
      data-bleed={bleed || undefined}
      data-wrong={wrong || undefined}
      data-spatial={film.spatial || undefined}
      data-lead={lead ? "" : undefined}
    >
      <Styles href={css} />
      <div className="hone-drill-page__rink">
        <DrillReel
          scene={scene}
          turned={film.other}
          calls={!small}
          playback={playback}
          three={
            film.spatial && (preview ? wide : view === "three")
              ? {
                  other: film.other,
                  onShown: setShown,
                  failure: () => {
                    if (wide) expand(false);
                    setView("above");
                  },
                }
              : undefined
          }
          path={small ? preview === "board" : path}
          wrong={wrong}
          bleed={bleed}
          plays
        />
        <div className="hone-drill-page__playback">
          {(!small || preview !== "board") && (
            <DrillRuler
              scene={scene}
              playback={playback}
              label={small ? name : `${name}, time`}
              bleed={bleed && !wide}
            />
          )}
          {wide && (
            <>
              <button
                type="button"
                aria-label="Half speed"
                title="Half speed"
                aria-pressed={film.slow}
                onClick={() => film.setSlow(!film.slow)}
              >
                ½×
              </button>
              <button
                type="button"
                aria-label="Show full path"
                title="Show full path"
                aria-pressed={path}
                onClick={() => film.setPath(!path)}
              >
                <Route aria-hidden size={20} />
              </button>
            </>
          )}
        </div>
        {!wide && !preview && (
          <Legend scene={scene} colors={shown ? lessonColors : undefined} />
        )}
        {(small || shown || wide) && (
          <FullScreenButton
            preview={small}
            className="hone-drill-page__full"
            wide={wide}
            onClick={fullscreen}
          />
        )}
      </div>
      {!small && (
        <div className="hone-drill-page__act">
          {!wide && Titled && (
            <div className="hone-drill-page__named">
              <Titled className="hone-drill-page__point">{name}</Titled>
              <p className="hone-drill-page__cue">
                {wrong && (
                  <span className="hone-drill-page__no">
                    <X aria-hidden /> {NOT_THIS}
                  </span>
                )}{" "}
                {title}
              </p>
            </div>
          )}
          {!wide && lead && (
            <div className="hone-drill-page__named">
              {wrong && (
                <p className="hone-drill-page__cue hone-drill-page__no">
                  <X aria-hidden /> {NOT_THIS}
                </p>
              )}
              <Poster as="p" lines={posterLines(title)} cap={0.2} />
              <p className="hone-drill-page__cue">{lead}</p>
            </div>
          )}
          {!wide && start}
          {!wide && !Titled && !lead && (
            <h2 className="hone-drill-page__point">
              {wrong ? (
                <>
                  <span className="hone-drill-page__no">
                    <X aria-hidden /> {NOT_THIS}
                  </span>
                  <span className="hone-drill-page__what">{title}</span>
                </>
              ) : (
                title
              )}
            </h2>
          )}
          <div className="hone-drill-page__way">
            <Slab
              label="Which way"
              options={[
                { value: "show", label: "Do this" },
                { value: "avoid", label: NOT_THIS },
              ]}
              value={way}
              onChange={turn}
            />
            {film.spatial && !wide && (
              <Slab
                label="Rink view"
                lead
                options={[
                  { value: "above", label: "From above" },
                  { value: "three", label: "3D" },
                ]}
                value={view}
                onChange={setView}
              />
            )}
          </div>
          <Beats film={film} wide={wide} />
          {!wide && children}
        </div>
      )}
    </div>
  );
}

/** The three moments; the one on the ice is lit, and pressing one goes there. */
function Beats({
  film: { scene, playback },
  wide,
}: {
  film: Film;
  wide: boolean;
}) {
  const now = phaseAt(scene, playback.time);
  const kit = useJerseys();
  const seek = (at: number) => playback.seek([0, scene.decision, 100][at] ?? 0);
  if (wide) {
    const cue = rinkCue(scene.beats[now], scene, kit);
    return (
      <div className="hone-drill-page__step">
        <button
          type="button"
          aria-label="Previous step"
          disabled={now === 0}
          onClick={() => seek(now - 1)}
        >
          <ChevronLeft aria-hidden />
        </button>
        <span>{cue}</span>
        <b title={cue}>
          {now + 1} / {scene.beats.length}
        </b>
        <button
          type="button"
          aria-label="Next step"
          disabled={now === 2}
          onClick={() => seek(now + 1)}
        >
          <ChevronRight aria-hidden />
        </button>
      </div>
    );
  }
  return (
    <ol className="hone-drill-page__beats">
      {scene.beats.map((beat, at) => (
        <li key={beat} data-lit={at === now || undefined}>
          <button
            type="button"
            aria-current={at === now ? "step" : undefined}
            onClick={() => seek(at)}
          >
            {rinkCue(beat, scene, kit)}
          </button>
        </li>
      ))}
    </ol>
  );
}
