import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Route as Coaching,
  List,
  Play,
} from "lucide-react";
import {
  type MouseEvent,
  memo,
  type ReactNode,
  useId,
  useMemo,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Button, IconButton, InFlight } from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import type {
  LocatedPoint,
  MotionPoint,
} from "../../../../src/team/coaching/replay-motion";
import {
  printColor,
  printLabel,
  printNumber,
  shirtColors,
  type ViewerPrint,
  validColor,
  viewerPrint,
} from "../../../../src/team/coaching/replay-print";
import {
  puckTrailAt,
  type ReplayPuckPath,
} from "../../../../src/team/coaching/replay-puck";
import { Task } from "../../../shell/side";
import { replayClock, stamp } from "./clock";
import type { Log } from "./game-log";
import { MotionChart } from "./motion-chart";
import {
  density,
  nearest,
  positionAt,
  type Route,
  rinkPosition,
  routeData,
  skatePath,
  stays,
  zoneOf,
} from "./route-data";
import { endNames, type FilmSide } from "./sides";
import type { Jump, Window } from "./timeline";

type Seek = (t: number) => void;
const heatBands = [0.28, 0.4, 0.52, 0.64, 0.76, 0.88, 1];
const location = (p: LocatedPoint) => {
  const { x, y } = rinkPosition(p);
  return `${x},${y}`;
};

const Bands = memo(function Bands({ dots }: { dots: LocatedPoint[] }) {
  const heat = useMemo(() => density(dots), [dots]);
  return heat.bands.map(
    (d, i) =>
      d && (
        <path key={d} d={d} fill="currentColor" fillOpacity={heatBands[i]} />
      ),
  );
});
const Trace = memo(function Trace({ dots }: { dots: LocatedPoint[] }) {
  // An isolated measurement is always a point, never a stroke.
  const d = useMemo(
    () => dots.map((p) => `M${location(p)}h0.01`).join(""),
    [dots],
  );
  return (
    <path
      d={d}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeWidth={1.8}
      opacity={0.44}
    />
  );
});

type PuckLayer = {
  paths?: ReplayPuckPath[];
  showPuck?: boolean;
  findPuck?: (t: number) => void;
};
export function PuckDots({
  paths,
  now,
}: {
  paths: ReplayPuckPath[];
  now: number;
}) {
  const dots = puckTrailAt(paths, now);
  if (!dots.length) return null;
  return (
    <g className="hone-rink__puck">
      {dots.map(([t, , , x, y], i) => (
        <circle
          key={t}
          cx={(1000 + x) / 10}
          cy={(425 - y) / 10}
          r={i === dots.length - 1 ? 2.1 : 1.1}
          opacity={i === dots.length - 1 ? 1 : 0.25 + (0.65 * i) / dots.length}
          fill="#101214"
          stroke="white"
          strokeWidth={0.65}
        />
      ))}
    </g>
  );
}
/** The rink at night: dark ice, and its lines lit. */
const Ice = memo(function Ice() {
  return (
    <g className="hone-rink__lines">
      <rect
        className="hone-rink__boards"
        x={0.6}
        y={0.6}
        width={198.8}
        height={83.8}
        rx={27.4}
      />
      <path data-wide="" d="M100 1.2V83.8" />
      <circle data-blue="" cx={100} cy={42.5} r={15} />
      {["", "translate(200 0) scale(-1 1)"].map((transform) => (
        <g key={transform} transform={transform || undefined}>
          <path data-blue="" data-wide="" d="M74.5 1.2V83.8" />
          <path d="M11 6.5V78.5" />
          <path data-net="" d="M11 39.5H7.4V45.5H11" />
          <path
            data-crease=""
            d="M11 38.5H15.5Q17.2 39.8 17.2 42.5T15.5 46.5H11Z"
          />
          {[20.5, 64.5].map((y) => (
            <g key={y} transform={`translate(31 ${y})`}>
              <circle r={15} />
              <circle data-dot="" r={1} />
              <circle data-dot="" cx={49} r={1} />
              <path d="M-2-14.87v-2M2-14.87v-2M-2 14.87v2M2 14.87v2M-6-1.5h4v-3M6-1.5h-4v-3M-6 1.5h4v3M6 1.5h-4v3" />
            </g>
          ))}
        </g>
      ))}
    </g>
  );
});
/** The rink stands upright beside words and lies down where it has the width. */
const upright = "translate(85 0) rotate(90)";

