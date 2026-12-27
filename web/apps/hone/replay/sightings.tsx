import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { IconButton } from "../../../../packages/ui/src";
import type { ReplayIndex } from "../../../../src/team/coaching/replay-format";
import {
  printKey,
  sightingLabel,
} from "../../../../src/team/coaching/replay-print";
import {
  type Sighting,
  validSightings,
} from "../../../../src/team/coaching/replay-sightings";
import type { ReadReplay } from "./access";
import { askAgain, refused } from "./route-load";
import { replayClock, type Window } from "./timeline";

type Catalog = Map<number, number[]>;

export function byNumber(rows: Sighting[]): Catalog {
  const out: Catalog = new Map();
  for (const [ms, jersey, color] of rows) {
    const key = printKey(jersey, color);
    const times = out.get(key);
    if (times) times.push(ms / 1000);
    else out.set(key, [ms / 1000]);
  }
  return out;
}

const none: Catalog = new Map();

// The time list is optional. Read it only on demand and discard the
// result along with the recording or authorization it came from.
export function useSightings(
  enabled: boolean,
  id: string,
  load: ReadReplay,
  index: ReplayIndex,
  unavailable: () => void,
  revision = 0,
) {
  const [data, set] = useState<{
    id: string;
    load: ReadReplay;
    index: ReplayIndex;
    list: Catalog;
    only: number | undefined;
    revision: number;
  }>();
  const current =
    data?.id === id && data.load === load && data.index === index
      ? data
      : undefined;
  const list = current?.list;
  const fresh = current?.revision === revision;
  const reject = useEffectEvent(unavailable);
  const [again, setAgain] = useState(0);
  const [retry, setRetry] = useState<() => void>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `again` asks again
  useEffect(() => {
    setRetry(undefined);
    if (!enabled || fresh) return;
    const controller = new AbortController();
    const { signal } = controller;
    let tries = 0;
    async function request() {
      try {
        const response = await load(id, { sightings: 1 }, signal);
        if (signal.aborted) return;
        if (!response.ok) {
          reject();
          return;
        }
        const only = response.headers.get("X-Replay-Chart-Color");
        const rows: unknown = await response.json();
        if (!signal.aborted)
          set({
            id,
            load,
            index,
            revision,
            list: validSightings(rows, index) ? byNumber(rows) : none,
            only: only === null ? undefined : Number(only),
          });
      } catch (error) {
        if (signal.aborted) return;
        if (refused(error)) return reject();
        if (!askAgain(signal, tries++, () => void request()))
          setRetry(() => () => setAgain((n) => n + 1));
      }
    }
    void request();
    return () => controller.abort();
  }, [enabled, id, load, index, fresh, again, revision]);
  return {
    catalog: enabled ? (list ?? none) : none,
    loading: enabled && !list,
    retry: enabled && !list ? retry : undefined,
    /** The one color whose charts are open: undefined where every one is. */
    only: current?.only,
  };
}

export function nearby(times: number[], now: number) {
  return {
    previous: times.findLast((t) => t < now - 0.2),
    current: times.find((t) => Math.abs(t - now) <= 0.2),
    next: times.find((t) => t > now + 0.2),
  };
}

/** One jersey in the film: every time it was seen, and the way through them. */
export function Sightings({
  number,
  times,
  now,
  range,
  playing,
  jump,
}: {
  number: number;
  times: number[];
  now: number;
  /** The shift that is looked at. The others are a step away. */
  range?: Window;
  /** The film runs, and its count is not read out. */
  playing?: boolean;
  jump: (seconds: number) => void;
}) {
  const label = sightingLabel(number);
  const { previous, current, next } = nearby(times, now);
  const listed = range
    ? times.filter((t) => t >= range.start && t <= range.end)
    : times;
  return (
    <section className="hone-rink__seen" aria-label={`Sightings of ${label}`}>
      <div className="hone-rink__bar">
        <IconButton
          label="Previous sighting"
          variant="quiet"
          disabled={previous === undefined}
          onClick={() => previous !== undefined && jump(previous)}
        >
          <ChevronLeft size={22} aria-hidden />
        </IconButton>
        <p role="status" aria-live={playing ? "off" : "polite"}>
          <b>{label}</b>{" "}
          <span>
            {current !== undefined
              ? `Sighting ${times.indexOf(current) + 1} of ${times.length}`
              : times.length === 1
                ? "1 sighting"
                : `${times.length} sightings`}
          </span>
        </p>
        <IconButton
          label="Next sighting"
          variant="quiet"
          disabled={next === undefined}
          onClick={() => next !== undefined && jump(next)}
        >
          <ChevronRight size={22} aria-hidden />
        </IconButton>
      </div>
      {!!listed.length && (
        <ol className="hone-rink__times" aria-label={`Jump to ${label}`}>
          {listed.map((t) => (
            <li key={t}>
              <button
                type="button"
                aria-pressed={t === current}
                onClick={() => jump(t)}
              >
                {replayClock(t)}
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
