import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
} from "lucide-react";
import {
  type KeyboardEvent,
  lazy,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Button,
  Crest,
  Failure,
  Field,
  IconButton,
  InFlight,
  Options,
} from "../../../../packages/ui/src";
import { unitOf } from "../../../../src/team/coaching/reads";
import {
  type ClipMarker,
  type EvidenceGame,
  type Finding,
  teaching,
  topics,
} from "../../../../src/team/coaching/topics";
import { scrollerOf, viewOf } from "../../scroller";
import { clubDay } from "../club-zone";
import { FilmStyles } from "../film/styles";
import style from "../learn/clips.css?url";
import { SpeedButton, stopPlayback } from "../lesson";
import { decoderOffset } from "../replay/clock";
import { AngleContext } from "../replay/context";
import { OneClip } from "../replay/drawings";
import { JerseyFrames, jerseyFrames } from "../replay/jersey-frames";
import { rinkFor } from "../replay/paired";
import {
  count,
  observationTime,
  type ReviewProps,
  type Surface,
} from "./model";

const Replay = lazy(async () => ({
  default: (await import("../replay/viewer")).Viewer,
}));

type FetchClip = ReviewProps["clip"];

class PlaybackError extends Error {
  /** Its message is a sentence for a person. */
  readonly written = true;
  constructor(readonly code: "load" | "format") {
    super(
      code === "load"
        ? "Couldn’t load this clip"
        : "This clip can’t play on this device.",
    );
    this.name = "PlaybackError";
  }
}

function Movie({
  item,
  label,
  last,
  clip,
  retry,
}: {
  item: ClipMarker;
  label: string;
  last: boolean;
  clip: FetchClip;
  retry: () => void;
}) {
  const { id, sourceStart } = item;
  const media = useRef<HTMLVideoElement>(null);
  const [source, setSource] = useState<string | PlaybackError>();
  const [slow, speed] = useState(false);
  const [duration, loaded] = useState(0);
  const [pausedAt, paused] = useState<number>();
  const ready = Number.isFinite(duration) && duration > 0;
  const jersey =
    ready &&
    sourceStart !== undefined &&
    jerseyFrames(item.print, [
      { start: sourceStart, end: sourceStart + duration },
    ]);
  const request = useEffectEvent(clip);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    async function load() {
      try {
        const blob = await request(id, signal);
        if (signal.aborted) return;
        if (!blob.size) throw new PlaybackError("load");
        url = URL.createObjectURL(blob);
        setSource(url);
      } catch {
        if (!signal.aborted) setSource(new PlaybackError("load"));
      }
    }
    void load();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);

  useLayoutEffect(() => {
    const video = media.current;
    if (!video || typeof source !== "string") return;
    const pause = () => video.pause();
    const hide = () => {
      if (document.hidden) pause();
    };
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver((entries) => {
            if (entries.at(-1)?.isIntersecting === false) pause();
          });
    observer?.observe(video);
    document.addEventListener("visibilitychange", hide);
    if (!document.hidden)
      void video.play().catch(() => {
        // Native controls stay available when autoplay is blocked.
      });
    return () => {
      pause();
      observer?.disconnect();
      document.removeEventListener("visibilitychange", hide);
    };
  }, [source]);

  if (source instanceof PlaybackError)
    return (
      <div className="hr-placeholder">
        <Failure
          error={source}
          retry={source.code === "load" ? retry : undefined}
        />
      </div>
    );
  if (!source)
    return (
      <div className="hr-placeholder">
        <InFlight>Loading clip</InFlight>
      </div>
    );
  return (
    <div className="hr-movie">
      <video
        ref={media}
        aria-label={label}
        muted
        playsInline
        controls
        preload="metadata"
        src={source}
        onPlay={() => {
          paused(undefined);
          stopPlayback();
        }}
        onSeeked={(event) => {
          const video = event.currentTarget;
          paused(
            video.paused && sourceStart !== undefined
              ? sourceStart + video.currentTime
              : undefined,
          );
        }}
        onError={() => setSource(new PlaybackError("format"))}
        onLoadedMetadata={(event) => loaded(event.currentTarget.duration)}
        onRateChange={(event) =>
          speed(event.currentTarget.playbackRate === 0.5)
        }
      />
      {jersey && sourceStart !== undefined && (
        <JerseyFrames
          frames={jersey}
          current={pausedAt}
          freeze={(time) => {
            const video = media.current;
            if (!video) return;
            video.pause();
            video.currentTime = decoderOffset(
              time - sourceStart,
              video.duration,
            );
          }}
        />
      )}
      <div className="hr-playback">
        <Button
          variant="quiet"
          disabled={!ready}
          onClick={() => {
            const video = media.current;
            if (!video) return;
            video.currentTime = 0;
            void video.play().catch(() => {
              /* Native controls remain available. */
            });
          }}
        >
          <RotateCcw size={16} aria-hidden />
          Replay
        </Button>
        <p role="status" className="hr-meta hr-end">
          {last ? "No more clips" : ""}
        </p>
        <SpeedButton
          label="Half speed for clip"
          slow={slow}
          disabled={!ready}
          speed={(half) => {
            if (media.current) media.current.playbackRate = half ? 0.5 : 1;
          }}
        />
      </div>
    </div>
  );
}

