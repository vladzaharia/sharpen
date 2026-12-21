import { Pause, Play, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Button,
  IconButton,
  InFlight,
  Options,
  Switch,
} from "../../../../packages/ui/src";
import type { ReplayIndex } from "../../../../src/team/coaching/replay-format";
import type { ReplayHighlight } from "../../../../src/team/coaching/replay-highlights";
import type { ReplayPlay } from "../../../../src/team/coaching/replay-plays";
import {
  printColor,
  printLabel,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import type { ReplayPuckPath } from "../../../../src/team/coaching/replay-puck";
import type { ReplayReturn } from "../data";
import { playExclusively } from "../lesson/playback";
import type { ReadReplay } from "./access";
import { sameExposure, stamp } from "./clock";
import { Deck, type DeckState } from "./deck";
import {
  activeControl,
  atEvent,
  controlLabels,
  gameLog,
  highlightId,
  isHighlightId,
  jumpId,
  type Log,
  shiftSeries,
  shiftSpans,
  shiftWindow,
} from "./game-log";
import { IceMap } from "./ice-map";
import { JerseyFrames, jerseyFrames, personalJersey } from "./jersey-frames";
import { Advice, Decision } from "./moments";
import { useNetView } from "./net-view";
import { Overview } from "./overview";
import { activeCut } from "./paired";
import {
  Breakdown,
  Chapters,
  Highlight,
  nextMoment,
  reviewEvents,
  type Study,
} from "./plays";
import { closestSample } from "./route-data";
import { useMotion } from "./route-load";
import { reviewedRoute } from "./route-open";
import { canUseShifts, mapReview, pathsInView } from "./scope";
import { jerseyOptions, Sightings, useSightings } from "./sightings";
import { ReviewStops, reviewStops } from "./stops";
import {
  type JerseyList,
  ReplaySurface,
  type ReplaySurfaceHandle,
} from "./surface";
import {
  events,
  type Jump,
  ranges,
  replayClock,
  seekable,
  type Window,
} from "./timeline";
import { ReplayToolbar } from "./toolbar";
import type { ViewProps } from "./viewer";

type Props = ViewProps & {
  load: ReadReplay;
  index: ReplayIndex;
  plays: ReplayPlay[];
  highlights?: ReplayHighlight[];
  puckPaths?: ReplayPuckPath[];
  unavailable: () => void;
};
// A click requests a fresh framing even for the same step. Subsequent
// gestures and redraws belong to the viewer until the next selection.
export function freezeStep(
  deck: Pick<Deck, "pause" | "seek"> | null,
  image: Pick<ReplaySurfaceHandle, "reset"> | null,
  seconds: number,
) {
  deck?.pause();
  deck?.seek(seconds);
  image?.reset();
}

function Timeline({
  list,
  now,
  seek,
  sightings,
  net,
  scrub,
  log,
}: {
  log: Log;
  net?: Window[];
  scrub?: {
    playing: boolean;
    pause: () => void;
    play: () => void;
    frame: (at: number) => void;
  };
  list: Window[];
  sightings?: number[];
  now: number;
  seek: (t: number) => void;
}) {
  const dragging = useRef<AbortController | null>(null);
  const [draft, preview] = useState<number>();
  useEffect(() => () => dragging.current?.abort(), []);
  function begin(e: React.PointerEvent<HTMLInputElement>) {
    if (!e.isPrimary || e.button !== 0 || dragging.current) return;
    // Capturing the pointer on the input steals the thumb drag in WebKit.
    // Let the native range move it, even when release is outside the track.
    const { currentTarget: input, pointerId } = e;
    const controller = new AbortController();
    dragging.current = controller;
    scrub?.pause();
    const finish = (event: PointerEvent | FocusEvent) => {
      if ("pointerId" in event && event.pointerId !== pointerId) return;
      controller.abort();
      dragging.current = null;
      preview(undefined);
      if (event.type === "pointerup") seek(input.valueAsNumber);
      else if (scrub) seek(now);
      if (scrub?.playing && event.type !== "blur" && !document.hidden)
        scrub.play();
    };
    const { signal } = controller;
    window.addEventListener("pointerup", finish, { signal, capture: true });
    window.addEventListener("pointercancel", finish, { signal, capture: true });
    window.addEventListener("blur", finish, { signal });
  }
  const lo = list[0]?.start ?? 0;
  const hi = list.at(-1)?.end ?? lo;
  const value = Math.max(lo, Math.min(hi, draft ?? now));
  const dots = useMemo(
    () =>
      log.entries.filter(
        (e) => atEvent(e) >= lo && atEvent(e) < hi && !e.control,
      ),
    [log, lo, hi],
  );
  const percent = (n: number) => `${(100 * (n - lo)) / (hi - lo)}%`;
  return (
    <div className="rp-clock">
      <span>{replayClock(value)}</span>
      <div className="rp-track">
        <div className="rp-spans" aria-hidden>
          {list.map((s) => (
            <span
              key={s.start}
              style={{
                left: percent(s.start),
                right: `${(100 * (hi - s.end)) / (hi - lo)}%`,
              }}
            >
              <i
                style={{
                  width:
                    100 *
                      Math.max(
                        0,
                        Math.min(1, (value - s.start) / (s.end - s.start)),
                      ) +
                    "%",
                }}
              />
            </span>
          ))}
        </div>
        {net?.length &&
        !(net.length === 1 && net[0]?.start === lo && net[0]?.end === hi) ? (
          <div className="rp-net-marks" aria-hidden>
            {net.map((c) => (
              <i
                key={c.start}
                style={{
                  left: percent(c.start),
                  right: `${(100 * (hi - c.end)) / (hi - lo)}%`,
                }}
              />
            ))}
          </div>
        ) : null}
        {dots.length > 0 && (
          <div className="rp-event-marks" aria-hidden>
            {dots.map((e) => (
              <i
                key={jumpId(e)}
                data-kind={
                  e.goal || e.highlight?.kind === "goal"
                    ? "goal"
                    : e.shift !== undefined
                      ? "shift"
                      : e.highlight
                        ? "highlight"
                        : "cue"
                }
                style={{ left: percent(atEvent(e)) }}
              />
            ))}
          </div>
        )}
        {!!log.controls.length && (
          <div className="rp-possession" aria-hidden>
            {log.controls.map(
              (w) =>
                w.start < hi &&
                w.end > lo && (
                  <i
                    key={w.start}
                    data-state={w.control}
                    style={{
                      left: percent(Math.max(w.start, lo)),
                      width: percent(
                        lo + Math.min(hi, w.end) - Math.max(lo, w.start),
                      ),
                    }}
                  />
                ),
            )}
          </div>
        )}
        {sightings && (
          <div className="rp-dots" aria-hidden>
            {sightings.map((t) => (
              <i key={t} style={{ left: percent(t) }} />
            ))}
          </div>
        )}
        <input
          aria-label="Game clock"
          aria-valuetext={replayClock(value)}
          type="range"
          min={lo}
          max={hi}
          step="any"
          value={value}
          onPointerDown={begin}
          onChange={(e) => {
            const at = e.currentTarget.valueAsNumber;
            if (dragging.current) {
              preview(at);
              scrub?.frame(at);
            } else seek(at);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              seek(
                value + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 5 : 1),
              );
            }
          }}
        />
      </div>
      <span>{replayClock(hi)}</span>
    </div>
  );
}

