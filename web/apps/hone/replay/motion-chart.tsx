import { type MouseEvent, memo, useMemo, useState } from "react";
import { Button } from "../../../../packages/ui/src";
import {
  located,
  type MotionPoint,
} from "../../../../src/team/coaching/replay-motion";
import { printLabel } from "../../../../src/team/coaching/replay-print";
import type { ReplayPuckPath } from "../../../../src/team/coaching/replay-puck";
import { replayClock, stamp } from "./clock";
import {
  activeControl,
  atEvent,
  jumpId,
  type Log,
  shiftWindow,
  within,
} from "./game-log";
import styles from "./motion-chart.css?url";
import { beforeAt, type Route, zoneLabels } from "./route-data";
import type { Jump, Window } from "./timeline";

type Target = MotionPoint | Jump;
type Lane = { name: string; label: string; items: Target[] };
type Selection = {
  window: Window;
  row: number;
  index: number;
  keyboard: boolean;
};
type Props = {
  route: Route;
  log: Log;
  scope?: Window;
  paths?: ReplayPuckPath[];
  findPuck?: (t: number) => void;
  now: number;
  seconds: number;
  seek: (seconds: number) => void;
  pick: (jump: Jump) => void;
};
const time = (t: Target) => (Array.isArray(t) ? t[0] / 1e6 : atEvent(t));
const left = (t: number, w: Window) =>
  `${(100 * (t - w.start)) / (w.end - w.start)}%`;

// Retain fractional bounds, even when both fall in the same tenth.
function clock(t: number) {
  const us = Math.round(t * 1e6);
  const part = us % 1e6;
  const digits = String(part).padStart(6, "0").replace(/0+$/, "");
  return replayClock(us / 1e6) + (digits ? `.${digits}` : "");
}

const keys = {
  player: "You",
  ours: "Ours",
  theirs: "Theirs",
  loose: "Loose",
  contested: "Battle",
  goal: "Goal",
  videoGoal: "Goal on video",
  personal: "Your cue",
};

function symbol(j: Jump, personal: Set<Jump>) {
  if ("puck" in j) return "puck";
  if (j.control) return j.control;
  if (j.goal) return "goal";
  if (j.highlight)
    return j.highlight.kind === "goal" ? "videoGoal" : "highlight";
  return personal.has(j) ? "personal" : "cue";
}

function series(
  route: Route,
  log: Log,
  start: number,
  end: number,
  paths?: ReplayPuckPath[],
) {
  const lo = beforeAt(route.rows, Math.round(start * 1e6) - 1) + 1;
  const hi = beforeAt(route.rows, Math.round(end * 1e6) - 1) + 1;
  const rows =
    lo || hi < route.rows.length ? route.rows.slice(lo, hi) : route.rows;
  const events = within(log, { start, end });
  const controls = events.filter((j) => j.control);
  const game = events.filter((j) => j.goal || j.highlight);
  const coaching = events.filter((j) => j.play || j.moment);
  const puck = paths?.flatMap((path) => {
    const first = path[0]?.[0],
      last = path.at(-1)?.[0];
    if (
      first === undefined ||
      last === undefined ||
      first < Math.round(start * 1e6) ||
      last >= Math.round(end * 1e6)
    )
      return [];
    return [
      {
        at: first / 1e6,
        end: last / 1e6,
        name: "Puck path",
        puck: true,
        eventId: `puck-${first}`,
      },
    ];
  });
  const lanes: Lane[] = [
    { name: "Jersey", label: "Jersey sightings", items: rows },
    { name: "Puck path", label: "Puck paths", items: puck ?? [] },
    { name: "Control", label: "Puck control", items: controls },
    { name: "Game", label: "Game moments", items: game },
    { name: "Coaching", label: "Coaching moments", items: coaching },
  ];
  const personal = new Set(route.decisions.map(({ j }) => j));
  const symbols = new Set<string>(events.map((j) => symbol(j, personal)));
  const legend = Object.entries(keys).filter(([key]) => symbols.has(key));

  // Keep the absolute game clock. Fit includes every measured point and
  // event, even when a recording only has a few seconds of reviewed play.
  const active = lanes.filter((lane) => lane.items.length);
  let first = end,
    last = start;
  for (const { items } of active) {
    const a = items[0],
      b = items.at(-1);
    if (a && b) {
      first = Math.min(first, time(a));
      last = Math.max(
        last,
        (!Array.isArray(b) && (b.control || "puck" in b) && b.end) || time(b),
      );
    }
  }
  const pad = Math.max(1, (last - first) / 20);
  const fit = {
    start: Math.max(start, Math.floor(first - pad)),
    end: Math.min(end, Math.ceil(last + pad)),
  };
  return { lanes: active, personal, legend, fit, count: rows.length };
}

