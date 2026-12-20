import {
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Failure, InFlight } from "../../../../packages/ui/src";
import type { ReplayIndex } from "../../../../src/team/coaching/replay-format";
import {
  type ReplayHighlight,
  validHighlights,
} from "../../../../src/team/coaching/replay-highlights";
import {
  type ReplayPlay,
  validPlays,
} from "../../../../src/team/coaching/replay-plays";
import {
  type ReplayPuckPath,
  validPuckPaths,
} from "../../../../src/team/coaching/replay-puck";
import type { Scrimmage } from "../../../../src/team/coaching/scrimmage-types";
import type { Film } from "../../../../src/team/film-types";
import type { ReplayReturn } from "../data";
import { ReadContext } from "./access";
import { Player } from "./player";
import styles from "./replay.css?url";
import type { ReviewFrame } from "./stops";
import { type Jump, ranges, validIndex, type Window } from "./timeline";

export type ViewProps = {
  id: string;
  at: number;
  session?: Scrimmage;
  number?: string;
  playerView?: boolean;
  recap?: Film;
  jumps?: Jump[];
  bookmark?: ReplayReturn;
  practice?: (
    drill: number,
    setup: string,
    position: Omit<ReplayReturn, "game">,
  ) => void;
  clip?: Window;
  review?: ReviewFrame;
  fallback?: ReactNode;
};

export function Viewer(props: ViewProps) {
  const load = useContext(ReadContext);
  const { id, session } = props;
  const start = props.clip?.start,
    end = props.clip?.end;
  const clip = useMemo(
    () =>
      start !== undefined && end !== undefined ? { start, end } : undefined,
    [start, end],
  );
  const [media, update] = useState<{ id: string; index: ReplayIndex }>();
  const [examples, updateExamples] = useState<{
    id: string;
    plays: ReplayPlay[];
  }>();
  const [highlights, setHighlights] = useState<{
    id: string;
    items: ReplayHighlight[];
    paths?: ReplayPuckPath[];
  }>();
  const [error, fail] = useState(false);
  const [missing, legacy] = useState<string>();
  const history = !!session;
  useEffect(() => {
    if (error) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function open() {
      if (!load) throw Error();
      const initial = await load(id, {}, signal);
      const index: unknown = await initial.json();
      if (!validIndex(index) || !ranges(index, clip).length) throw Error();
      if (signal.aborted) return;
      update({ id, index });
      if (!clip && initial.headers.get("X-Replay-Highlights") === "1") {
        // Only a final, full archive can advertise play landmarks.
        const puck = index.lens && initial.headers.get("X-Replay-Puck") === "1";
        void load(
          id,
          puck ? { highlights: 1, puck: 1 } : { highlights: 1 },
          signal,
        )
          .then(async (r) => {
            if (signal.aborted) return;
            if (!r.ok) {
              fail(true);
              return;
            }
            const data: unknown = await r.json();
            if (signal.aborted) return;
            const combined =
              puck && data && typeof data === "object" ? data : undefined;
            const items =
              combined && "highlights" in combined ? combined.highlights : data;
            const paths =
              combined && "puckPaths" in combined
                ? combined.puckPaths
                : undefined;
            if (validHighlights(items, index))
              setHighlights({
                id,
                items,
                paths:
                  validPuckPaths(paths, index) && paths.length
                    ? paths
                    : undefined,
              });
          })
          .catch(() => {
            if (!signal.aborted) fail(true);
          });
      }
      if (history) {
        // Missing annotations must not take the game off the ice.
        const list: unknown = await load(id, { plays: 1 }, signal)
          .then((r) => r.json())
          .catch(() => null);
        if (!signal.aborted)
          updateExamples({
            id,
            plays: validPlays(list, index.seconds) ? list : [],
          });
      }
    }
    void open().catch((e) => {
      if (signal.aborted) return;
      // The fallback is a separate, freshly authorized clip request. Never use
      // it to retry a rejected membership or a revoked in-flight movie.
      if (clip && !signal.aborted && e?.status === 404) legacy(id);
      else fail(true);
    });
    return () => controller.abort();
  }, [load, id, history, clip, error]);
  if (missing === id && props.fallback) return props.fallback;
  return (
    <div className="replay">
      {styles && (
        <link rel="stylesheet" href={styles} precedence="replay-room" />
      )}
      {error ? (
        <Failure
          error={new Error("Replay unavailable.")}
          retry={() => {
            update(undefined);
            updateExamples(undefined);
            setHighlights(undefined);
            fail(false);
          }}
        />
      ) : !load ||
        !media ||
        media.id !== id ||
        (history && props.bookmark && examples?.id !== id) ? (
        <div className="replay-pending">
          <InFlight>Loading replay</InFlight>
        </div>
      ) : (
        <Player
          key={id}
          {...props}
          clip={clip}
          load={load}
          index={media.index}
          plays={examples?.id === id ? examples.plays : []}
          highlights={highlights?.id === id ? highlights.items : undefined}
          puckPaths={highlights?.id === id ? highlights.paths : undefined}
          unavailable={() => fail(true)}
        />
      )}
    </div>
  );
}