/** Where the drawn line starts, and which way it was going where it stops. */
function Heading({ path }: { path: { x: number; y: number }[] }) {
  const start = path[0];
  const tip = path.at(-1);
  if (!start || !tip) return null;
  const from = path.findLast((p) => Math.hypot(tip.x - p.x, tip.y - p.y) >= 4);
  const back = from ?? start;
  const turn = (Math.atan2(tip.y - back.y, tip.x - back.x) * 180) / Math.PI;
  return (
    <>
      <circle className="hone-rink__from" cx={start.x} cy={start.y} r={2.6} />
      <path
        className="hone-rink__arrow"
        d="M3 0 -4 -4 -2 0 -4 4Z"
        transform={`translate(${tip.x} ${tip.y}) rotate(${turn})`}
      />
    </>
  );
}

function Ground({
  route,
  paths,
  line,
  held,
  zone,
  tall,
  now,
  seek,
  pick,
  side,
}: {
  route: Route;
  side?: FilmSide;
  paths?: ReplayPuckPath[];
  line: boolean;
  /** Only where this skater had the puck. */
  held: boolean;
  zone?: number;
  tall: boolean;
  now: number;
  seek: Seek;
  pick: (j: Jump) => void;
}) {
  const mask = useId();
  const dots = held ? route.held : route.dots;
  const tip = positionAt(route.rows, now);
  const path = skatePath(route.rows, now);
  const pos = tip && rinkPosition(tip);
  const current = dots.find((p) => p[0] >= Math.round(now * 1e6)) ?? dots[0];
  function choose(e: MouseEvent<HTMLButtonElement>) {
    const ice = e.currentTarget.querySelector<SVGGElement>("[data-ice]");
    const matrix = ice?.getScreenCTM();
    if (!matrix || !current) return;
    if (e.detail === 0) return seek(current[0] / 1e6);
    const { x, y } = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      matrix.inverse(),
    );
    for (const { dot, j } of route.decisions) {
      const p = rinkPosition(dot);
      if (Math.hypot(p.x - x, p.y - y) < 5) return pick(j);
    }
    const p = nearest(dots, x, y, now);
    if (p) seek(p[0] / 1e6);
  }
  const count = `${dots.length.toLocaleString("en-US")} ${dots.length === 1 ? "position" : "positions"}`;
  return (
    <button
      className="hone-rink__ice"
      type="button"
      data-tall={tall || undefined}
      aria-label={`Jump to a position on the ${line ? "skate line" : "heat map"}, ${count}`}
      onClick={choose}
    >
      <svg viewBox={tall ? "0 0 85 200" : "0 0 200 85"} aria-hidden="true">
        <defs>
          <clipPath id={mask}>
            <rect x={0.5} y={0.5} width={199} height={84} rx={27.5} />
          </clipPath>
        </defs>
        <g data-ice="" transform={tall ? upright : undefined}>
          <Ice />
          <g clipPath={`url(#${mask})`}>
            <g className="hone-rink__heat" opacity={line ? 0.42 : 1}>
              <Bands dots={dots} />
            </g>
            {line && <Trace dots={dots} />}
            {path.length > 1 && (
              <polyline
                className="hone-rink__path"
                points={path.map(location).join(" ")}
                strokeWidth={line ? 1.9 : 1.15}
              />
            )}
            {!held &&
              route.held.map((p) => (
                <circle
                  key={p[0]}
                  className="hone-rink__held"
                  cx={rinkPosition(p).x}
                  cy={rinkPosition(p).y}
                  r={1.5}
                />
              ))}
            {zone !== undefined &&
              [0, 1, 2].map(
                (i) =>
                  i !== zone && (
                    <rect
                      key={i}
                      className="hone-rink__dim"
                      x={[0, 74.5, 125.5][i]}
                      width={[74.5, 51, 74.5][i]}
                      height={85}
                    />
                  ),
              )}
            {route.decisions.map(({ dot, j }) => (
              <path
                key={j.moment?.id}
                className="hone-rink__read"
                d="M0 -3.6 3.6 0 0 3.6 -3.6 0Z"
                transform={`translate(${location(dot)})`}
              />
            ))}
          </g>
          {line && path.length > 1 && <Heading path={path.map(rinkPosition)} />}
          {pos && !(line && path.length > 1) && (
            <circle className="hone-rink__now" cx={pos.x} cy={pos.y} r={4.2} />
          )}
          {paths && <PuckDots paths={paths} now={now} />}
        </g>
        {line &&
          side &&
          [0, 2].map((end) => (
            <text
              key={end}
              className="hone-rink__end"
              textAnchor="middle"
              x={tall ? 42.5 : end ? 178 : 22}
              y={tall ? (end ? 193 : 11) : 10}
            >
              {endNames(side)[end]}
            </text>
          ))}
      </svg>
    </button>
  );
}

