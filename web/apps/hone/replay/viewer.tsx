import {
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Empty, Failure, InFlight } from "../../../../packages/ui/src";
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
import { ReadContext } from "./context";
import { currentStudy, type ReplayLessons } from "./film-practice";
import { isHighlightId } from "./game-log";
import { Player } from "./player";
import styles from "./replay.css?url";
import type { ReviewFrame } from "./stops";
import { type Jump, ranges, validIndex, type Window } from "./timeline";

export type ViewProps = {
  id: string;
  at: number;
  session?: Scrimmage;
  openIce?: { wearer?: { number: number; color: number }; selected?: number };
  number?: string;
  playerView?: boolean;
  recap?: Film;
  jumps?: Jump[];
  bookmark?: ReplayReturn;
  lessons?: ReplayLessons;
  learn?: (detail: string, position: Omit<ReplayReturn, "game">) => void;
  practice?: (
    drill: number,
    setup: string,
    position: Omit<ReplayReturn, "game">,
  ) => void;
  clip?: Window;
  netId?: string;
  review?: ReviewFrame;
  fallback?: ReactNode;
};

export function Viewer(props: ViewProps) {
  const load = useContext(ReadContext);
  const { id, session, netId } = props;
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
  const resumeHighlight = isHighlightId(props.bookmark?.read);
  useEffect(() => {
    if (error) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function open() {
      if (!load) throw Error();
      const initial = await load(id, {}, signal);
      const index: unknown = await initial.json();
      if (!validIndex(index)) throw Error();
      if (signal.aborted) return;
      const spans = ranges(index, clip);
      // Never trim a private cut to fit a rink gap. Its original media
      // still has its own independent access check.
      if (
        netId &&
        clip &&
        !spans.some((s) => s.start <= clip.start && s.end >= clip.end)
      ) {
        legacy(id);
        return;
      }
      if (!spans.length) throw Error();
      if (!clip && initial.headers.get("X-Replay-Highlights") === "1") {
        // Only a final, full archive can advertise play landmarks.
        const puck = index.lens && initial.headers.get("X-Replay-Puck") === "1";
        const annotations = load(
          id,
          puck ? { highlights: 1, puck: 1 } : { highlights: 1 },
          signal,
        ).then(async (r) => {
          if (signal.aborted) return;
          if (!r.ok) throw Error();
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
        });
        // The deck takes its initial cue once. Wait for the current grant's
        // markers only when restoring a particular highlight.
        if (resumeHighlight) await annotations;
        else
          void annotations.catch(() => {
            if (!signal.aborted) fail(true);
          });
      }
      if (signal.aborted) return;
      update({ id, index });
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
  }, [load, id, history, clip, error, resumeHighlight, netId]);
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
      ) : !currentStudy(
          props.bookmark,
          props.lessons,
          examples?.id === id ? examples.plays : undefined,
          highlights?.id === id ? highlights.items : undefined,
        ) ? (
        <Empty>Example unavailable.</Empty>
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
