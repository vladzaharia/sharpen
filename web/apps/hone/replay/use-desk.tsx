import {
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReplayIndex } from "../../../../src/team/coaching/replay-format";
import type { ReplayGoal } from "../../../../src/team/coaching/replay-goals";
import type { ReplayHighlight } from "../../../../src/team/coaching/replay-highlights";
import type { ReplayPlay } from "../../../../src/team/coaching/replay-plays";
import {
  printColor,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import type { ReplayPuckPath } from "../../../../src/team/coaching/replay-puck";
import type { ReplayReturn } from "../data";
import { useFullScreen } from "../full-screen";
import { playExclusively } from "../lesson/playback";
import type { ReadReplay } from "./access";
import { againFrom, againSpeed, isAgain } from "./again";
import { sameExposure } from "./clock";
import { OpensWide } from "./context";
import { Deck, type DeckState, rejoin } from "./deck";
import { nextMoment, readFilter, reviewEvents } from "./event-filter";
import {
  activeControl,
  gameLog,
  highlightId,
  isHighlightId,
  jumpId,
  shiftSeries,
  shiftWindow,
} from "./game-log";
import { jerseyFrames, personalJersey } from "./jersey-frames";
import type { Pose } from "./lens";
import { type NetAngle, useNetView } from "./net-view";
import type { Study } from "./plays";
import type { Reel } from "./reel";
import { closestSample } from "./route-data";
import { useMotion } from "./route-load";
import { reviewedRoute } from "./route-open";
import { canUseShifts, mapReview, pathsInView } from "./scope";
import { useSightings } from "./sightings";
import { reviewStops } from "./stops";
import { Passed } from "./strip";
import type { Followed, JerseyList, ReplaySurfaceHandle } from "./surface";
import { events, type Jump, ranges, seekable, type Window } from "./timeline";
import type { ViewProps } from "./viewer";
import { firstWay } from "./way";
import { copyFilm } from "./world/beside";

/** Where a film stood when its player went, for the player of its next reading to go on from. */
export type Stood =
  | { id: string; reading?: string; lost: Deck["lost"]; range?: Window }
  | undefined;

export type DeskProps = ViewProps & {
  load: ReadReplay;
  index: ReplayIndex;
  /** Which reading of the film this is. */
  reading?: string;
  stood?: RefObject<Stood>;
  plays: ReplayPlay[];
  highlights?: ReplayHighlight[];
  puckPaths?: ReplayPuckPath[];
  goals?: ReplayGoal[];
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

/** A framing kept from an older visit holds until the next play, unless the
 * picture has been put back in between. */
export function olderFraming(reset: () => void) {
  let older = false;
  return {
    /** The framing on the screen is the older visit's. */
    kept() {
      older = true;
    },
    aimed(manual: boolean) {
      if (!manual) older = false;
    },
    unhold() {
      if (!older) return;
      older = false;
      reset();
    },
  };
}

/** A part a question is asked about, and where the film was before it. */
type Part = {
  window: Window;
  left(): void;
  back: {
    seconds: number;
    zoom?: Pose;
    view: string;
    net?: NetAngle;
  };
};

/** Everything the film page knows and can do; nothing here is drawn. */
export function useDesk({
  id,
  at,
  bookmark,
  load,
  index,
  reading,
  stood,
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
  goals,
  jumps,
  practice,
  lessons,
  learn,
  unavailable,
}: DeskProps) {
  const deck = useRef<Deck | null>(null);
  const image = useRef<ReplaySurfaceHandle>(null);
  const box = useRef<HTMLDivElement>(null);
  /** All of the page, so that full screen has the controls and the views. */
  const room = useRef<HTMLElement>(null);
  const [passed] = useState(() => new Passed());
  const picture = useRef<HTMLDivElement>(null);
  // The small film shares the surface's last approved exposure, even at a
  // pause or the end of a cue. Mounting it must never move the deck clock.
  const [small, beside] = useState<HTMLCanvasElement | null>(null);
  const inset = useMemo(
    () =>
      small
        ? {
            width: small.width,
            paint: (source?: HTMLCanvasElement) => copyFilm(source, small),
          }
        : undefined,
    [small],
  );
  const detailPanel = useRef<HTMLDivElement>(null);
  const returnTarget = useRef<{ from: HTMLElement; row: string } | null>(null);
  const [view, angle] = useState(bookmark?.angle === "pano" ? "pano" : "auto");
  /** The page says how the film is being watched. */
  const ways = useRef<ReplayReturn["way"]>(undefined);
  const startMap = !!(
    (bookmark?.chart === undefined ? playerView : bookmark.chart) &&
    !clip &&
    index.lens &&
    (session || id.startsWith("game-"))
  );
  const [mode, setMode] = useState<string | undefined>(bookmark?.chart?.mode);
  const [map, showMap] = useState(startMap);
  const [eventFilter, setEventFilter] = useState(
    bookmark?.eventFilter ?? "all",
  );
  const [selection, showShirt] = useState<number | null>();
  const mapSeek = useRef<number | undefined>(undefined);
  const [jerseys, setJerseys] = useState<JerseyList>();
  const [manual, setManual] = useState(false);
  const [framing] = useState(() => olderFraming(() => image.current?.reset()));
  const aim = useCallback(
    (on: boolean) => {
      framing.aimed(on);
      setManual(on);
    },
    [framing],
  );
  const [following, follow] = useState(false);
  const [followed, followPath] = useState<Followed>();
  // Numbers put right by hand are read again, with everything open left as it is.
  const [revision, setRevision] = useState(0);
  const screen = useFullScreen(room);
  const left = useContext(OpensWide);
  const enter = useEffectEvent(() => left && screen.expand(true));
  const close = useEffectEvent(() => left?.back());
  const filled = useRef(false);
  useEffect(() => enter(), []);
  useEffect(() => {
    if (filled.current && !screen.wide) close();
    filled.current = screen.wide;
  }, [screen.wide]);
  const [rate, speed] = useState(bookmark?.rate ?? "1");
  const [extended, context] = useState(!!left?.whole);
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
  const [seek, setSeek] = useState(0);
  const [state, update] = useState<DeckState>({
    seconds: at,
    playing: false,
    loading: true,
    ended: false,
  });
  const step =
    study?.step !== undefined ? study.play.steps[study.step] : undefined;
  const groups = useMemo(
    () => events(session, number, plays, list, goals),
    [session, number, plays, list, goals],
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
  const unseen = useRef(false);
  const running =
    !!queue && queue === sequenceKey && !studying && shift !== undefined;
  /** My shifts, while nothing but them is played. */
  const [rolled, roll] = useState<Reel>();
  /** A part a question is asked about. It lies over whatever is played, which stays as it is. */
  const [part, showPart] = useState<Part>();
  const reel = part ? undefined : rolled;
  const completed = useEffectEvent((start: number, end: number) => {
    // It rests on its last picture until it is answered.
    if (part) return;
    if (reel) {
      const shift = reel.shifts[reel.at];
      if (reel.over || shift?.start !== start || shift.end !== end) return;
      if (reel.at + 1 < reel.shifts.length)
        hopShift(reel.at + 1, !document.hidden);
      else roll({ ...reel, over: true });
      return;
    }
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
      const { from, row } = returnTarget.current;
      returnTarget.current = null;
      // The list was drawn anew: the pressed row is found again by its id.
      const original = from.isConnected
        ? from
        : document.querySelector<HTMLElement>(
            `.hone-room__block-body [data-jump="${CSS.escape(row)}"]`,
          );
      if (original?.getClientRects().length) {
        original.focus({ preventScroll: true });
        original.scrollIntoView({ block: "nearest", behavior: "instant" });
      }
    }
  }, [studying]);
  /** What is played without a question over it. */
  const under =
    rolled?.shifts[rolled.at] ??
    study?.play ??
    moment ??
    contextWindow ??
    scope ??
    (extended ? undefined : clip);
  const range = part?.window ?? under;
  const cued = useRef(range);
  cued.current = range;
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
  /** Somebody in the picture can be pressed. */
  const overlay = own && !!index.lens;
  const paused = !fixed && !state.loading && !state.ended && !state.playing;
  const readings = own && overlay && paused ? jerseys : undefined;
  // "In view" stays chosen away from the map, so the jersey stays read.
  const showPlayer =
    own && !!index.lens && (map || readFilter(eventFilter).view === "visible");
  const {
    catalog,
    loading: loadingJerseys,
    retry: retryJerseys,
    only,
  } = useSightings(
    own && !!index.lens && (following || !!followed || showPlayer),
    id,
    load,
    index,
    unavailable,
    revision,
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
  const chartCatalog = useMemo(
    () =>
      only === undefined
        ? catalog
        : new Map([...catalog].filter(([key]) => printColor(key) === only)),
    [catalog, only],
  );
  // Sightings stay whole; a chart is followed only where one is given.
  const wanted = selection === undefined ? suggested : (selection ?? undefined);
  const shirt =
    wanted !== undefined && (only === undefined || printColor(wanted) === only)
      ? wanted
      : undefined;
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
  const { rows: observations, retry: retryPositions } = useMotion(
    id,
    load,
    index,
    showPlayer && !loadingJerseys ? shirt : undefined,
    unavailable,
    revision,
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
  const { view: whose } = readFilter(eventFilter);
  const during = whose === "ice" && canUseShifts(log, scope, studying);
  const inView =
    whose === "visible" &&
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
  const pathTimes = useMemo(
    () => paths?.flatMap((path) => (path[0] ? [path[0][0] / 1e6] : [])),
    [paths],
  );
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
  const selected = picked?.number ?? (map ? shirt : undefined);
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
  /** The last seconds once more, slowly. It ends by itself. */
  const [asked, repeat] = useState<Window>();
  const repeated = asked && isAgain(asked, state) ? asked : undefined;
  const pace = repeated ? againSpeed : Number(rate);
  const failed = useEffectEvent(unavailable);
  // Film lost to the signal leaves the page standing, and returns with it.
  const [lost, setLost] = useState(false);
  const [again, setAgain] = useState(0);
  /** A picture of the film stands on the screen. */
  const [drawn, setDrawn] = useState(false);
  const held = useRef<{ lost: Deck["lost"]; range?: Window }>(undefined);
  useEffect(() => {
    if (!lost) return;
    const back = () => {
      setLost(false);
      setAgain((times) => times + 1);
    };
    addEventListener("online", back, { once: true });
    return () => removeEventListener("online", back);
  }, [lost]);
  // A new replay starts at its requested time. A saved frame from a drill
  // or a teaching stop must still be there when the skater comes back.
  const autoplay =
    !netId && !bookmark?.paused && (fromStart || bookmark?.step === undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `again` makes a new deck
  useLayoutEffect(() => {
    setDrawn(false);
    const d = new Deck({
      index,
      jumped: () => setSeek((n) => n + 1),
      completed: (start, end) => completed(start, end),
      movieUrl: (part) => load.movieUrl?.(id, part),
      load: (part, map, signal) =>
        load(id, { part, ...(map && { map: 1 as const }) }, signal),
      frame: (video, t, tick, join, skipped) => {
        const canvas = image.current?.frame(
          video,
          t,
          tick,
          !tick && flat(t),
          join,
          skipped,
          d.preview,
        );
        if (canvas) passed.take(canvas, t);
        setDrawn(true);
      },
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
        if (reason === "blocked") return;
        if (navigator.onLine) return failed();
        held.current = { lost: d.lost, range: cued.current };
        setLost(true);
      },
    });
    deck.current = d;
    choose(undefined);
    const before = stood?.current;
    if (stood) stood.current = undefined;
    if (before?.id === id && before.reading !== reading) held.current = before;
    const from = held.current?.lost;
    const then = held.current?.range;
    held.current = undefined;
    d.speed(pace);
    if (from) d.cue(range?.start ?? 0, range?.end, rejoin(from, then, range));
    else if (clip && extended) d.seek(clip.start);
    else if (clip) d.cue(clip.start, clip.end);
    else if (resume)
      d.cue(resume.start, resume.end, fromStart ? resume.start : at);
    else d.seek(seekable(ranges(index), at));
    if (!from && bookmark?.zoom) {
      image.current?.hold?.(bookmark.zoom);
      framing.kept();
    }
    if ((from?.playing ?? autoplay) && !document.hidden) d.play();
    const suspend = () => {
      if (document.hidden) d.pause();
    };
    document.addEventListener("visibilitychange", suspend);
    return () => {
      document.removeEventListener("visibilitychange", suspend);
      mapSeek.current = undefined;
      target.current = undefined;
      if (stood) {
        const lost = d.lost ?? d.place();
        stood.current = { id, reading, lost, range: cued.current };
      }
      d.dispose();
      deck.current = null;
    };
  }, [
    load,
    id,
    index,
    at,
    clip,
    resume,
    flat,
    autoplay,
    fromStart,
    passed,
    again,
    reading,
    stood,
  ]);
  useLayoutEffect(() => deck.current?.speed(pace), [pace]);
  useLayoutEffect(() => {
    if (!repeated) repeat(undefined);
  }, [repeated]);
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
    // The stage, not the film in it: the goalie view hides the film.
    const stage = box.current;
    if (!state.playing || !d || !stage) return;
    const pause = () => d.pause();
    const release = playExclusively(pause);
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver((entries) => {
            const entry = entries.at(-1);
            // Play asked for out of sight holds until the film has been seen.
            if (entries.some((one) => one.isIntersecting))
              unseen.current = false;
            // The heat map takes the film's place on a phone; it plays on.
            if (
              entry &&
              !entry.isIntersecting &&
              !unseen.current &&
              !entry.target.closest('[data-view="heat"]')
            )
              pause();
          });
    observer?.observe(stage);
    return () => {
      observer?.disconnect();
      release();
    };
  }, [state.playing]);
  function unfreeze() {
    inspect(undefined);
    if (study?.step !== undefined) open({ play: study.play });
  }
  /** To another shift of mine; played on, or resting on its first picture. */
  function hopShift(to: number, play = state.playing, from = reel) {
    const d = deck.current;
    const shift = from?.shifts[to];
    if (!from || !shift || !d) return;
    mark(undefined);
    mapSeek.current = undefined;
    target.current = undefined;
    inspect(undefined);
    roll({ ...from, at: to, over: undefined });
    d.cue(shift.start, shift.end);
    const next = from.shifts[to + 1];
    if (next) d.ahead(next.start);
    if (play) d.play();
  }
  /** Shows the part a question is about, and keeps where the film was before the
   * first one. `left`: the film went elsewhere without an answer. */
  function askPart(window: Window, left: () => void) {
    const d = deck.current;
    if (!d) return;
    showPart({
      window,
      left,
      back: part?.back ?? {
        seconds: state.seconds,
        zoom: image.current?.held?.(),
        view,
        net: net?.selected,
      },
    });
    mapSeek.current = undefined;
    target.current = undefined;
    inspect(undefined);
    image.current?.reset();
    net?.choose("rink");
    if (view === "pano") angle("auto");
    d.cue(window.start, window.end);
    d.play();
  }
  /** To the moment and the view the question was opened from, at rest. */
  function leaveAsked() {
    const d = deck.current;
    if (!part || !d) return;
    const { seconds, zoom, view, net: camera } = part.back;
    showPart(undefined);
    d.pause();
    // Its last picture is before its end.
    if (under)
      d.cue(under.start, under.end, Math.min(seconds, under.end - 0.04));
    else {
      d.releaseCue();
      d.seek(seekable(windows, seconds));
    }
    angle(view);
    if (camera) net?.choose(camera);
    image.current?.reset();
    if (zoom) image.current?.hold?.(zoom);
  }
  /** The film goes somewhere else by another key: the question is over. */
  function dropAsked() {
    part?.left();
    showPart(undefined);
  }
  /** Out of whatever part of the game is played. */
  function leavePart() {
    dropAsked();
    select(undefined);
    showPiece(undefined);
    open(undefined);
    showShift(undefined);
    setQueue(undefined);
    roll(undefined);
  }
  function playShifts(shifts: readonly Window[]) {
    if (clip || !shifts.length) return;
    leavePart();
    image.current?.reset();
    const back = rolled?.back ?? {
      seconds: part?.back.seconds ?? state.seconds,
      playing: !part && state.playing,
    };
    hopShift(0, true, { shifts, at: 0, back });
  }
  /** To the moment the game was left at. */
  function leaveShifts() {
    const d = deck.current;
    if (!reel || !d) return;
    const { seconds, playing } = reel.back;
    leavePart();
    d.pause();
    d.releaseCue();
    d.seek(seekable(windows, seconds));
    if (playing) d.play();
  }
  function go(t: number, pause = false) {
    if (reel?.over) roll({ ...reel, over: undefined });
    framing.unhold();
    mark(undefined);
    mapSeek.current = undefined;
    target.current = undefined;
    unfreeze();
    if (pause) deck.current?.pause();
    deck.current?.seek(seekable(spans, t, t < state.seconds));
  }
  function findPuck(t: number) {
    if (!pathTimes?.includes(t)) return;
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
    dropAsked();
    roll(undefined);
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
    dropAsked();
    setQueue(undefined);
    roll(undefined);
    if (!studying && (jump.play || jump.moment || jump.highlight)) {
      const el = document.activeElement;
      returnTarget.current =
        el instanceof HTMLElement && el.closest(".hone-room__block-body")
          ? { from: el, row: String(jumpId(jump)) }
          : null;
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
      if (studying || rolled || part) {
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
  const nextAgain = repeated ?? againFrom(state.seconds, first);
  function playAgain() {
    const d = deck.current;
    if (!d || !nextAgain) return;
    if (reel?.over) roll({ ...reel, over: undefined });
    mark(undefined);
    mapSeek.current = undefined;
    target.current = undefined;
    unfreeze();
    repeat(nextAgain);
    d.seek(seekable(spans, nextAgain.start, true));
    d.play();
  }
  function toggle() {
    if (reel?.over) return hopShift(0, true);
    mapSeek.current = undefined;
    if (state.playing) deck.current?.pause();
    else {
      mark(undefined);
      unfreeze();
      deck.current?.play();
    }
  }
  /** From the bar that stays when the film is scrolled away. */
  function toggleUnseen() {
    unseen.current = !state.playing;
    toggle();
  }
  /** Rests the film until the answer is called. */
  function hold() {
    const on = state.playing;
    deck.current?.pause();
    return () => {
      // Leaving the app ends a drag too, and film never starts unseen.
      if (on && !document.hidden) deck.current?.play();
    };
  }
  /** To any place of the recording, out of a clip or a shift too. */
  function leave(t: number) {
    framing.unhold();
    if (!clip && range) {
      leavePart();
      deck.current?.releaseCue();
    }
    mark(undefined);
    mapSeek.current = undefined;
    target.current = undefined;
    inspect(undefined);
    deck.current?.seek(seekable(clip ? spans : windows, t, t < state.seconds));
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
    const zoom = part ? part.back.zoom : image.current?.held?.();
    const angle =
      net && net.selected !== "rink"
        ? net.selected
        : view === "pano"
          ? view
          : undefined;
    const way = ways.current;
    const chart =
      own && index.lens
        ? showPlayer
          ? {
              ...((mode === "line" || mode === "heat") && {
                mode: mode as "line" | "heat",
              }),
              selection:
                selection === undefined
                  ? bookmark?.chart?.selection
                  : selection,
            }
          : null
        : undefined;
    return {
      // Only what the rest of the bookmark would not bring back by itself.
      ...(way &&
        way !== firstWay(chart, !!(study || moment || highlight)) && { way }),
      ...(angle && { angle }),
      ...(rate !== "1" && { rate }),
      ...(zoom && { zoom }),
      at: part?.back.seconds ?? step?.seconds ?? state.seconds,
      paused: true,
      ...(eventFilter !== "all" && { eventFilter }),
      ...(shift !== undefined && { shift }),
      ...(chart !== undefined && { chart }),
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
  const net = useNetView(
    id,
    netId,
    state,
    pace,
    spans,
    (t) => go(t, true),
    bookmark?.angle === "pano" ? "rink" : bookmark?.angle,
  );
  const lockedCamera = fixed || !!net?.netOnly;
  /** Stops where a jersey was read, and marks who wears it. */
  function showJersey(time: number) {
    freeze(time);
    inspect({ id: witnessId, time });
    image.current?.reset();
  }
  return {
    lost,
    ways,
    showJersey,
    id,
    index,
    clip,
    session,
    plays,
    highlights,
    bookmark,
    deck,
    image,
    box,
    room,
    passed,
    hold,
    leave,
    picture,
    beside,
    inset,
    detailPanel,
    view,
    angle,
    overlay,
    setMode,
    map,
    showMap,
    eventFilter,
    setEventFilter,
    setJerseys,
    manual,
    aim,
    following,
    follow,
    followed,
    followPath,
    revision,
    reread() {
      setRevision((n) => n + 1);
      void deck.current?.remap();
    },
    pause: () => deck.current?.pause(),
    ...screen,
    rate,
    speed,
    extended,
    study,
    moment,
    current,
    state,
    seekNumber: seek,
    unavailable,
    step,
    groups,
    windows,
    log,
    highlight,
    shift,
    scope,
    studying,
    opening,
    sequenceKey,
    setQueue,
    running,
    reel,
    again: repeated,
    playAgain: nextAgain && playAgain,
    playShifts,
    leaveShifts,
    hopShift,
    /** The part a question is asked about, while it is. */
    part,
    askPart,
    leaveAsked,
    range,
    spans,
    stops,
    jersey,
    witness,
    first,
    last,
    fixed,
    own,
    paused,
    readings,
    catalog,
    chartCatalog,
    loadingJerseys,
    retryJerseys,
    retryPositions,
    skater,
    mine,
    viewer,
    report,
    /** The reader's own number, or "You" while none is known. */
    self: own ? String(report?.number ?? mine ?? "You") : undefined,
    grounded,
    shirt,
    picked,
    pickJersey,
    showPlayer,
    observations,
    next,
    paths,
    puckFocus,
    points,
    mapLog,
    clockLog,
    selected,
    times,
    control,
    go,
    findPuck,
    chooseMapJersey,
    findJersey,
    findPosition,
    chooseShift,
    pick,
    freeze,
    onStep,
    back,
    toggle,
    toggleUnseen,
    swap,
    training,
    watch,
    net,
    lockedCamera,
    drawn,
    trouble: lost ? ("signal" as const) : undefined,
  };
}
export type Desk = ReturnType<typeof useDesk>;