const markerLabel = (item: ClipMarker) =>
  `${item.angle === "goalie" ? "Goalie view" : "Rink view"}, ${observationTime(item.at)}`;

function Player({
  game,
  initial,
  finding,
  clip,
}: {
  game: EvidenceGame;
  initial?: string;
  finding: Finding;
  clip: FetchClip;
}) {
  const angles = useContext(AngleContext);
  const [chosen, select] = useState(initial ?? game.clips[0]?.id);
  const [attempt, retry] = useState(0);
  const list = game.clips;
  const current = list.findIndex((c) => c.id === chosen);
  const item = list[current];
  if (!item)
    return (
      <div className="hr-tight">
        <p role="status" className="hr-meta">
          {list.length
            ? "Clip unavailable"
            : game.seen
              ? "No clips left"
              : "No clips yet"}
        </p>
        {list.length > 0 && (
          <Button onClick={() => select(list[0]?.id)}>
            View remaining clips
          </Button>
        )}
      </div>
    );
  const rink =
    item.angle === "goalie" &&
    item.net &&
    rinkFor(angles?.replays, game.id, game.at);
  const paired =
    rink && angles?.tracks.get(rink.id)?.some((c) => c.id === item.id)
      ? rink
      : undefined;
  const window = paired ? item.net : item.replay;
  const title = teaching(finding.key, item.matched);
  const label = `${topics[finding.key].name}, ${title}, ${clubDay(game.at)}, ${game.title}, ${markerLabel(item).toLowerCase()}`;
  const pick = (at: number) => select(list[at]?.id);
  const last = current === list.length - 1;
  const original = (
    <Movie
      key={`${item.id}-${attempt}`}
      item={item}
      label={label}
      last={last}
      clip={clip}
      retry={() => retry((n) => n + 1)}
    />
  );

  return (
    <div className="hr-stack hr-clips hone-clips__player" data-paint="plus">
      <FilmStyles href={style} />
      {list.length === 1 ? (
        <div className="hr-spread">
          <strong>{title}</strong>
          <span className="hr-meta">{markerLabel(item)}</span>
        </div>
      ) : (
        <div className="hr-step">
          <IconButton
            label="Previous clip"
            disabled={!current}
            onClick={() => pick(current - 1)}
          >
            <ChevronLeft size={18} aria-hidden />
          </IconButton>
          <div aria-live="polite" aria-atomic="true">
            <span className="hr-meta">
              Clip {current + 1} of {list.length}
            </span>
            <strong>{title}</strong>
          </div>
          <IconButton
            label="Next clip"
            disabled={last}
            onClick={() => pick(current + 1)}
          >
            <ChevronRight size={18} aria-hidden />
          </IconButton>
        </div>
      )}
      {window ? (
        <OneClip id={item.id}>
          <Replay
            key={item.id}
            id={paired?.id ?? item.id}
            netId={paired && item.id}
            at={window.start}
            clip={window}
            review={{
              key: finding.key,
              decision: item.at,
              sequence: item.sequence,
              print: item.print,
            }}
            fallback={original}
          />
        </OneClip>
      ) : (
        original
      )}
      {list.length > 1 && (
        <Field label="Jump to clip">
          <Options
            value={item.id}
            onChange={(event) => select(event.currentTarget.value)}
            options={list.map((c, i) => ({
              id: c.id,
              name: `${i + 1}, ${markerLabel(c).toLowerCase()}, ${teaching(finding.key, c.matched)}`,
            }))}
          />
        </Field>
      )}
    </div>
  );
}

