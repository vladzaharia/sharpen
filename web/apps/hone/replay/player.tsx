import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  FastForward,
  Maximize,
  Minimize,
  Pause,
  Play,
  Rewind,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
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
  Segmented,
  Switch,
} from "../../../../packages/ui/src";
import type { ReplayIndex } from "../../../../src/team/coaching/replay-format";
import type { ReplayPlay } from "../../../../src/team/coaching/replay-plays";
import { playExclusively } from "../lesson/playback";
import type { ReadReplay } from "./access";
import { sameExposure } from "./clock";
import { Deck, type DeckState } from "./deck";
import { JerseyFrames, jerseyFrames } from "./jersey-frames";
import { Decision } from "./moments";
import { Breakdown, Chapters, type Study } from "./plays";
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
import type { ViewProps } from "./viewer";

type Props = ViewProps & {
  load: ReadReplay;
  index: ReplayIndex;
  plays: ReplayPlay[];
  unavailable: () => void;
};
const views = [
  { value: "auto", label: "Auto" },
  { value: "pano", label: "Pano" },
];
const speeds = [0.25, 0.5, 1, 1.5, 2].map((s) => ({
  id: String(s),
  name: `${s}×`,
}));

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
}: {
  list: Window[];
  sightings?: number[];
  now: number;
  seek: (t: number) => void;
}) {
  const dragging = useRef(false);
  const [draft, preview] = useState<number>();
  const lo = list[0]?.start ?? 0;
  const hi = list.at(-1)?.end ?? lo;
  const value = Math.max(lo, Math.min(hi, draft ?? now));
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
          onPointerDown={(e) => {
            dragging.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerCancel={() => {
            dragging.current = false;
            preview(undefined);
          }}
          onLostPointerCapture={(e) => {
            if (dragging.current) {
              dragging.current = false;
              seek(e.currentTarget.valueAsNumber);
              preview(undefined);
            }
          }}
          onChange={(e) => {
            const at = e.currentTarget.valueAsNumber;
            if (dragging.current) preview(at);
            else seek(at);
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
  review,
  session,
  number,
  plays,
  jumps,
  practice,
  unavailable,
}: Props) {
  const deck = useRef<Deck | null>(null);
  const image = useRef<ReplaySurfaceHandle>(null);
  const box = useRef<HTMLElement>(null);
  const picture = useRef<HTMLDivElement>(null);
  const playControl = useRef<HTMLButtonElement>(null);
  const [floating, float] = useState(false);
  const [view, angle] = useState("auto");
  const [overlay, track] = useState(false);
  const [jerseys, setJerseys] = useState<JerseyList>();
  const [manual, aim] = useState(false);
  const [following, follow] = useState(false);
  const [wide, expand] = useState(false);
  const [rate, speed] = useState("1");
  const [extended, context] = useState(false);
  const [inspection, inspect] = useState<{ id: string; time: number }>();
  const [study, open] = useState<Study | undefined>(() => {
    const play = plays.find((p) => p.start === bookmark?.start);
    if (!play) return;
    const i = bookmark?.step;
    return {
      play,
      step: i !== undefined && play.steps[i]?.seconds === at ? i : undefined,
    };
  });
  const [active, select] = useState(bookmark?.read);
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
  const next = pos >= 0 ? list[pos + 1] : undefined;
  const [current, mark] = useState<number | string | undefined>(
    bookmark?.read ?? bookmark?.start ?? (at > 0 ? at : undefined),
  );
  const [state, update] = useState<DeckState>({
    seconds: at,
    playing: false,
    loading: true,
    ended: false,
  });
  const step =
    study?.step !== undefined ? study.play.steps[study.step] : undefined;
  const range = study?.play ?? moment ?? (extended ? undefined : clip);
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
  const paused = !fixed && !state.loading && !state.playing && !state.ended;
  const readings = own && overlay && paused ? jerseys : undefined;
  const catalog = useSightings(
    own && overlay && !!index.lens && !range,
    id,
    load,
    index,
    unavailable,
  );
  const [picked, choose] = useState<{ number: number; local: number }>();
  const pickJersey = useCallback(
    (number: number | undefined, local: number) => {
      choose(number === undefined ? undefined : { number, local });
    },
    [],
  );
  const times = picked && catalog.get(picked.number);
  const target = useRef<
    { number: number; at: number; deck: Deck; priorLocal?: number } | undefined
  >(undefined);
  const skater = session?.skaters.find((s) => String(s.number) === number);
  const choices = useMemo(
    () =>
      paused ? jerseyOptions(readings, catalog, state.seconds, skater) : [],
    [paused, readings, catalog, state.seconds, skater],
  );
  // A sighting is only a seek destination. Wait for a freshly authorized
  // paused picture, then require the same selection checks as a direct tap.
  useLayoutEffect(() => {
    const jump = target.current;
    if (!jump) return;
    if (
      !overlay ||
      range ||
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
      image.current?.selectJersey(readings, jump.number, jump.priorLocal);
    } else {
      // Configuration after a seek can produce the paused list in a
      // second layout pass. Never retry the jump on a later picture.
      const clear = requestAnimationFrame(() => {
        if (target.current === jump) target.current = undefined;
      });
      return () => cancelAnimationFrame(clear);
    }
  }, [overlay, range, readings, state.loading, state.playing, state.seconds]);
  const failed = useEffectEvent(unavailable);
  useLayoutEffect(() => {
    const d = new Deck({
      index,
      movieUrl: (part) => load.movieUrl?.(id, part),
      load: (part, map, signal) =>
        load(id, { part, ...(map && { map: 1 as const }) }, signal),
      frame: (video, t, tick, join, skipped) =>
        image.current?.frame(video, t, tick, !tick && flat(t), join, skipped),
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
    else if (resume) d.cue(resume.start, resume.end, at);
    else d.seek(seekable(ranges(index), at));
    const suspend = () => {
      if (document.hidden) d.pause();
    };
    document.addEventListener("visibilitychange", suspend);
    return () => {
      document.removeEventListener("visibilitychange", suspend);
      target.current = undefined;
      d.dispose();
      deck.current = null;
    };
  }, [load, id, index, at, clip, resume, flat]);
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
      float(
        !wide &&
          getComputedStyle(pic).position === "sticky" &&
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
    target.current = undefined;
    unfreeze();
    if (pause) deck.current?.pause();
    deck.current?.seek(seekable(spans, t, t < state.seconds));
  }
  function showScreen() {
    const target = box.current;
    if (!target) return;
    if (target.getClientRects().length)
      target.scrollIntoView({ block: "nearest" });
    else picture.current?.scrollIntoView({ block: "nearest" });
  }
  function findJersey(n: number, t: number) {
    inspect(undefined);
    const d = deck.current;
    if (!d || !catalog.get(n)?.includes(t)) return;
    const priorLocal = picked?.number === n ? picked.local : undefined;
    if (priorLocal === undefined) choose(undefined);
    mark(undefined);
    d.pause();
    image.current?.reset();
    target.current = { number: n, at: t, deck: d, priorLocal };
    d.seek(t);
    showScreen();
  }
  function pick(jump: Jump) {
    inspect(undefined);
    target.current = undefined;
    const p = jump.play;
    select(jump.moment?.id);
    if (jump.moment) {
      open(undefined);
      deck.current?.cue(jump.moment.start, jump.moment.end);
    } else if (p) {
      open({ play: p });
      deck.current?.cue(p.start, p.end);
    } else {
      deck.current?.pause();
      go(jump.at);
    }
    mark(jump.moment?.id ?? jump.at);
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
    d?.releaseCue();
    d?.seek(seekable(ranges(index), state.seconds));
  }
  function toggle() {
    if (state.playing) deck.current?.pause();
    else {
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
  const drill = practice
    ? (i: number, detail: string) =>
        practice(i, detail, {
          at: step?.seconds ?? state.seconds,
          ...(study && { start: study.play.start, step: study.step }),
          ...(moment && { read: moment.id }),
        })
    : undefined;
  function watch() {
    unfreeze();
    showScreen();
    image.current?.reset();
    deck.current?.cue(first, last);
    deck.current?.play();
  }
  const groups = useMemo(
    () => events(session, number, plays, list),
    [session, number, plays, list],
  );
  const side = !!(groups.length || study);
  const lens = index.lens;
  const backFrame = (
    <IconButton
      label="Back 0.2 seconds"
      variant="quiet"
      disabled={state.seconds <= first}
      onClick={() => go(state.seconds - 0.2, true)}
    >
      <ChevronLeft size={19} aria-hidden />
    </IconButton>
  );
  const nextFrame = (
    <IconButton
      label="Forward 0.2 seconds"
      variant="quiet"
      disabled={state.seconds >= last - 1 / 30}
      onClick={() => go(state.seconds + 0.2, true)}
    >
      <ChevronRight size={19} aria-hidden />
    </IconButton>
  );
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
              onManualChange={aim}
              onFollowChange={follow}
              onViewChange={paused ? angle : undefined}
              onJerseys={own ? setJerseys : undefined}
              onJerseyPick={own ? pickJersey : undefined}
              focus={step ?? witness}
            />
            {following && view === "auto" && (
              <div className="rp-follow">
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
            {floating && !state.loading && (
              <div className="rp-pin-control">
                <IconButton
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
              </div>
            )}
            {state.loading && (
              <div className="rp-wait">
                <InFlight>Loading video</InFlight>
              </div>
            )}
          </div>
          <div className="rp-console">
            <div className="rp-locate">
              <Timeline
                list={spans}
                now={state.seconds}
                seek={go}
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
            <div className="rp-line rp-actions">
              <IconButton
                label="Back 5 seconds"
                variant="quiet"
                disabled={state.seconds <= first}
                onClick={() => go(state.seconds - 5)}
              >
                <Rewind size={19} aria-hidden />
              </IconButton>
              {backFrame}
              <IconButton
                ref={playControl}
                label={
                  state.playing ? "Pause" : state.ended ? "Replay" : "Play"
                }
                variant="primary"
                onClick={toggle}
              >
                {state.playing ? (
                  <Pause size={20} aria-hidden />
                ) : state.ended ? (
                  <RotateCcw size={20} aria-hidden />
                ) : (
                  <Play size={20} aria-hidden />
                )}
              </IconButton>
              {nextFrame}
              <IconButton
                label="Forward 5 seconds"
                variant="quiet"
                disabled={state.seconds >= last - 1 / 30}
                onClick={() => go(state.seconds + 5)}
              >
                <FastForward size={19} aria-hidden />
              </IconButton>
              <div className="rp-rate">
                <Options
                  aria-label="Playback speed"
                  value={rate}
                  options={speeds}
                  onChange={(e) => {
                    const s = e.currentTarget.value;
                    speed(s);
                    deck.current?.speed(Number(s));
                  }}
                />
              </div>
              <IconButton
                label={wide ? "Exit full screen" : "Full screen"}
                variant="quiet"
                onClick={fullscreen}
              >
                {wide ? (
                  <Minimize size={19} aria-hidden />
                ) : (
                  <Maximize size={19} aria-hidden />
                )}
              </IconButton>
            </div>
            {lens && (
              <div className="rp-line rp-camera">
                <Segmented
                  label="Camera"
                  hideLabel
                  disabled={fixed}
                  options={views}
                  value={fixed ? "" : view}
                  onValueChange={angle}
                />
                <div className="rp-line rp-zoom">
                  {backFrame}
                  <IconButton
                    label="Zoom out"
                    variant="quiet"
                    disabled={fixed || view === "pano"}
                    onClick={() => image.current?.zoom(-1)}
                  >
                    <ZoomOut size={19} aria-hidden />
                  </IconButton>
                  <IconButton
                    label="Zoom in"
                    variant="quiet"
                    disabled={fixed || view === "pano"}
                    onClick={() => image.current?.zoom(1)}
                  >
                    <ZoomIn size={19} aria-hidden />
                  </IconButton>
                  <IconButton
                    label="Reset camera"
                    variant="quiet"
                    disabled={
                      fixed || !(manual || following) || view === "pano"
                    }
                    onClick={() => image.current?.reset()}
                  >
                    <Crosshair size={19} aria-hidden />
                  </IconButton>
                  {nextFrame}
                </div>
                <div className="rp-line rp-tracking">
                  <Switch
                    label="Mark skaters"
                    disabled={fixed}
                    checked={!fixed && overlay}
                    onCheckedChange={(enabled) => {
                      target.current = undefined;
                      choose(undefined);
                      track(enabled);
                    }}
                  />
                  {own && overlay && (
                    <Options
                      key={readings?.revision}
                      className="rp-jersey"
                      aria-label="Follow a jersey"
                      title="Estimated jersey numbers and colors"
                      empty="Follow #"
                      value=""
                      disabled={!choices.length}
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
                </div>
              </div>
            )}
          </div>
        </section>
        {picked !== undefined && times?.length ? (
          <Sightings
            number={picked.number}
            times={times}
            now={state.seconds}
            jump={(t) => findJersey(picked.number, t)}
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
      {study ? (
        <Breakdown
          study={study}
          onStep={onStep}
          back={back}
          practice={drill}
          run={watch}
        />
      ) : moment ? (
        <Decision
          moment={moment}
          back={back}
          watch={watch}
          freeze={stops ? undefined : () => freeze(moment.decision)}
          practice={drill}
          next={next ? () => pick(next) : undefined}
        />
      ) : (
        <Chapters groups={groups} select={pick} current={current} />
      )}
    </div>
  );
}
