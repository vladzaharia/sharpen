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
  type ReplayPlay,
  validPlays,
} from "../../../../src/team/coaching/replay-plays";
import type { Scrimmage } from "../../../../src/team/coaching/scrimmage-types";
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
  const [error, fail] = useState(false);
  const [missing, legacy] = useState<string>();
  const history = !!session;
  useEffect(() => {
    if (error) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function open() {
      if (!load) throw Error();
      const index: unknown = await (await load(id, {}, signal)).json();
      if (!validIndex(index) || !ranges(index, clip).length) throw Error();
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
          unavailable={() => fail(true)}
        />
      )}
    </div>
  );
}
