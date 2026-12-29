import {
  memo,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import {
  type ReplayIndex,
  type ReplayTick,
  validReplayMap,
} from "../../../../src/team/coaching/replay-format";
import type { ViewerPrint } from "../../../../src/team/coaching/replay-print";
import type { Playhead } from "../film";
import { useFilmValue } from "../film";
import { Ice } from "../lesson/ice";
import { Skater } from "../lesson/jersey";
import { type ClipMap, clipMap, placeAt, view, windowOf } from "./clip-map";
import { ReadContext, type ReadReplay } from "./context";
import { askAgain, refused } from "./route-load";
import { validIndex } from "./timeline";

type Part = { start: number; ticks: ReplayTick[] };
type Stretch = { id: string; start: number; end: number };

function onSignal(change: () => void) {
  addEventListener("online", change);
  addEventListener("offline", change);
  return () => {
    removeEventListener("online", change);
    removeEventListener("offline", change);
  };
}

/** What was read stays as long as the right to read it does. */
const read = new WeakMap<ReadReplay, Map<string, Part[]>>();
const keyOf = ({ id, start, end }: Stretch) => [id, start, end].join();

async function partsOf(
  load: ReadReplay,
  stretch: Stretch,
  signal: AbortSignal,
): Promise<Part[]> {
  const { id, start, end } = stretch;
  const index: unknown = await (await load(id, {}, signal)).json();
  if (!validIndex(index) || !index.lens) return [];
  const parts = await Promise.all(
    index.parts
      .filter(
        (part: ReplayIndex["parts"][number]) =>
          !part.plain && part.start < end && part.start + part.seconds > start,
      )
      .map(async (part) => {
        const ticks: unknown = await (
          await load(id, { part: part.index, map: 1 }, signal)
        ).json();
        return validReplayMap(ticks, part)
          ? [{ start: part.start, ticks }]
          : [];
      }),
  );
  return parts.flat();
}

/** The play of a clip from above, at the second where its film stands.
 * Without positions the picture of its drill has the place. */
export function ClipIce({
  film,
  own,
  label,
  whole,
  children,
}: {
  film: Playhead;
  own?: ViewerPrint;
  label: string;
  /** All of the ice's width stands in a lower frame. */
  whole?: boolean;
  /** What stands here when nobody was seen on the ice. */
  children?: ReactNode;
}) {
  const load = useContext(ReadContext);
  const online = useSyncExternalStore(onSignal, () => navigator.onLine);
  const { source } = film;
  const [saved, save] = useState<{ source: typeof source; parts: Part[] }>();
  const known = load && read.get(load)?.get(keyOf(source));
  const parts =
    known ?? (saved?.source === source ? saved.parts : load ? undefined : []);
  const missing = parts === undefined;

  useEffect(() => {
    if (!load || !missing) return;
    const controller = new AbortController();
    const { signal } = controller;
    let tries = 0;
    const ask = () =>
      void partsOf(load, source, signal)
        .then((parts) => {
          if (signal.aborted) return;
          const all = read.get(load) ?? new Map<string, Part[]>();
          read.set(load, all.set(keyOf(source), parts));
          save({ source, parts });
        })
        .catch((error) => {
          if (signal.aborted) return;
          if (refused(error) || !askAgain(signal, tries++, ask))
            save({ source, parts: [] });
        });
    ask();
    return () => controller.abort();
  }, [load, source, missing]);

  const { number, color } = own ?? {};
  const map = useMemo(
    () =>
      parts &&
      clipMap(
        parts,
        source,
        number === undefined ? undefined : { number, color },
      ),
    [parts, source, number, color],
  );
  if (parts && !map && !children) return null;
  // Without a signal the positions may never come.
  const still = !map && (parts || !online) ? children : undefined;
  return (
    <div className="hone-home__ice" data-map={map ? "" : undefined}>
      {still || <Sheet {...{ film, map, label, whole }} />}
    </div>
  );
}

function Sheet({
  film,
  map,
  label,
  whole,
}: {
  film: Playhead;
  map?: ClipMap;
  label: string;
  whole?: boolean;
}) {
  const left = useMemo(() => map && windowOf(map), [map]);
  const seconds = useFilmValue(film, (state) => state.seconds);
  return (
    <svg
      // An empty sheet is no play yet, so it has no name.
      role={map ? "img" : undefined}
      aria-label={map ? label : undefined}
      aria-hidden={map ? undefined : true}
      viewBox={`0 ${-view.edge} ${view.width} ${view.height}`}
      preserveAspectRatio={whole ? "xMidYMid meet" : "xMidYMid slice"}
    >
      <g transform={`translate(${left ? -left(seconds) : view.edge} 0)`}>
        <Ice width={view.width * 2.4} />
        {map && <Players {...{ map, seconds, whole }} />}
      </g>
    </svg>
  );
}

const line = (spots: readonly (readonly [number, number, number])[]) =>
  spots.map(([, x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");

const Lane = memo(function Lane({ map }: { map: ClipMap }) {
  return map.focus?.runs.map((run) => (
    <polyline
      key={run[0]?.[0]}
      points={line(run)}
      stroke="#16e4c6"
      strokeOpacity={0.3}
      strokeWidth={4.4}
    />
  ));
});

function Players({
  map,
  seconds,
  whole,
}: {
  map: ClipMap;
  seconds: number;
  whole?: boolean;
}) {
  const { focus, skaters } = map;
  // A lower frame draws the ice smaller; the numbers stay readable.
  const size = whole ? 1.35 : 1;
  const here = focus && placeAt(focus, seconds);
  return (
    <>
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <Lane map={map} />
        {focus?.runs.map((run) => {
          const past = run.filter(([at]) => at <= seconds);
          const last = past.at(-1);
          if (!last) return null;
          const live =
            here && last[0] > seconds - 3 && past.length < run.length;
          return (
            <polyline
              key={run[0]?.[0]}
              points={line(live ? [...past, [seconds, here.x, here.y]] : past)}
              stroke="#0fc4aa"
              strokeWidth={1.5}
            />
          );
        })}
      </g>
      {skaters.map((skater) => {
        const at = placeAt(skater, seconds);
        if (!at) return null;
        const { id, number, team } = skater;
        return (
          <g
            key={id}
            data-player={number ?? ""}
            transform={`translate(${at.x.toFixed(2)} ${at.y.toFixed(2)}) scale(${(team === "focus" ? 0.19 : 0.15) * size})`}
          >
            <Skater
              id=""
              team={team}
              number={number === undefined ? undefined : String(number)}
              facing={at.facing}
            />
          </g>
        );
      })}
    </>
  );
}
