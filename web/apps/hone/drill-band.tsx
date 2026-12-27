import { X } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { Slab } from "../../../packages/ui/src/slab";
import type { Pair } from "../../../src/training/motion";
import { lessonColors, scriptFor } from "../../ice/lesson/plays";
import { Styles } from "../../shell/styles";
import css from "./drill-page.css?url";
import { DrillReel, DrillRuler } from "./film";
import { stopPlayback } from "./lesson";
import { rinkCue, useJerseys } from "./lesson/jersey";
import { Legend } from "./lesson/lesson";
import { phaseAt, usePlayback } from "./lesson/playback";

type Way = "show" | "avoid";
/** One word for the mistake, wherever a drill is drawn. */
const NOT_THIS = "Not this";

/** A drill and its mistake on one clock: what is on the ice, and how it runs. */
export function useDrillFilm(pair: Pair) {
  const [way, set] = useState<Way>("show");
  const [slow, setSlow] = useState(false);
  const [path, setPath] = useState(true);
  const spatial = useMemo(
    () => !!scriptFor(pair.show) && !!scriptFor(pair.avoid),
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

/** The ice, its time, the head with the two ways and the three moments. The
 * drill page, the pane and a running session all show a drill with this. */
export function DrillFilm({
  film,
  name,
  bleed,
  children,
}: {
  film: Film;
  name: string;
  /** Runs on to the edges of its page or sheet. */
  bleed?: boolean;
  /** What one can do with it, after its moments. */
  children?: ReactNode;
}) {
  const { way, wrong, turn, scene, playback, path } = film;
  const [view, setView] = useState<"above" | "three">("above");
  const [shown, setShown] = useState(false);
  const kit = useJerseys();
  const title = rinkCue(scene.title, scene, kit);
  return (
    <div
      className="hone-drill-page__film"
      data-bleed={bleed || undefined}
      data-wrong={wrong || undefined}
      data-spatial={film.spatial || undefined}
    >
      <Styles href={css} />
      <div className="hone-drill-page__rink">
        <DrillReel
          scene={scene}
          playback={playback}
          three={
            film.spatial && view === "three"
              ? {
                  other: film.other,
                  onShown: setShown,
                  failure: () => setView("above"),
                }
              : undefined
          }
          path={path}
          wrong={wrong}
          bleed={bleed}
          plays
        />
        <DrillRuler
          scene={scene}
          playback={playback}
          label={`${name}, time`}
          bleed={bleed}
        />
        <Legend scene={scene} colors={shown ? lessonColors : undefined} />
      </div>
      <div className="hone-drill-page__act">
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
          {film.spatial && (
            <Slab
              label="Rink view"
              options={[
                { value: "above", label: "From above" },
                { value: "three", label: "3D" },
              ]}
              value={view}
              onChange={setView}
            />
          )}
        </div>
        <Beats film={film} />
        {children}
      </div>
    </div>
  );
}

/** The three moments; the one on the ice is lit, and pressing one goes there. */
function Beats({ film: { scene, playback } }: { film: Film }) {
  const now = phaseAt(scene, playback.time);
  const kit = useJerseys();
  return (
    <ol className="hone-drill-page__beats">
      {scene.beats.map((beat, at) => (
        <li key={beat} data-lit={at === now || undefined}>
          <button
            type="button"
            aria-current={at === now ? "step" : undefined}
            onClick={() => {
              stopPlayback();
              playback.seek([0, scene.decision, 100][at] ?? 0);
            }}
          >
            {rinkCue(beat, scene, kit)}
          </button>
        </li>
      ))}
    </ol>
  );
}