// Find actual observations, never a synthetic point at the pointer time.
// Intervals own their start and exclude their end. Exact ties use the first
// event at the clock. Arrow keys visit simultaneous events independently.
function closest(items: Target[], t: number) {
  let a = 0,
    b = items.length;
  while (a < b) {
    const mid = (a + b) >>> 1;
    const m = items[mid];
    if (m && time(m) < t) a = mid + 1;
    else b = mid;
  }
  const prev = items[a - 1],
    next = items[a];
  if (!prev) return a;
  if (
    !next ||
    (!Array.isArray(prev) &&
      (prev.control || "puck" in prev) &&
      prev.end !== undefined &&
      t < prev.end)
  )
    return a - 1;
  return t - time(prev) <= time(next) - t ? a - 1 : a;
}

function description(route: Route, item: Target) {
  if (Array.isArray(item)) {
    if (!located(item)) return "Jersey sighting";
    const zone = route.zones.findIndex((z) => z[beforeAt(z, item[0])] === item);
    return zoneLabels[zone] ?? "Rink position";
  }
  if (item.moment) return `${item.moment.scope} · ${item.name}`;
  if (item.control === "player" && item.shirt !== undefined)
    return `${item.name} · ${printLabel(item.shirt)}`;
  return item.name;
}

function Positions({ route, window: w }: { route: Route; window: Window }) {
  // Clip on the microsecond clock. Only convert the relative offsets to
  // seconds for SVG, where very large view boxes can lose strokes in WebKit.
  // The baseline stops at a run's last sighting. Height above it shows
  // position along the ice, only on frames with a measured skate location.
  const zero = Math.round(w.start * 1e6);
  const span = Math.round(w.end * 1e6) - zero;
  const lo = route.rows[beforeAt(route.rows, zero - 1) + 1]?.[0] ?? Infinity;
  const hi =
    route.rows[beforeAt(route.rows, zero + span - 1)]?.[0] ?? -Infinity;
  const runs = route.runs.map((r) => {
    const a = (Math.max(lo, Math.round(r.start * 1e6)) - zero) / 1e6;
    const b = (Math.min(hi, Math.round(r.end * 1e6)) - zero) / 1e6;
    if (b < a) return "";
    return `M${a} 26v4${a === b ? "" : `M${a} 28H${b}`}`;
  });
  const samples = route.dots.map((p) =>
    p[0] < lo || p[0] > hi
      ? ""
      : `M${(p[0] - zero) / 1e6} ${12 - Math.round(p[2] / 100)}v4`,
  );
  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${span / 1e6} 32`}
      preserveAspectRatio="none"
    >
      <path
        d={runs.join("")}
        stroke="var(--muted)"
        strokeWidth="3"
        vectorEffect="non-scaling-stroke"
      />
      <path
        d={samples.join("")}
        stroke="currentColor"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

const Marks = memo(function Marks({
  lane,
  route,
  window: w,
  personal,
}: {
  lane: Lane;
  route: Route;
  window: Window;
  personal: Set<Jump>;
}) {
  if (Array.isArray(lane.items[0]))
    return <Positions route={route} window={w} />;
  return lane.items.map((j, index) => {
    if (Array.isArray(j)) return null;
    return (
      <span
        key={jumpId(j)}
        data-jump={index}
        data-mark={symbol(j, personal)}
        style={{
          left: left(atEvent(j), w),
          width:
            (j.control || "puck" in j) && j.end !== undefined
              ? `${(100 * (j.end - j.at)) / (w.end - w.start)}%`
              : undefined,
        }}
      >
        <i />
      </span>
    );
  });
});

export function MotionChart({
  route,
  log,
  scope,
  paths,
  findPuck,
  now,
  seconds,
  seek,
  pick,
}: Props) {
  const start = Math.max(0, scope?.start ?? 0);
  const end = Math.min(seconds, scope?.end ?? seconds);
  const [full, showFull] = useState<Window>();
  const [preview, setPreview] = useState<Selection>();
  const available = findPuck ? paths : undefined;
  const model = useMemo(
    () => series(route, log, start, end, available),
    [route, log, start, end, available],
  );
  const { lanes, legend, fit } = model;
  const canFit = !scope && fit.end - fit.start < (end - start) / 2;
  const zoom = canFit && full !== fit;
  const window = useMemo(
    () => (zoom ? fit : { start, end }),
    [zoom, fit, start, end],
  );
  if (
    !model.count ||
    Math.round(end * 1e6) <= Math.round(start * 1e6) ||
    !Number.isFinite(start) ||
    !Number.isFinite(end)
  )
    return null;
  const shift =
    scope &&
    log.shifts.find(
      (j) => j.at === start && shiftWindow(j, seconds)?.end === end,
    )?.shift;
  // Retain no jersey rows or private coaching data in an old selection.
  const focus = preview?.window === window ? preview : undefined;
  const active = focus && lanes[focus.row];
  const item = focus && active?.items[focus.index];
  const at = item && time(item);
  const value =
    item &&
    !Array.isArray(item) &&
    (item.control || "puck" in item) &&
    item.end !== undefined &&
    item.end > item.at
      ? `${clock(item.at)}–${clock(item.end)}`
      : at !== undefined
        ? clock(at)
        : "";
  const title = item && description(route, item);
  const previewLabel =
    item &&
    !Array.isArray(item) &&
    item.control === "player" &&
    item.shirt !== undefined
      ? `You · ${printLabel(item.shirt)}`
      : title;
  const context = scope
    ? shift === undefined
      ? "Selection"
      : `Shift ${shift + 1}`
    : zoom
      ? "Zoomed"
      : "Full game";
  const ticks = [window.start, (window.start + window.end) / 2, window.end].map(
    clock,
  );
  const midpoint =
    window.end - window.start >= 2 && ticks.every((t) => t.length <= 8);
  const inView = now >= window.start && now < window.end;
  const control = inView && activeControl(log.controls, now)?.control;

  function point(lane: Lane, event: MouseEvent<HTMLButtonElement>) {
    // A symbol can be wider than the interval it marks. Honor its exact
    // target even when two events occupy the same horizontal pixel.
    const hit = (event.target as Element)?.closest<HTMLElement>("[data-jump]");
    if (hit) return Number(hit.dataset.jump);
    const rect = event.currentTarget
      .querySelector(".rm-track")
      ?.getBoundingClientRect();
    if (!rect?.width || event.clientX < rect.left - 1)
      return closest(lane.items, now);
    const x = Math.min(
      1,
      Math.max(0, (event.clientX - rect.left) / rect.width),
    );
    return closest(lane.items, window.start + x * (window.end - window.start));
  }
  return (
    <>
      {styles && <link rel="stylesheet" href={styles} />}
      <section className="hone-motion" aria-label="Jersey timeline">
        <div className="rm-readout">
          <div>
            <strong>{at === undefined ? stamp(now, 1) : clock(at)}</strong>
            <span>{previewLabel ?? context}</span>
          </div>
          {canFit && (
            <Button
              variant={zoom ? "primary" : "secondary"}
              aria-pressed={zoom}
              onClick={() => showFull(zoom ? fit : undefined)}
            >
              Fit marks
            </Button>
          )}
        </div>
        <span className="sr-only" role="status" aria-atomic="true">
          {item &&
            focus?.keyboard &&
            `${title}, ${value}, ${focus.index + 1} of ${active?.items.length}`}
        </span>
        <div className="rm-body" dir="ltr">
          {lanes.map((lane, row) => (
            <Button
              key={lane.label}
              variant="quiet"
              className="rm-lane"
              aria-label={lane.label}
              aria-keyshortcuts="ArrowLeft ArrowRight Home End"
              onPointerMove={(e) => {
                if (e.pointerType === "touch") return;
                const index = point(lane, e);
                if (
                  !focus ||
                  active !== lane ||
                  focus.index !== index ||
                  focus.keyboard
                )
                  setPreview({ window, row, index, keyboard: false });
              }}
              onPointerLeave={() => {
                if (!focus?.keyboard) setPreview(undefined);
              }}
              onFocus={(e) => {
                if (e.currentTarget.matches(":focus-visible"))
                  setPreview({
                    window,
                    row,
                    index: closest(lane.items, now),
                    keyboard: true,
                  });
              }}
              onBlur={() => setPreview(undefined)}
              onKeyDown={(e) => {
                if (e.key === "Escape") return setPreview(undefined);
                const index =
                  focus && active === lane
                    ? focus.index
                    : closest(lane.items, now);
                const last = lane.items.length - 1;
                let next: number;
                if (e.key === "Home") next = 0;
                else if (e.key === "End") next = last;
                else if (e.key === "ArrowRight")
                  next = Math.min(last, index + 1);
                else if (e.key === "ArrowLeft") next = Math.max(0, index - 1);
                else return;
                e.preventDefault();
                setPreview({ window, row, index: next, keyboard: true });
              }}
              onClick={(e) => {
                const index = e.detail
                  ? point(lane, e)
                  : focus && active === lane
                    ? focus.index
                    : closest(lane.items, now);
                const target = lane.items[index];
                if (Array.isArray(target)) seek(time(target));
                else if (target && "puck" in target) findPuck?.(target.at);
                else if (target) pick(target);
              }}
            >
              <span>{lane.name}</span>
              <span className="rm-track" aria-hidden="true">
                <Marks
                  lane={lane}
                  route={route}
                  window={window}
                  personal={model.personal}
                />
                {active === lane && at !== undefined && (
                  <b style={{ left: left(at, window) }} />
                )}
              </span>
            </Button>
          ))}
          <div className="rm-grid" aria-hidden="true">
            <i />
            <i />
            <i />
            {inView && <b style={{ left: left(now, window) }} />}
          </div>
        </div>
        <div className="rm-axis" dir="ltr">
          <span>{ticks[0]}</span>
          {midpoint && <span className="rm-mid">{ticks[1]}</span>}
          <span>{ticks[2]}</span>
        </div>
        {legend.length > 0 && (
          <div className="rm-key">
            {legend.map(([kind, text]) => (
              <span
                key={kind}
                data-mark={kind}
                aria-current={kind === control ? "time" : undefined}
              >
                <i aria-hidden />
                {text}
              </span>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