export function Player({
  id,
  at,
  bookmark,
  load,
  index,
  clip,
  netId,
  review,
  session,
  openIce,
  number,
  playerView,
  recap,
  plays,
  highlights,
  puckPaths,
  jumps,
  practice,
  lessons,
  learn,
  unavailable,
}: Props) {
  const deck = useRef<Deck | null>(null);
  const image = useRef<ReplaySurfaceHandle>(null);
  const box = useRef<HTMLElement>(null);
  const picture = useRef<HTMLDivElement>(null);
  const playControl = useRef<HTMLButtonElement>(null);
  const detailPanel = useRef<HTMLDivElement>(null);
  const returnTarget = useRef<HTMLElement | null>(null);
  const [floating, float] = useState(false);
  const [stacked, stack] = useState(false);
  const [view, angle] = useState("auto");
  const startMap = !!(
    (bookmark?.chart === undefined ? playerView : bookmark.chart) &&
    !clip &&
    index.lens &&
    (session || id.startsWith("game-"))
  );
  const [overlay, track] = useState(
    startMap && (bookmark?.chart?.marks ?? true),
  );
  const [puck, showPuck] = useState(false);
  const [line, trail] = useState(startMap && !!bookmark?.chart?.trail);
  const [mode, setMode] = useState<string>(bookmark?.chart?.mode ?? "heat");
  const [map, showMap] = useState(startMap);
  const [eventFilter, setEventFilter] = useState(
    bookmark?.eventFilter ?? "all",
  );
  const [selection, showShirt] = useState<number | null>();
  const mapSeek = useRef<number | undefined>(undefined);
  const [jerseys, setJerseys] = useState<JerseyList>();
  const picker = useRef<HTMLSelectElement>(null);
  const focusPicker = useRef(false);
  const [manual, aim] = useState(false);
  const [following, follow] = useState(false);
  const [searching, search] = useState<number | null>();
  const [wide, expand] = useState(false);
  const [rate, speed] = useState("1");
  const [extended, context] = useState(false);
  const [inspection, inspect] = useState<{ id: string; time: number }>();
  const fromStart = !!bookmark?.study && !bookmark.paused;
  const [study, open] = useState<Study | undefined>(() => {
    const play =
      bookmark?.playIndex !== undefined
        ? plays[bookmark.playIndex]
        : plays.find((p) => p.start === bookmark?.start);
    if (play?.start !== bookmark?.start) return;
    if (!play) return;
    const i = fromStart ? undefined : bookmark?.step;
    return {
      play,
      step: i !== undefined && play.steps[i]?.seconds === at ? i : undefined,
    };
  });
  const [active, select] = useState(
    isHighlightId(bookmark?.read) ? undefined : bookmark?.read,
  );
  const list = useMemo(
    () =>
      jumps?.filter(
        ({ moment: m }) =>
          m &&
          ranges(index, m).some(
            (r) => r.start <= m.decision && r.end > m.decision,
          ),
      ) ?? [],
    [index, jumps],
  );
  const pos = list.findIndex((j) => j.moment?.id === active);
  const moment = list[pos]?.moment;
  const [current, mark] = useState<number | string | undefined>(
    bookmark?.read ??
      (bookmark?.playIndex !== undefined
        ? `play-${bookmark.playIndex}`
        : bookmark?.shift !== undefined
          ? `shift-${bookmark.shift}`
          : undefined),
  );
  const [state, update] = useState<DeckState>({
    seconds: at,
    playing: false,
    loading: true,
    ended: false,
  });
  const step =
    study?.step !== undefined ? study.play.steps[study.step] : undefined;
  const groups = useMemo(
    () => events(session, number, plays, list),
    [session, number, plays, list],
  );
  const windows = useMemo(() => ranges(index), [index]);
  const log = useMemo(
    () => gameLog(groups, windows, highlights),
    [groups, windows, highlights],
  );
  const [piece, showPiece] = useState<ReplayHighlight | undefined>(() =>
    !clip && bookmark?.read && !study
      ? highlights?.find((h) => highlightId(h) === bookmark.read)
      : undefined,
  );
  const highlight =
    piece &&
    highlights?.find(
      (h) =>
        h.kind === piece.kind &&
        h.at === piece.at &&
        h.before === piece.before &&
        h.after === piece.after,
    );
  const contextWindow = useMemo(() => {
    if (!highlight) return;
    const w = windows.find(
      (w) => w.start <= highlight.before && highlight.after < w.end,
    );
    if (w)
      return {
        start: Math.max(w.start, highlight.before - 2),
        end: Math.min(w.end, highlight.after + 2),
      };
  }, [windows, highlight]);
  const [shift, showShift] = useState<number | undefined>(() => {
    const i = bookmark?.shift;
    if (i !== undefined && shiftWindow(log.shifts[i], index.seconds)) return i;
  });
  const scope = useMemo(
    () =>
      shiftWindow(
        shift === undefined ? undefined : log.shifts[shift],
        index.seconds,
      ),
    [shift, log, index],
  );
  const studying = !!(study || moment || highlight);
  const opening =
    playerView && startMap && !studying && map && selection === undefined
      ? reviewedRoute(session, number, bookmark, at, shift, scope)
      : undefined;
  const sequenceKey = useMemo(() => {
    const spans = shiftSeries(log.shifts, windows);
    return spans && JSON.stringify([number, spans]);
  }, [log, windows, number]);
  const [queue, setQueue] = useState<string>();
  const running =
    !!queue && queue === sequenceKey && !studying && shift !== undefined;
  const completed = useEffectEvent((start: number, end: number) => {
    if (
      !running ||
      document.hidden ||
      shift === undefined ||
      scope?.start !== start ||
      scope.end !== end ||
      shift + 1 >= log.shifts.length
    ) {
      setQueue(undefined);
      return;
    }
    chooseShift(shift + 1, true);
  });
  useLayoutEffect(() => {
    if (studying) {
      const first =
        detailPanel.current?.querySelector<HTMLElement>("header button");
      first?.focus({ preventScroll: true });
      first?.scrollIntoView({ block: "nearest", behavior: "instant" });
    } else if (returnTarget.current) {
      const original = returnTarget.current;
      returnTarget.current = null;
      if (original.isConnected && original.getClientRects().length) {
        original.focus({ preventScroll: true });
        original.scrollIntoView({ block: "nearest", behavior: "instant" });
      }
    }
  }, [studying]);
  const range =
    study?.play ??
    moment ??
    contextWindow ??
    scope ??
    (extended ? undefined : clip);
  const [resume] = useState(() =>
    bookmark && range ? { start: range.start, end: range.end } : undefined,
  );
  const spans = useMemo(() => ranges(index, range), [index, range]);
  const citation =
    moment ?? (clip && review ? { ...clip, ...review } : undefined);
  const stops = reviewStops(citation, spans);
  const witnessId = moment?.id ?? id;
  const jersey =
    citation?.print && jerseyFrames(citation.print, ranges(index, citation));
  const witness = useMemo(() => {
    if (
      !inspection ||
      inspection.id !== witnessId ||
      !jersey?.points ||
      state.loading ||
      state.playing ||
      state.ended ||
      !sameExposure(inspection.time, state.seconds)
    )
      return;
    const point = jersey.points[jersey.times.indexOf(inspection.time)];
    if (point)
      return {
        framing: "jersey" as const,
        seconds: inspection.time,
        marks: [{ x: point[0], y: point[1] }],
      };
  }, [
    inspection,
    witnessId,
    jersey?.points,
    jersey?.times,
    state.loading,
    state.playing,
    state.ended,
    state.seconds,
  ]);
  const first = spans[0]?.start ?? 0;
  const last = spans.at(-1)?.end ?? first;
  const flat = useMemo(() => {
    const plain = index.parts.filter((part) => part.plain);
    return (t: number) =>
      plain.some((p) => p.start <= t && t < p.start + p.seconds);
  }, [index]);
  const fixed = flat(state.seconds);
  const own = !clip && (id.startsWith("game-") || !!session);
  const canPick = !fixed && !state.loading && !state.ended;
  const paused = canPick && !state.playing;
  const readings = own && overlay && paused ? jerseys : undefined;
  const { catalog, loading: loadingJerseys } = useSightings(
    own && (overlay || map) && !!index.lens,
    id,
    load,
    index,
    unavailable,
  );
  const skater = session?.skaters.find((s) => String(s.number) === number);
  const mine = own
    ? session
      ? session.myNumber
      : openIce
        ? openIce.wearer?.number
        : recap?.number
    : undefined;
  const myColor = session?.myColor ?? openIce?.wearer?.color;
  const viewer = useMemo(
    () => (mine === undefined ? undefined : { number: mine, color: myColor }),
    [mine, myColor],
  );
  const report = own ? (skater ?? recap) : undefined;
  const grounded = useMemo(
    () =>
      personalJersey(
        list,
        catalog,
        openIce ? mine : report?.number,
        session || openIce ? viewer : undefined,
      ),
    [list, catalog, report?.number, session, viewer, openIce, mine],
  );
  // A return from practice restores only an available choice. Initial
  // resolution must never seek, interrupt playback or override a manual pick.
  const suggested = useMemo(() => {
    const saved = bookmark?.chart?.selection;
    if (saved !== undefined)
      return saved !== null &&
        validColor(printColor(saved)) &&
        catalog.has(saved)
        ? saved
        : undefined;
    if (playerView && openIce?.selected !== undefined)
      return catalog.get(openIce.selected)?.length
        ? openIce.selected
        : undefined;
    return playerView || openIce ? grounded : undefined;
  }, [bookmark?.chart?.selection, catalog, playerView, grounded, openIce]);
  const shirt = selection === undefined ? suggested : (selection ?? undefined);
  const [picked, choose] = useState<{ number: number; local: number }>();
  const pickJersey = useCallback(
    (number: number | undefined, local: number) => {
      choose(number === undefined ? undefined : { number, local });
      mapSeek.current = undefined;
      showShirt(
        number !== undefined && validColor(printColor(number)) ? number : null,
      );
    },
    [],
  );
  const showPlayer = own && !!index.lens && map;
  const observations = useMotion(
    id,
    load,
    index,
    showPlayer ? shirt : undefined,
    unavailable,
  );
  const next = useMemo(
    () =>
      moment
        ? nextMoment(
            reviewEvents(
              log,
              eventFilter,
              scope,
              showPlayer ? observations : undefined,
              showPlayer ? shirt : undefined,
            ),
            moment.id,
          )
        : undefined,
    [moment, log, eventFilter, scope, showPlayer, observations, shirt],
  );
  const during = eventFilter === "ice" && canUseShifts(log, scope, studying);
  const inView =
    eventFilter === "visible" &&
    !studying &&
    showPlayer &&
    shirt !== undefined &&
    !!observations?.length;
  const paths = useMemo(
    () =>
      own && index.lens
        ? pathsInView(
            puckPaths,
            range,
            during ? log.shifts : undefined,
            inView ? observations : undefined,
          )
        : undefined,
    [
      own,
      index.lens,
      puckPaths,
      range,
      log.shifts,
      during,
      inView,
      observations,
    ],
  );
  const puckWindows = useMemo(
    () => (during ? shiftSpans(log.shifts) : spans),
    [during, log.shifts, spans],
  );
  const showTrail =
    puck &&
    puckWindows.some((w) => state.seconds >= w.start && state.seconds < w.end);
  const pathTimes = useMemo(
    () => paths?.flatMap((path) => (path[0] ? [path[0][0] / 1e6] : [])),
    [paths],
  );
  const nextPath =
    pathTimes?.find((t) => t > state.seconds + 0.000001) ?? pathTimes?.[0];
  const puckFocus =
    typeof current === "string" && current.startsWith("puck-")
      ? Number(current.slice(5)) / 1e6
      : undefined;
  const { points, log: mapLog } = useMemo(
    () =>
      showPlayer && shirt !== undefined
        ? mapReview(log, observations, shirt, during, inView, scope)
        : { points: observations, log },
    [showPlayer, shirt, log, observations, during, inView, scope],
  );
  const clockLog = inView ? mapLog : log;
  const selected = picked?.number ?? (map && overlay ? shirt : undefined);
  const allTimes = selected !== undefined ? catalog.get(selected) : undefined;
  const times = useMemo(
    () => allTimes?.filter((t) => first <= t && t < last),
    [allTimes, first, last],
  );
  const control = activeControl(clockLog.controls, state.seconds);
  const target = useRef<
    | {
        number: number;
        at: number;
        deck: Deck;
        priorLocal?: number;
        fromMap?: boolean;
      }
    | undefined
  >(undefined);
  const choices = useMemo(
    () =>
      paused
        ? jerseyOptions(
            readings,
            range
              ? new Map(
                  Array.from(catalog, ([key, times]) => [
                    key,
                    times.filter((t) => t >= first && t < last),
                  ]),
                )
              : catalog,
            state.seconds,
            skater,
            viewer,
          )
        : [],
    [
      paused,
      readings,
      range,
      catalog,
      first,
      last,
      state.seconds,
      skater,
      viewer,
    ],
  );
  // The pause action is replaced in place by the native number picker.
  useLayoutEffect(() => {
    if (!focusPicker.current || !paused) return;
    const menu = picker.current;
    if (overlay && !choices.length && loadingJerseys) return;
    focusPicker.current = false;
    if (menu && document.activeElement === document.body)
      menu.focus({ preventScroll: true });
  }, [paused, overlay, choices.length, loadingJerseys]);
  // A sighting is only a seek destination. Wait for a freshly authorized
  // paused picture, then require the same selection checks as a direct tap.
  useLayoutEffect(() => {
    const jump = target.current;
    if (!jump) return;
    if (
      !overlay ||
      (range && !(first <= jump.at && jump.at < last)) ||
      state.playing ||
      jump.deck !== deck.current ||
      Math.abs(state.seconds - jump.at) > 0.001
    ) {
      target.current = undefined;
      return;
    }
    if (state.loading) return;
    if (readings) {
      target.current = undefined;
      image.current?.selectJersey(
        readings,
        jump.number,
        jump.priorLocal,
        !jump.fromMap,
      );
    } else {
      // Configuration after a seek can produce the paused list in a
      // second layout pass. Never retry the jump on a later picture.
      const clear = requestAnimationFrame(() => {
        if (target.current === jump) target.current = undefined;
      });
      return () => cancelAnimationFrame(clear);
    }
  }, [
    overlay,
    range,
    first,
    last,
    readings,
    state.loading,
    state.playing,
    state.seconds,
  ]);
  // A map selection may need a new page of time-coded locations. Only
  // the initiating selection may move the clock when the response lands.
  const land = useEffectEvent((key: number) => {
    if (!points || key !== shirt) return;
    const sample = closestSample(points, state.seconds, first, last);
    if (sample) findJersey(key, sample[0] / 1e6, sample[1]);
  });
  useLayoutEffect(() => {
    const key = mapSeek.current;
    if (key === undefined || key !== shirt || !points) return;
    mapSeek.current = undefined;
    land(key);
  }, [points, shirt]);
  const failed = useEffectEvent(unavailable);
  // A new replay starts at its requested time. A saved frame from a drill
  // or a teaching stop must still be there when the skater comes back.
  const autoplay =
    !netId && !bookmark?.paused && (fromStart || bookmark?.step === undefined);
  useLayoutEffect(() => {
    const d = new Deck({
      index,
      completed: (start, end) => completed(start, end),
      movieUrl: (part) => load.movieUrl?.(id, part),
      load: (part, map, signal) =>
        load(id, { part, ...(map && { map: 1 as const }) }, signal),
      frame: (video, t, tick, join, skipped) =>
        image.current?.frame(
          video,
          t,
          tick,
          !tick && flat(t),
          join,
          skipped,
          d.preview,
        ),
      clear: (join) => image.current?.clear(join),
      state: (next) =>
        update((previous) =>
          previous.seconds === next.seconds &&
          previous.playing === next.playing &&
          previous.ended === next.ended &&
          previous.loading === next.loading
            ? previous
            : next,
        ),
      error: (reason) => {
        if (reason !== "blocked") failed();
      },
    });
    deck.current = d;
    choose(undefined);
    if (clip) d.cue(clip.start, clip.end);
    else if (resume)
      d.cue(resume.start, resume.end, fromStart ? resume.start : at);
    else d.seek(seekable(ranges(index), at));
    if (autoplay && !document.hidden) d.play();
    const suspend = () => {
      if (document.hidden) d.pause();
    };
    document.addEventListener("visibilitychange", suspend);
    return () => {
      document.removeEventListener("visibilitychange", suspend);
      mapSeek.current = undefined;
      target.current = undefined;
      d.dispose();
      deck.current = null;
    };
  }, [load, id, index, at, clip, resume, flat, autoplay, fromStart]);
  useLayoutEffect(() => {
    if (active && !moment) {
      deck.current?.pause();
      deck.current?.releaseCue();
      select(undefined);
      mark(undefined);
    }
  }, [active, moment]);
  useLayoutEffect(() => {
    const d = deck.current;
    if (!state.playing || !d || !picture.current) return;
    const pause = () => d.pause();
    const release = playExclusively(pause);
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(([entry]) => {
            if (entry && !entry.isIntersecting) pause();
          });
    observer?.observe(picture.current);
    return () => {
      observer?.disconnect();
      release();
    };
  }, [state.playing]);
  useEffect(() => {
    const change = () =>
      expand(!!box.current && document.fullscreenElement === box.current);
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, []);
  // On a small screen the picture pins above the selected cue. Keep a
  // single reachable playback action when the bar scrolls behind it.
  useLayoutEffect(() => {
    const pic = picture.current,
      button = playControl.current;
    if (!pic || !button) return;
    const measure = () => {
      const control = button.getBoundingClientRect();
      const style = getComputedStyle(pic);
      stack(!wide && style.getPropertyValue("--rp-stacked").trim() === "1");
      float(
        !wide &&
          style.position === "sticky" &&
          control.top + control.height / 2 < pic.getBoundingClientRect().bottom,
      );
    };
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(measure);
    observer?.observe(pic);
    observer?.observe(button);
    document.addEventListener("scroll", measure, {
      capture: true,
      passive: true,
    });
    measure();
    return () => {
      observer?.disconnect();
      document.removeEventListener("scroll", measure, true);
    };
  }, [wide]);
  function fullscreen() {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => expand(false));
      return;
    }
    if (wide) {
      expand(false);
      return;
    }
    const target = box.current;
    if (target?.requestFullscreen)
      void target.requestFullscreen().catch(() => expand(true));
    else expand(true);
  }
  function unfreeze() {
    inspect(undefined);
    if (study?.step !== undefined) open({ play: study.play });
  }
  function go(t: number, pause = false) {
    mark(undefined);
    mapSeek.current = undefined;
    target.current = undefined;
    unfreeze();
    if (pause) deck.current?.pause();
    deck.current?.seek(seekable(spans, t, t < state.seconds));
  }
  function preparePick() {
    track(true);
    deck.current?.pause();
  }
  function findPuck(t: number) {
    if (!pathTimes?.includes(t)) return;
    showPuck(true);
    image.current?.reset();
    go(t, true);
    mark(`puck-${Math.round(t * 1e6)}`);
    showScreen();
  }
  function showScreen() {
    const target = box.current;
    if (!target) return;
    if (target.getClientRects().length)
      target.scrollIntoView({ block: "nearest" });
    else picture.current?.scrollIntoView({ block: "nearest" });
  }
  function chooseMapJersey(key: number) {
    if (!validColor(printColor(key)) || key === shirt) return;
    deck.current?.pause();
    target.current = undefined;
    image.current?.reset();
    inspect(undefined);
    choose(undefined);
    mark(undefined);
    showShirt(key);
    mapSeek.current = key;
  }
  function findJersey(n: number, t: number, local?: number) {
    const d = deck.current;
    const fromMap = local !== undefined;
    if (!d || t < first || t >= last) return;
    if (fromMap) {
      if (n !== shirt || !showPlayer) return;
      const sample = points && closestSample(points, t, first, last);
      if (!sample || sample[0] !== Math.round(t * 1e6) || sample[1] !== local)
        return;
    } else if (!catalog.get(n)?.includes(t)) return;
    inspect(undefined);
    mapSeek.current = undefined;
    showShirt(validColor(printColor(n)) ? n : null);
    const priorLocal =
      local ?? (picked?.number === n ? picked.local : undefined);
    if (
      picked?.number !== n ||
      (local !== undefined && picked?.local !== local)
    )
      choose(undefined);
    mark(undefined);
    d.pause();
    image.current?.reset();
    target.current = undefined;
    if (
      overlay &&
      paused &&
      readings &&
      state.seconds === t &&
      image.current?.selectJersey(readings, n, priorLocal, !fromMap)
    )
      return;
    if (overlay)
      target.current = { number: n, at: t, deck: d, priorLocal, fromMap };
    d.seek(t);
    if (!fromMap) showScreen();
  }
  function findPosition(t: number) {
    const sample = points && closestSample(points, t, first, last);
    if (shirt !== undefined && sample && sample[0] === Math.round(t * 1e6)) {
      findJersey(shirt, t, sample[1]);
    }
  }
  function chooseShift(i: number | undefined, sequence = false) {
    mapSeek.current = undefined;
    const item = i === undefined ? undefined : log.shifts[i];
    const w = shiftWindow(item, index.seconds);
    inspect(undefined);
    target.current = undefined;
    image.current?.reset();
    setQueue(w && sequence ? sequenceKey : undefined);
    showShift(w ? i : undefined);
    mark(item ? jumpId(item) : undefined);
    const d = deck.current;
    if (w) {
      d?.cue(w.start, w.end);
      if (sequence) d?.play();
    } else {
      d?.pause();
      d?.releaseCue();
      d?.seek(seekable(windows, item?.at ?? state.seconds));
    }
    showScreen();
  }
  function pick(jump: Jump, atMarker = false) {
    mapSeek.current = undefined;
    if (jump.shift !== undefined) return chooseShift(jump.shift);
    setQueue(undefined);
    if (!studying && (jump.play || jump.moment || jump.highlight)) {
      const el = document.activeElement;
      returnTarget.current =
        el instanceof HTMLElement && el.closest(".rp-overview") ? el : null;
    }
    inspect(undefined);
    target.current = undefined;
    const p = jump.play;
    select(jump.moment?.id);
    showPiece(jump.highlight);
    if (jump.highlight) {
      const h = jump.highlight;
      const w = windows.find((w) => w.start <= h.before && h.after < w.end);
      open(undefined);
      if (w)
        deck.current?.cue(
          Math.max(w.start, h.before - 2),
          Math.min(w.end, h.after + 2),
          h.at,
        );
    } else if (jump.moment) {
      open(undefined);
      // A map pin denotes the decision at this exact location. Ordinary
      // chapter links start with the approach so the full play is visible.
      deck.current?.cue(
        jump.moment.start,
        jump.moment.end,
        atMarker || jump.seekAt !== undefined
          ? jump.moment.decision
          : undefined,
      );
    } else if (p) {
      open({ play: p });
      deck.current?.cue(p.start, p.end, jump.seekAt);
    } else {
      open(undefined);
      if (studying) {
        const d = deck.current;
        if (scope) d?.cue(scope.start, scope.end, jump.at);
        else {
          d?.pause();
          d?.releaseCue();
          d?.seek(seekable(windows, jump.at));
        }
      } else {
        deck.current?.pause();
        go(jump.seekAt ?? jump.at);
      }
    }
    mark(jumpId(jump));
    image.current?.reset();
    showScreen();
  }
  function freeze(t: number) {
    go(t, true);
    showScreen();
  }
  function onStep(i: number) {
    const s = study?.play.steps[i];
    if (!s || !study) return;
    open({ play: study.play, step: i });
    freezeStep(deck.current, image.current, s.seconds);
    showScreen();
  }
  function back() {
    inspect(undefined);
    select(undefined);
    const d = deck.current;
    open(undefined);
    d?.pause();
    showPiece(undefined);
    if (scope) d?.cue(scope.start, scope.end, state.seconds);
    else {
      d?.releaseCue();
      d?.seek(seekable(windows, state.seconds));
    }
  }
  function toggle() {
    mapSeek.current = undefined;
    if (state.playing) deck.current?.pause();
    else {
      mark(undefined);
      unfreeze();
      deck.current?.play();
    }
  }
  function swap() {
    inspect(undefined);
    const d = deck.current;
    if (!d || !clip) return;
    if (extended) d.cue(clip.start, clip.end);
    else {
      d.pause();
      d.releaseCue();
      d.seek(clip.start);
    }
    context(!extended);
  }
  function capture(): Omit<ReplayReturn, "game"> {
    return {
      at: step?.seconds ?? state.seconds,
      paused: true,
      ...(eventFilter !== "all" && { eventFilter }),
      ...(shift !== undefined && { shift }),
      ...(own &&
        index.lens && {
          chart: showPlayer
            ? {
                mode: mode === "line" ? "line" : "heat",
                selection:
                  selection === undefined
                    ? bookmark?.chart?.selection
                    : selection,
                marks: overlay,
                trail: line,
              }
            : null,
        }),
      ...(study && {
        start: study.play.start,
        playIndex: plays.indexOf(study.play),
        step: study.step,
      }),
      ...(moment && { read: moment.id }),
      ...(highlight && { read: highlightId(highlight) }),
    };
  }
  const drill =
    practice && ((i: number, detail: string) => practice(i, detail, capture()));
  const training = {
    lessons,
    practice: drill,
    learn: learn && ((detail: string) => learn(detail, capture())),
  };
  function watch() {
    mapSeek.current = undefined;
    mark(undefined);
    unfreeze();
    showScreen();
    image.current?.reset();
    deck.current?.cue(first, last);
    deck.current?.play();
  }
  const net = useNetView(id, netId, state, Number(rate), spans, (t) =>
    go(t, true),
  );
  const lockedCamera = fixed || !!net?.netOnly;
  const side = !!(log.entries.length || study || showPlayer || report);
  const lens = index.lens;
  return (
    <div
      className={`rp-layout${side ? " rp-split" : ""}${clip ? " rp-clip" : ""}`}
    >
      <section className="rp-stage" aria-label="Replay controls">
        <section
          ref={box}
          className={`rp-screen${wide ? " rp-wide" : ""}`}
          aria-label="Video player"
          onKeyDown={(e) => {
            if (e.key === "Escape" && wide && !document.fullscreenElement)
              expand(false);
          }}
        >
          <div className="rp-image" ref={picture}>
            <ReplaySurface
              ref={image}
              lens={lens}
              pano={fixed || view === "pano"}
              overlay={overlay}
              skateLine={line && overlay}
              opening={opening}
              puckPaths={paths}
              showPuck={showTrail}
              puckFocus={puck ? puckFocus : undefined}
              onManualChange={aim}
              onFollowChange={follow}
              onSearching={search}
              onViewChange={paused ? angle : undefined}
              onJerseys={own ? setJerseys : undefined}
              onJerseyPick={own ? pickJersey : undefined}
              focus={step ?? witness}
            />
            {following && !net?.netOnly && view === "auto" && (
              <div
                className="rp-follow"
                data-searching={searching !== undefined || undefined}
              >
                {searching !== undefined && (
                  <span>
                    {searching === null
                      ? "Player out of view"
                      : `Looking for ${printLabel(searching)}`}
                  </span>
                )}
                <Button
                  aria-label="Stop following"
                  title="Stop following"
                  onClick={() => image.current?.reset()}
                >
                  <X size={20} aria-hidden />
                  <span>Stop following</span>
                </Button>
              </div>
            )}
            {floating && (
              <div className="rp-pin-control">
                <IconButton
                  disabled={state.loading}
                  label={
                    state.playing
                      ? "Pause video"
                      : state.ended
                        ? "Replay video"
                        : "Play video"
                  }
                  onClick={toggle}
                >
                  {state.playing ? (
                    <Pause size={18} aria-hidden />
                  ) : (
                    <Play size={18} aria-hidden />
                  )}
                </IconButton>
                <span>{replayClock(state.seconds)}</span>
                {running && shift !== undefined && !control && (
                  <strong>Shift {shift + 1}</strong>
                )}
                {!!log.controls.length && (
                  <strong>
                    <span className="sr-only">Puck control </span>
                    {!state.loading && control
                      ? controlLabels[control.control]
                      : "Unobserved"}
                  </strong>
                )}
              </div>
            )}
            {net?.movie}
            {state.loading && (!net?.netOnly || state.playing) && (
              <div className="rp-wait">
                <InFlight>Loading video</InFlight>
              </div>
            )}
          </div>
          <div className="rp-console">
            <div className="rp-locate">
              <Timeline
                list={spans}
                log={clockLog}
                now={state.seconds}
                seek={go}
                net={net?.cuts}
                scrub={
                  net
                    ? {
                        playing: state.playing,
                        play: () => deck.current?.play(),
                        pause: () => deck.current?.pause(),
                        frame: (t) => {
                          // Scrub the loaded video directly. Crossing an asset boundary
                          // waits for release so a drag cannot download a whole game.
                          if (
                            activeCut(net.cuts, t) === net.cut &&
                            index.parts.some(
                              (p) =>
                                p.start <= state.seconds &&
                                state.seconds < p.start + p.seconds &&
                                t >= p.start &&
                                t < p.start + p.seconds,
                            )
                          )
                            go(t, true);
                        },
                      }
                    : undefined
                }
                sightings={times}
              />
              {jersey && (
                <JerseyFrames
                  frames={jersey}
                  current={
                    state.playing || state.loading || state.ended
                      ? undefined
                      : state.seconds
                  }
                  freeze={(time) => {
                    freeze(time);
                    inspect({ id: witnessId, time });
                    image.current?.reset();
                  }}
                />
              )}
            </div>
            {net?.controls}
            {stops && (
              <ReviewStops
                stops={stops}
                current={
                  state.playing || state.loading || state.ended
                    ? undefined
                    : state.seconds
                }
                freeze={freeze}
              />
            )}
            <ReplayToolbar
              state={state}
              first={first}
              last={last}
              go={go}
              toggle={toggle}
              playControl={playControl}
              wide={wide}
              fullscreen={fullscreen}
              rate={rate}
              speed={(s) => {
                speed(s);
                deck.current?.speed(Number(s));
              }}
              camera={
                lens
                  ? {
                      view,
                      angle,
                      fixed: lockedCamera,
                      reset: manual || following,
                      image,
                    }
                  : undefined
              }
              playerView={
                own && lens
                  ? {
                      active: map,
                      toggle: () => {
                        mapSeek.current = undefined;
                        showMap(!map);
                        if (!map) {
                          track(true);
                          deck.current?.pause();
                        }
                      },
                    }
                  : undefined
              }
            >
              <div>
                <Switch
                  label="Mark skaters"
                  disabled={lockedCamera}
                  checked={!lockedCamera && overlay}
                  onCheckedChange={(enabled) => {
                    target.current = undefined;
                    choose(undefined);
                    mapSeek.current = undefined;
                    if (!enabled) trail(false);
                    track(enabled);
                  }}
                />
                {own && overlay && paused && (
                  <Options
                    // Cached sightings and fresh numbers belong to one
                    // paused picture. Keep focus as the latter arrive.
                    // Frame option IDs and selectJersey still check revision.
                    key={state.seconds}
                    ref={picker}
                    className="rp-jersey"
                    aria-label="Follow a jersey"
                    title="Estimated jersey numbers and colors"
                    empty="Follow #"
                    value=""
                    disabled={net?.netOnly || !choices.length}
                    options={choices}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      const choice = choices.find((c) => c.id === value);
                      if (!choice) return;
                      if (choice.at !== undefined)
                        findJersey(choice.number, choice.at);
                      else if (readings)
                        image.current?.selectJersey(readings, choice.number);
                    }}
                  />
                )}

                {own && (!overlay || !paused) && (
                  <Button
                    className="rp-jersey"
                    disabled={net?.netOnly || !canPick}
                    onClick={() => {
                      focusPicker.current = true;
                      preparePick();
                    }}
                  >
                    Follow #
                  </Button>
                )}
              </div>
              {own && (
                <div>
                  <Switch
                    label="Skater trail"
                    checked={line && overlay}
                    disabled={lockedCamera || (!line && !canPick)}
                    onCheckedChange={(on) => {
                      trail(on);
                      if (on && !following) preparePick();
                    }}
                  />
                </div>
              )}
              {nextPath !== undefined && (
                <div>
                  <Switch
                    label="Puck trail"
                    disabled={net?.netOnly}
                    checked={puck}
                    onCheckedChange={showPuck}
                  />
                  <Button
                    variant="quiet"
                    aria-label={`Next path · ${stamp(nextPath, 1)}`}
                    onClick={() => findPuck(nextPath)}
                  >
                    <span>
                      Next path
                      <span className="rp-next-time">
                        {" "}
                        · {stamp(nextPath, 1)}
                      </span>
                    </span>
                  </Button>
                </div>
              )}
            </ReplayToolbar>
            {stacked && moment && (
              <div className="rp-inline-advice">
                <Advice inline moment={moment} practice={drill} />
              </div>
            )}
            {!!log.controls.length && (
              <div className="rp-line rp-live-control">
                <span>Puck control</span>
                <strong>
                  {!state.loading && control
                    ? controlLabels[control.control]
                    : "Unobserved"}
                </strong>
              </div>
            )}
          </div>
        </section>
        {selected !== undefined && times?.length ? (
          <Sightings
            number={selected}
            times={times}
            now={state.seconds}
            jump={(t) => findJersey(selected, t)}
          />
        ) : null}
        {clip && (
          <Button onClick={swap}>
            {extended ? "Back to clip" : "Watch in context"}
          </Button>
        )}
        {spans.length > 1 && (
          <p className="replay-meta">
            {spans.length - 1 === 1
              ? "1 gap in footage"
              : `${spans.length - 1} gaps in footage`}
          </p>
        )}
      </section>
      {side ? (
        <div className="rp-stack rp-overview">
          {report && !studying && (
            <Overview
              report={report}
              grounded={grounded}
              comparing={showPlayer ? (shirt ?? picked?.number) : undefined}
              scope={scope}
              shift={shift}
              goals={session?.goals}
            />
          )}

          {studying && (
            <div className="rp-detail" ref={detailPanel}>
              {study ? (
                <Breakdown
                  study={study}
                  index={plays.indexOf(study.play)}
                  onStep={onStep}
                  back={back}
                  {...training}
                  run={watch}
                />
              ) : moment ? (
                <Decision
                  moment={moment}
                  inlineAdvice={stacked}
                  back={back}
                  watch={watch}
                  freeze={stops ? undefined : () => freeze(moment.decision)}
                  practice={drill}
                  next={next ? () => pick(next) : undefined}
                />
              ) : highlight ? (
                <Highlight
                  item={highlight}
                  {...training}
                  back={back}
                  now={
                    paused || (!state.playing && !state.loading && !state.ended)
                      ? state.seconds
                      : undefined
                  }
                  freeze={freeze}
                  watch={watch}
                />
              ) : null}
            </div>
          )}
          {showPlayer && (
            <IceMap
              seconds={index.seconds}
              points={points}
              scope={range}
              log={mapLog}
              paths={paths}
              showPuck={showTrail && !state.loading && !state.ended}
              findPuck={findPuck}
              shirt={shirt}
              viewer={viewer}
              hint={skater?.number ?? recap?.number}
              choose={chooseMapJersey}
              catalog={catalog}
              loading={loadingJerseys}
              mode={mode}
              setMode={setMode}
              now={state.seconds}
              seek={findPosition}
              pick={(jump) => pick(jump, true)}
            />
          )}
          <div hidden={studying}>
            <Chapters
              groups={groups}
              log={log}
              scope={scope}
              filter={eventFilter}
              onFilterChange={setEventFilter}
              select={pick}
              current={current}
              observations={showPlayer ? observations : undefined}
              shirt={showPlayer ? shirt : undefined}
              shift={shift}
              shiftNumber={skater?.number}
              watchAll={sequenceKey ? () => chooseShift(0, true) : undefined}
              stopAfter={running ? () => setQueue(undefined) : undefined}
              choose={chooseShift}
              watch={watch}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
