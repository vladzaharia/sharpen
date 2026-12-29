import {
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { WATCH_REPLAY } from "../../../../src/copy";
import type { ReplayIndex } from "../../../../src/team/coaching/replay-format";
import type { ReplayGoal } from "../../../../src/team/coaching/replay-goals";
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
import { useSignal } from "../../../offline/signal";
import { Failed, refusal } from "../../../shell/failed";
import type { ReplayReturn } from "../data";
import { TornStrip } from "../empty/art";
import { ReadContext, type ReadReplay } from "./context";
import { currentStudy, type ReplayLessons } from "./film-practice";
import { askGoals } from "./found-goals";
import { isHighlightId } from "./game-log";
import { Player } from "./player";
import { readingOf } from "./readings";
import { GoneFilm, type Heading, NoFilm } from "./room";
import { askAgain, refused } from "./route-load";
import type { ReviewFrame } from "./stops";
import { type Jump, ranges, validIndex, type Window } from "./timeline";
import type { Stood } from "./use-desk";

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
  /** The page's own head. Without it the film stands in another page. */
  heading?: Heading;
};

type Failure = { kind: "failed" | "lost"; error?: unknown };
/** What went wrong, with the server's own answer where it gave one. */
const failure = (error?: unknown): Failure => ({
  kind: navigator.onLine ? "failed" : "lost",
  error,
});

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
  const [media, update] = useState<{
    id: string;
    index: ReplayIndex;
    /** Which reading of the film this is, and the reader that keeps to it. */
    reading: string;
    load: ReadReplay;
    /** The game's record is there for this reader, and will be asked for. */
    recorded: boolean;
  }>();
  const stood = useRef<Stood>(undefined);
  const [examples, updateExamples] = useState<{
    id: string;
    plays: ReplayPlay[];
  }>();
  const [highlights, setHighlights] = useState<{
    id: string;
    items: ReplayHighlight[];
    paths?: ReplayPuckPath[];
  }>();
  const [found, setFound] = useState<{ id: string; goals: ReplayGoal[] }>();
  // "lost" is a failure for want of a signal: it opens again when that is back.
  const [error, fail] = useState<Failure>();
  const [missing, legacy] = useState<string>();
  // Asks for the highlights again, once they stopped asking by themselves.
  const [unmarked, setUnmarked] = useState<() => void>();
  const history = !!session;
  const resumeHighlight = isHighlightId(props.bookmark?.read);
  const online = useSignal().on;
  const retry = useCallback(() => {
    update(undefined);
    updateExamples(undefined);
    setHighlights(undefined);
    setFound(undefined);
    setUnmarked(undefined);
    fail(undefined);
  }, []);
  useEffect(() => {
    if (error?.kind !== "lost") return;
    addEventListener("online", retry, { once: true });
    return () => removeEventListener("online", retry);
  }, [error, retry]);
  useEffect(() => {
    if (error) return;
    const controller = new AbortController();
    const { signal } = controller;
    setUnmarked(undefined);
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
        const annotate = () =>
          load(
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
        let tries = 0;
        const late = () =>
          void annotate().catch((error) => {
            if (signal.aborted) return;
            if (refused(error)) return fail(failure(error));
            if (!askAgain(signal, tries++, late))
              setUnmarked(() => () => {
                setUnmarked(undefined);
                tries = 0;
                late();
              });
          });
        if (resumeHighlight) await annotate();
        else late();
      }
      if (signal.aborted) return;
      // The goals of a league game. A scrimmage brings its own.
      if (
        !clip &&
        !history &&
        initial.headers.get("X-Replay-Highlights") === "1"
      )
        askGoals(id, load, index.seconds, signal, (goals) =>
          setFound({ id, goals }),
        );
      update({
        id,
        index,
        reading: readingOf(initial),
        load,
        recorded: !clip && initial.headers.get("X-Replay-Record") === "1",
      });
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
      else fail(failure(e));
    });
    return () => controller.abort();
  }, [load, id, history, clip, error, resumeHighlight, netId]);
  if (missing === id && props.fallback) return props.fallback;
  const { heading } = props;
  const status = (error?.error as { status?: number } | undefined)?.status;
  if (status === 404) return <GoneFilm heading={heading} session={history} />;
  if (error && heading)
    return (
      <NoFilm view="failed" heading={heading}>
        <Failed
          under
          scene="broke"
          what="the replay"
          error={error.error}
          online={online && error.kind === "failed"}
          retry={retry}
          drawing={<TornStrip />}
        />
      </NoFilm>
    );
  // Inside another page the film's own field says it, small.
  if (error)
    return (
      <NoFilm view="failed">
        <p role="alert">
          {online && error.kind === "failed"
            ? refusal(error.error).replace(/\.$/, "") ||
              "Couldn’t load the replay"
            : "Film needs a signal"}
        </p>
        {status !== 403 && (
          <button type="button" className="button" onClick={retry}>
            Try again
          </button>
        )}
      </NoFilm>
    );
  if (
    !load ||
    !media ||
    media.id !== id ||
    (history && props.bookmark && examples?.id !== id)
  )
    return (
      <NoFilm view="loading" heading={heading}>
        <p role="status">Loading replay</p>
        <i aria-hidden />
      </NoFilm>
    );
  const plays = examples?.id === id ? examples.plays : undefined;
  const items = highlights?.id === id ? highlights.items : undefined;
  if (!currentStudy(props.bookmark, props.lessons, plays, items))
    return (
      <NoFilm view="noclip" heading={heading}>
        <p role="status">Clip unavailable</p>
        {heading?.game && (
          <button
            type="button"
            className="button"
            onClick={() => heading.game && heading.select?.(heading.game)}
          >
            {WATCH_REPLAY}
          </button>
        )}
      </NoFilm>
    );
  // A film that was read again is another player: nothing of the reading before stays but the place in the film.
  return (
    <ReadContext value={media.load}>
      <Player
        key={`${id} ${media.reading}`}
        {...props}
        clip={clip}
        load={media.load}
        index={media.index}
        reading={media.reading}
        stood={stood}
        plays={plays ?? []}
        highlights={items}
        puckPaths={highlights?.id === id ? highlights.paths : undefined}
        goals={found?.id === id ? found.goals : undefined}
        unavailable={() => fail(failure())}
        unmarked={unmarked}
        recorded={media.recorded}
      />
    </ReadContext>
  );
}