type HistoryProps = {
  finding: Finding;
  clip: FetchClip;
  report?: Surface["report"];
  jump?: { game: string; clip: string };
};
export function History({ finding, clip, report, jump }: HistoryProps) {
  const [active, expand] = useState<string | undefined>(jump?.game);
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const prefix = useId();
  const { games } = finding;
  const section = useRef<HTMLElement>(null);
  const [opened] = useState(jump?.game);
  // After the page itself went to its top, as it does when a link opens it.
  useEffect(() => {
    const all = section.current;
    if (!active || !all) return;
    let left = { top: 0, height: 0 };
    const show = () => {
      const button = refs.current.get(active);
      const pane = scrollerOf(button);
      if (!button || !pane) return;
      const bounds = viewOf(pane);
      const top = button.getBoundingClientRect().top;
      if (
        top < bounds.top ||
        bounds.bottom - top < Math.min(490, bounds.height)
      )
        pane.scrollTop += top - bounds.top - 8;
      left = { top: pane.scrollTop, height: pane.scrollHeight };
    };
    show();
    // The page still grows and shrinks while the film comes: the clip a link
    // opened stays in view until the reader moves.
    if (opened !== active) return;
    const rest = new AbortController();
    const grown = new ResizeObserver(show);
    grown.observe(all.closest(".hone-frame") ?? all);
    const stop = () => rest.abort();
    rest.signal.addEventListener("abort", () => grown.disconnect());
    for (const moved of ["wheel", "touchstart", "pointerdown", "keydown"])
      addEventListener(moved, stop, { capture: true, signal: rest.signal });
    // A screen reader scrolls with none of these. A page of another height moved
    // by itself.
    const scrolled = ({ target }: Event) => {
      const pane = scrollerOf(all);
      if (!pane || (target !== pane && target !== document)) return;
      const { scrollTop: top, scrollHeight: height } = pane;
      if (height === left.height && Math.abs(top - left.top) > 1) stop();
      left.height = height;
    };
    addEventListener("scroll", scrolled, {
      capture: true,
      signal: rest.signal,
    });
    return stop;
  }, [active, opened]);

  function move(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    const size = games.length;
    const keys: Record<string, number> = {
      Home: 0,
      End: size - 1,
      ArrowUp: (index + size - 1) % size,
      ArrowDown: (index + 1) % size,
    };
    const next = keys[e.key];
    if (next === undefined || e.altKey || e.metaKey || e.ctrlKey) return;
    const row = games[next];
    if (row) {
      e.preventDefault();
      refs.current.get(row.id)?.focus();
    }
  }
  return (
    <section className="hr-tight hr-games" ref={section}>
      <h2>Recent games</h2>
      <div className="hr-dates">
        {games.map((row, i) => {
          const uid = `${prefix}-${i}`;
          const open = active === row.id;
          const onReport = open && row.seen > 0 && report?.(row.id);
          return (
            <div key={row.id}>
              <h3>
                <button
                  type="button"
                  id={`${uid}-button`}
                  aria-controls={uid}
                  aria-expanded={open}
                  ref={(element) => {
                    if (element) refs.current.set(row.id, element);
                    else refs.current.delete(row.id);
                  }}
                  onKeyDown={(event) => move(event, i)}
                  onClick={() => {
                    stopPlayback();
                    expand(open ? undefined : row.id);
                  }}
                >
                  <span className="hr-game__date">{clubDay(row.at)}</span>
                  <Crest team={{ name: row.title }} size={28} decorative />
                  <strong>{row.title}</strong>
                  <span className="hr-game__count">
                    {row.seen ? count(row) : "No clips yet"}
                  </span>
                  <ChevronDown size={18} aria-hidden />
                </button>
              </h3>
              <section
                hidden={!open}
                id={uid}
                aria-labelledby={`${uid}-button`}
              >
                {open && (
                  <>
                    <p className="hr-meta">
                      {row.seen > 0 &&
                        `${count(row)} ${unitOf(finding.key, row.seen)}`}
                    </p>
                    <Player
                      game={row}
                      finding={finding}
                      clip={clip}
                      initial={jump?.game === row.id ? jump.clip : undefined}
                    />
                    {onReport && (
                      <Button variant="quiet" onClick={onReport}>
                        Report a wrong jersey
                      </Button>
                    )}
                  </>
                )}
              </section>
            </div>
          );
        })}
      </div>
    </section>
  );
}
