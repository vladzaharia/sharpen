import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useSignal } from "../../../offline/signal";
import { Picture } from "./picture";
import { type Playhead, useFilmValue } from "./playhead";

/** Who waits for a picture, first come first. */
const line: string[] = [];
const waiting = new Set<() => void>();
const watch = (listener: () => void) => {
  waiting.add(listener);
  return () => void waiting.delete(listener);
};
const tell = () => {
  for (const listener of [...waiting]) listener();
};

function useTurn(wants: boolean) {
  const id = useId();
  const first = useSyncExternalStore(
    watch,
    () => line[0] === id,
    () => false,
  );
  useEffect(() => {
    if (!wants) return;
    line.push(id);
    tell();
    return () => {
      line.splice(line.indexOf(id), 1);
      tell();
    };
  }, [wants, id]);
  return wants && first;
}

/** One second of a film kept as a picture, so that the film can be let go. It
 * is the film itself while that plays. One picture is taken at a time. */
const plain = { still: true };

export function Shot({
  film,
  takes,
  plays,
}: {
  film: Playhead;
  /** Takes the picture where the playhead stands. */
  takes: boolean;
  plays?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [taken, setTaken] = useState<Playhead>();
  const online = useSignal().on;
  const trouble = useFilmValue(film, (state) => state.trouble);
  const kept = taken === film;
  const stuck = !!trouble && !(trouble === "signal" && online);
  const turn = useTurn(takes && !plays && !kept && !stuck);
  useEffect(() => {
    if (!turn) return;
    film.open();
    // A film that never answers does not hold up the others.
    const late = setTimeout(() => film.fail("failed"), 20_000);
    return () => clearTimeout(late);
  }, [turn, film]);

  function take(layers: Iterable<HTMLCanvasElement>) {
    const to = canvas.current;
    const context = to?.getContext("2d");
    if (!to || !context || film.state.playing) return;
    let first = true;
    for (const layer of layers) {
      if (first) {
        to.width = layer.width;
        to.height = layer.height;
        first = false;
      }
      context.drawImage(layer, 0, 0, to.width, to.height);
    }
    if (!first) setTaken(film);
  }

  return (
    <>
      <canvas
        ref={canvas}
        className="hone-shot"
        data-of={kept ? film.source.id : undefined}
        hidden={!kept}
        aria-hidden
      />
      {(plays || turn) && <Picture film={film} view={plain} taken={take} />}
    </>
  );
}