function duration(micros: number) {
  const tenths = Math.round(micros / 100_000);
  return tenths < 600
    ? `0:${String(Math.floor(tenths / 10)).padStart(2, "0")}`
    : replayClock(tenths / 10);
}

/** Rows of a time, how long it was as a bar, and its length. */
export function Spans({
  label,
  rows,
}: {
  label: string;
  rows: {
    key: string | number;
    start: number;
    /** Not known for a stretch that was not timed. */
    end?: number;
    detail?: string;
    current?: boolean;
    press(): void;
  }[];
}) {
  const lasts = (row: { start: number; end?: number }) =>
    row.end === undefined ? undefined : row.end - row.start;
  const longest = Math.max(1, ...rows.map((row) => lasts(row) ?? 0));
  return (
    <ul className="hone-rink__spans" aria-label={label}>
      {rows.map(({ key, start, end, ...row }) => {
        const length = lasts({ start, end });
        return (
          <li key={key}>
            <Span
              start={start}
              share={length === undefined ? undefined : length / longest}
              {...row}
            >
              {length === undefined ? "No time" : replayClock(length)}
            </Span>
          </li>
        );
      })}
    </ul>
  );
}

/** A stretch of the film: when, its length beside the longest, and how long. */
export function Span({
  start,
  share,
  detail,
  current,
  press,
  children,
}: {
  start: number;
  share?: number;
  detail?: string;
  current?: boolean;
  press(): void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className="hone-rink__span"
      aria-current={current || undefined}
      onClick={press}
    >
      <time>{replayClock(start)}</time>
      <span>
        {share !== undefined && (
          <i
            aria-hidden
            style={{ "--w": Math.max(0.04, share) } as React.CSSProperties}
          />
        )}
        {detail && <small>{detail}</small>}
      </span>
      <b>{children}</b>
    </button>
  );
}

/** Where a part of the panel stands when it is not under the rink. */
export type RinkSlots = {
  /** On a wide page the rink takes the film's place. */
  stage?: HTMLElement | null;
  /** What follows the ways to watch on a phone. */
  rest?: HTMLElement | null;
  /** The big line under the film. */
  word?: HTMLElement | null;
};
const into = (node: ReactNode, place?: HTMLElement | null) =>
  place ? createPortal(node, place) : node;

function RoutePanel({
  paths,
  findPuck,
  showPuck,
  mode,
  log,
  shirt,
  scope,
  points,
  now,
  seconds,
  seek,
  pick,
  who,
  shifts,
  sightings,
  watch = seek,
  children,
  slots = {},
  settings,
  side,
  ask,
}: PuckLayer & {
  side?: FilmSide;
  /** Asks which end is the viewer's, when the film has no answer yet. */
  ask?: (side: FilmSide) => void;
  mode: string;
  log: Log;
  seconds: number;
  shirt: number;
  scope?: Window;
  points: MotionPoint[];
  now: number;
  seek: Seek;
  pick: (j: Jump) => void;
  who?: (mapped?: string) => ReactNode;
  shifts?: ReactNode;
  sightings?: ReactNode;
  /** Opens the film there, as the map has its place. */
  watch?: Seek;
  children?: ReactNode;
  slots?: RinkSlots;
  settings?: boolean;
}) {
  const [only, setOnly] = useState(false);
  const [zone, setZone] = useState<number>();
  const [by, setBy] = useState("seen");
  const [listing, setListing] = useState(false);
  // Settings open where the list stands over the side pane: the list leaves.
  if (listing && settings) setListing(false);
  const route = useMemo(
    () => ({
      ...routeData(points, scope, log, shirt),
      names: endNames(side),
    }),
    [points, scope, log, shirt, side],
  );
  const { dots, rows, held, touches, mappedUs, heldUs, decisions } = route;
  const line = mode === "line";
  const zoneLabels = endNames(side);
  const micros = Math.round(now * 1e6);
  const current = positionAt(rows, now);
  const puck = !line && only && held.length > 0;
  const counted = puck ? held : dots;
  const zones = useMemo(
    () => [0, 1, 2].map((i) => counted.filter((p) => zoneOf(p) === i)),
    [counted],
  );
  const times = puck ? route.heldZoneUs : route.zoneUs;
  const whole = puck ? heldUs : mappedUs;
  const total = puck ? held.length : dots.length;
  const kinds = [
    { value: "seen", label: "Seen", count: dots.length },
    { value: "puck", label: "On puck", count: touches.length },
    { value: "coach", label: "Coaching", count: decisions.length },
  ].filter((kind) => kind.count > 0);
  const kind = kinds.some((k) => k.value === by) ? by : "seen";
  const steps =
    kind === "coach"
      ? decisions.map(({ dot, j }) => ({ us: dot[0], go: () => pick(j) }))
      : (kind === "puck" ? touches : dots).map(([us]) => ({
          us,
          go: () => seek(us / 1e6),
        }));
  const before = steps.findLast((s) => s.us < micros - 500);
  const next = steps.find((s) => s.us > micros + 500);
  const noun =
    kind === "coach" ? "coaching" : kind === "puck" ? "touch" : "position";
  const stepping = dots.length > 0 && (
    <>
      {line && kinds.length > 1 && (
        <Slab
          label="Step through"
          value={kind}
          onChange={setBy}
          options={kinds.map(({ value, label, count }) => ({
            value,
            label: (
              <>
                {label} <b>{count.toLocaleString("en-US")}</b>
              </>
            ),
          }))}
        />
      )}
      <div className="hone-rink__step">
        <IconButton
          variant="quiet"
          label={`Previous ${noun}`}
          disabled={!before}
          onClick={() => before?.go()}
        >
          <ChevronLeft size={20} aria-hidden />
        </IconButton>
        <span>{current ? stamp(current[0] / 1e6, 1) : "Out of view"}</span>
        <IconButton
          variant="quiet"
          label={`Next ${noun}`}
          disabled={!next}
          onClick={() => next?.go()}
        >
          <ChevronRight size={20} aria-hidden />
        </IconButton>
        <IconButton
          variant="quiet"
          label="On film"
          onClick={() => setListing(true)}
        >
          <List size={20} aria-hidden />
        </IconButton>
      </div>
    </>
  );
  const rest = (
    <>
      {line && stepping}
      {dots.length > 0 && !line && zone !== undefined && (
        <section aria-label={zoneLabels[zone]}>
          <h3 className="hone-room__panel-head">{zoneLabels[zone]}</h3>
          <Spans
            label={zoneLabels[zone] ?? ""}
            rows={stays(zones[zone] ?? [])
              .sort((a, b) => b.end - b.start - (a.end - a.start))
              .slice(0, 8)
              .sort((a, b) => a.start - b.start)
              .map((stay) => ({
                ...stay,
                key: stay.start,
                current: now >= stay.start && now <= stay.end,
                press: () => watch(stay.start),
              }))}
          />
        </section>
      )}
      {children}
      {!line && stepping}
      {listing && (
        <Task title="On film" paint="plus" onClose={() => setListing(false)}>
          <MotionChart
            paths={paths}
            findPuck={findPuck}
            route={route}
            log={log}
            scope={scope}
            now={now}
            seconds={seconds}
            seek={seek}
            pick={pick}
          />
          {sightings}
        </Task>
      )}
    </>
  );
  const name = who?.(mappedUs > 0 ? duration(mappedUs) : undefined);
  if (!dots.length)
    return (
      <>
        {name}
        <p className="hone-room__meta">
          {rows.length
            ? "No rink positions for this view."
            : "No sightings in this window."}
        </p>
        {shifts}
        {into(rest, slots.rest)}
      </>
    );
  const tall = line === !!slots.stage;
  const most = times.indexOf(Math.max(...times));
  const told = zone ?? most;
  const rink = (
    <div
      className={`hone-rink__map ${line ? "hone-rink__map--line" : "hone-rink__map--heat"}`}
    >
      <Ground
        paths={showPuck ? paths : undefined}
        route={route}
        line={line}
        held={puck}
        zone={line ? undefined : zone}
        tall={tall}
        seek={seek}
        pick={pick}
        now={now}
        side={side}
      />
      {ask && (
        <fieldset className="hone-rink__ask">
          <legend>Which end is ours?</legend>
          {(["left", "right"] as const).map((answer) => (
            <button
              key={answer}
              type="button"
              className="button"
              onClick={() => ask(answer)}
            >
              {answer === "left"
                ? tall
                  ? "Top"
                  : "Left"
                : tall
                  ? "Bottom"
                  : "Right"}
            </button>
          ))}
        </fieldset>
      )}
      {!line && (
        <div
          className="hone-rink__zones"
          data-one={zone !== undefined || undefined}
        >
          {zones.map((list, i) => {
            const label = zoneLabels[i] ?? "";
            const share = `${Math.round((list.length * 100) / total)}%`;
            return (
              <button
                key={label}
                type="button"
                aria-pressed={zone === i}
                aria-label={`${label}, ${whole > 0 ? `${duration(times[i] ?? 0)}, ` : ""}${share}`}
                disabled={!list.length}
                onClick={() => {
                  setZone(zone === i ? undefined : i);
                  const at = list.find((p) => p[0] > micros + 500) ?? list[0];
                  if (zone !== i && at) seek(at[0] / 1e6);
                }}
              >
                <b>{whole > 0 ? duration(times[i] ?? 0) : share}</b>
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
  return (
    <>
      {!line && name}
      {into(rink, slots.stage)}
      {line && name}
      {line && shifts}
      {!line && (
        <>
          {held.length > 0 && (
            <Slab
              label="Heat map of"
              value={puck ? "puck" : "ice"}
              onChange={(value) => setOnly(value === "puck")}
              options={[
                { value: "ice", label: "Ice time" },
                { value: "puck", label: "With the puck" },
              ]}
            />
          )}
          <p className="hone-rink__scale">
            <span>Less</span>
            {[0.12, 0.3, 0.5, 0.75, 1].map((opacity) => (
              <i key={opacity} aria-hidden style={{ opacity }} />
            ))}
            <span>More</span>
          </p>
        </>
      )}
      {!line && (!!held.length || !!decisions.length) && (
        <div className="hone-rink__skips">
          {!!held.length && (
            <Button
              variant="primary"
              onClick={() => {
                const t = touches.find((p) => p[0] > micros) ?? touches[0];
                if (t) watch(t[0] / 1e6);
              }}
            >
              <Play aria-hidden /> On the puck
              <span>{touches.length}</span>
            </Button>
          )}
          {!!decisions.length && (
            <Button
              variant="secondary"
              onClick={() => {
                const e =
                  decisions.find((d) => d.dot[0] > micros) ?? decisions[0];
                if (e) pick(e.j);
              }}
            >
              <Coaching aria-hidden /> Coaching
              <span>{decisions.length}</span>
            </Button>
          )}
        </div>
      )}
      {into(rest, slots.rest)}
      {!line &&
        slots.word &&
        createPortal(
          <>
            <p
              className="hone-room__word"
              style={
                {
                  "--n": zoneLabels[told]?.length ?? 3,
                } as React.CSSProperties
              }
            >
              {zoneLabels[told]}
            </p>
            {whole > 0 && (
              <p className="hone-room__live-who">
                {duration(times[told] ?? 0)} of {duration(whole)}
              </p>
            )}
          </>,
          slots.word,
        )}
    </>
  );
}

/** Every jersey on the film, as numbers to press. One that is not in the picture says when it is next. */
function Jerseys({
  options,
  catalog,
  shirt,
  viewer,
  now,
  choose,
}: {
  options: number[];
  catalog: Map<number, number[]>;
  shirt?: number;
  viewer?: ViewerPrint;
  now: number;
  choose(shirt: number): void;
}) {
  const colors = [...new Set(options.map(printColor))];
  const [color, setColor] = useState(printColor(shirt ?? options[0] ?? 0));
  const split = colors.length === 2 || colors.length === 3;
  return (
    <>
      {split && (
        <Slab
          label="Jersey color"
          value={String(color)}
          onChange={(value) => setColor(Number(value))}
          options={colors.map((value) => ({
            value: String(value),
            label: shirtColors[value],
          }))}
        />
      )}
      <fieldset className="hone-rink__board" aria-label="Jerseys">
        {options
          .filter((key) => !split || printColor(key) === color)
          .map((key) => {
            const times = catalog.get(key) ?? [];
            const seen = times.some((t) => Math.abs(t - now) <= 1);
            const next = times.find((t) => t > now) ?? times[0];
            const own = viewerPrint(key, viewer);
            return (
              <button
                key={key}
                type="button"
                aria-pressed={key === shirt}
                aria-label={`${printLabel(key)}${own ? ", you" : ""}`}
                onClick={() => choose(key)}
              >
                <i>{printNumber(key)}</i>
                {own ? "You" : split ? null : jerseyName(key)}
                {!seen && next !== undefined && (
                  <small>{replayClock(next)}</small>
                )}
              </button>
            );
          })}
      </fieldset>
    </>
  );
}

const jerseyName = (key: number) => printLabel(key).replace(/^#\d+ · /, "");

/** Something that stopped asking for itself, and the way to ask again. */
export function Missed({ what, retry }: { what: string; retry(): void }) {
  return (
    <div className="hone-room__missed" role="alert">
      <p>{what} unavailable</p>
      <button type="button" className="button" onClick={retry}>
        Try again
      </button>
    </div>
  );
}

export function IceMap({
  paths,
  findPuck,
  showPuck,
  log,
  shirt,
  scope,
  points,
  catalog,
  loading,
  missed,
  mode,
  now,
  seek,
  pick,
  choose,
  seconds,
  hint,
  viewer,
  iceTime,
  shifts,
  sightings,
  watch = seek,
  children,
  slots,
  settings,
  side,
  ask,
}: PuckLayer & {
  side?: FilmSide;
  ask?: (side: FilmSide) => void;
  log: Log;
  seconds: number;
  shirt?: number;
  scope?: Window;
  points?: MotionPoint[];
  catalog: Map<number, number[]>;
  loading: boolean;
  /** What the map stands on did not come: asks for it again. */
  missed?: () => void;
  mode: string;
  now: number;
  seek: Seek;
  pick: (j: Jump) => void;
  choose: (shirt: number) => void;
  hint?: number;
  viewer?: ViewerPrint;
  /** The report's ice time, when it is about this jersey. */
  iceTime?: string;
  shifts?: ReactNode;
  sightings?: ReactNode;
  /** Opens the film there, as the map has its place. */
  watch?: Seek;
  children?: ReactNode;
  slots?: RinkSlots;
  /** The film's settings are open. */
  settings?: boolean;
}) {
  const [choosing, setChoosing] = useState(false);
  const options = useMemo(() => {
    const keys = Array.from(catalog.keys()).filter((k) =>
      validColor(printColor(k)),
    );
    if (shirt !== undefined && !keys.includes(shirt)) keys.push(shirt);
    return keys.sort(
      (a, b) =>
        Number(viewerPrint(b, viewer)) - Number(viewerPrint(a, viewer)) ||
        Number(printNumber(b) === hint) - Number(printNumber(a) === hint) ||
        printNumber(a) - printNumber(b) ||
        printColor(a) - printColor(b),
    );
  }, [shirt, catalog, hint, viewer]);
  const matches =
    hint === undefined ? [] : options.filter((k) => printNumber(k) === hint);
  const who = (mapped?: string) => (
    <div className="hone-rink__who">
      <button
        type="button"
        className="hone-rink__skater"
        aria-haspopup="dialog"
        aria-label={
          shirt === undefined
            ? "Choose jersey"
            : `Choose jersey, now ${printLabel(shirt)}`
        }
        disabled={!options.length}
        onClick={() => setChoosing(true)}
      >
        {shirt !== undefined && <i>{printNumber(shirt)}</i>}
        <b>
          {shirt === undefined
            ? "Choose jersey"
            : viewerPrint(shirt, viewer)
              ? "You"
              : jerseyName(shirt)}
        </b>
        <ChevronDown aria-hidden />
      </button>
      {shirt !== undefined && (iceTime ?? mapped) && (
        <p>
          <b>{iceTime ?? mapped}</b> {iceTime ? "on the ice" : "in view"}
        </p>
      )}
    </div>
  );
  return (
    <section className="hone-rink" aria-label="Player view">
      {shirt !== undefined && points ? (
        <RoutePanel
          side={side}
          ask={ask}
          paths={paths}
          findPuck={findPuck}
          showPuck={showPuck}
          mode={mode}
          log={log}
          seconds={seconds}
          shirt={shirt}
          scope={scope}
          points={points}
          now={now}
          seek={seek}
          pick={pick}
          who={who}
          shifts={shifts}
          sightings={sightings}
          watch={watch}
          slots={slots}
          settings={settings}
        >
          {children}
        </RoutePanel>
      ) : (
        <>
          {who()}
          {missed ? (
            <Missed
              what={shirt !== undefined ? "Positions" : "Jerseys"}
              retry={missed}
            />
          ) : shirt !== undefined ? (
            <InFlight>Loading positions</InFlight>
          ) : loading ? (
            <InFlight>Loading jerseys</InFlight>
          ) : !options.length ? (
            <p className="hone-room__meta">No jersey colors in view.</p>
          ) : matches.length > 0 && matches.length <= 3 ? (
            <fieldset
              className="hone-rink__skips"
              aria-label="Matching jerseys"
            >
              {matches.map((key) => (
                <Button
                  key={key}
                  variant="secondary"
                  onClick={() => choose(key)}
                >
                  {printLabel(key)}
                </Button>
              ))}
            </fieldset>
          ) : hint !== undefined && !matches.length ? (
            <p className="hone-room__meta">No positions for #{hint}.</p>
          ) : null}
          {shifts}
          {into(children, slots?.rest)}
        </>
      )}
      {choosing && (
        <Task title="Follow" paint="plus" onClose={() => setChoosing(false)}>
          <Jerseys
            options={options}
            catalog={catalog}
            shirt={shirt}
            viewer={viewer}
            now={now}
            choose={(key) => {
              if (key !== shirt) choose(key);
              setChoosing(false);
            }}
          />
        </Task>
      )}
    </section>
  );
}
