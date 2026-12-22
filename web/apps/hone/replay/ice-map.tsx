import { ChevronLeft, ChevronRight } from "lucide-react";
import { type MouseEvent, memo, useId, useMemo } from "react";
import {
  Button,
  IconButton,
  InFlight,
  Options,
  Segmented,
} from "../../../../packages/ui/src";
import type {
  LocatedPoint,
  MotionPoint,
} from "../../../../src/team/coaching/replay-motion";
import {
  printColor,
  printLabel,
  printNumber,
  type ViewerPrint,
  validColor,
  viewerPrint,
} from "../../../../src/team/coaching/replay-print";
import {
  puckTrailAt,
  type ReplayPuckPath,
} from "../../../../src/team/coaching/replay-puck";
import { Ice } from "../lesson/ice";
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
  zoneLabels,
} from "./route-data";
import type { Jump, Window } from "./timeline";

type Seek = (t: number) => void;
const modes = [
  { value: "heat", label: "Heat map" },
  { value: "line", label: "Skate line" },
];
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
    <g className="rp-puck-dots">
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
function Plot({
  route,
  paths,
  line,
  now,
  seek,
  pick,
}: {
  route: Route;
  paths?: ReplayPuckPath[];
  line: boolean;
  now: number;
  seek: Seek;
  pick: (j: Jump) => void;
}) {
  const mask = useId();
  const tip = positionAt(route.rows, now);
  const path = skatePath(route.rows, now);
  const pos = tip && rinkPosition(tip);
  const current =
    route.dots.find((p) => p[0] >= Math.round(now * 1e6)) ?? route.dots[0];
  function choose(e: MouseEvent<HTMLButtonElement>) {
    const svg = e.currentTarget.querySelector("svg");
    if (!svg || !current) return;
    if (e.detail === 0) return seek(current[0] / 1e6);
    const rect = svg.getBoundingClientRect();
    const x = (200 * (e.clientX - rect.left)) / rect.width;
    const y = (85 * (e.clientY - rect.top)) / rect.height;
    for (const { dot, j } of route.decisions) {
      const p = rinkPosition(dot);
      if (Math.hypot(p.x - x, p.y - y) < 4) return pick(j);
    }
    const p = nearest(route.dots, x, y, now);
    if (p) seek(p[0] / 1e6);
  }
  return (
    <button
      className="rp-sheet"
      type="button"
      aria-label={`Jump to a position on the ${line ? "skate line" : "heat map"}`}
      onClick={choose}
    >
      <svg viewBox="0 0 200 85" aria-hidden="true">
        <defs>
          <clipPath id={mask}>
            <rect x={0.5} y={0.5} width={199} height={84} rx={27.5} />
          </clipPath>
        </defs>
        <Ice width={200} />
        <g clipPath={`url(#${mask})`}>
          <g opacity={line ? 0.42 : 1}>
            <Bands dots={route.dots} />
          </g>
          {line && <Trace dots={route.dots} />}
          {path.length > 1 && (
            <polyline
              points={path.map(location).join(" ")}
              fill="none"
              stroke={line ? "white" : "#101214"}
              strokeWidth={line ? 1.7 : 1.15}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )}
          {route.held.map((p) => (
            <circle
              key={p[0]}
              cx={rinkPosition(p).x}
              cy={rinkPosition(p).y}
              r={1.6}
              fill="#101214"
              stroke="white"
              strokeWidth={0.6}
            />
          ))}
          {route.decisions.map(({ dot, j }) => (
            <path
              key={j.moment?.id}
              d="M0 -3 3 0 0 3 -3 0Z"
              transform={`translate(${location(dot)})`}
              fill="#101214"
              stroke="white"
              strokeWidth={0.8}
            />
          ))}
        </g>
        {pos && (
          <g transform={`translate(${pos.x} ${pos.y})`}>
            <circle r={4.4} stroke="#101214" strokeWidth={1.9} fill="none" />
            <circle r={4.4} stroke="white" strokeWidth={1.05} fill="none" />
          </g>
        )}
        {paths && <PuckDots paths={paths} now={now} />}
      </svg>
    </button>
  );
}

function duration(micros: number) {
  const tenths = Math.round(micros / 100_000);
  return tenths < 600 ? `${tenths / 10}s` : stamp(tenths / 10, 1);
}

function RoutePanel({
  paths,
  findPuck,
  showPuck,
  mode,
  setMode,
  log,
  shirt,
  scope,
  points,
  now,
  seconds,
  seek,
  pick,
}: PuckLayer & {
  mode: string;
  setMode: (mode: string) => void;
  log: Log;
  seconds: number;
  shirt: number;
  scope?: Window;
  points: MotionPoint[];
  now: number;
  seek: Seek;
  pick: (j: Jump) => void;
}) {
  const route = useMemo(
    () => routeData(points, scope, log, shirt),
    [points, scope, log, shirt],
  );
  const { dots, rows, held, touches, mappedUs, heldUs, decisions, zones } =
    route;
  const line = mode === "line";
  const before = dots.findLast((p) => p[0] < Math.round(now * 1e6) - 500);
  const next = dots.find((p) => p[0] > Math.round(now * 1e6) + 500);
  const total = dots.length;
  const current = positionAt(rows, now);
  const chart = (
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
  );
  if (!total)
    return (
      <>
        <p className="hone-room__meta">
          {rows.length
            ? "No rink positions for this view."
            : "No sightings in this window."}
        </p>
        {chart}
      </>
    );
  return (
    <>
      <Segmented
        label="Rink view"
        hideLabel
        value={mode}
        onValueChange={setMode}
        options={modes}
      />
      <div className="rp-diagram">
        <Plot
          paths={showPuck ? paths : undefined}
          route={route}
          line={line}
          seek={seek}
          pick={pick}
          now={now}
        />
        <div className="rp-scale">
          <span>
            {total.toLocaleString("en-US")}{" "}
            {total === 1 ? "position" : "positions"}
          </span>
          {mappedUs > 0 && <span>Mapped {duration(mappedUs)}</span>}
          {line ? (
            <span>Last 6 seconds</span>
          ) : (
            <span>
              Fewer{" "}
              <i aria-hidden="true">
                {heatBands.map((a) => (
                  <b key={a} style={{ opacity: a }} />
                ))}
              </i>{" "}
              More
            </span>
          )}
        </div>
      </div>
      {(!!held.length || !!decisions.length) && (
        <div className="rp-scale">
          {!!held.length && (
            <Button
              variant="quiet"
              onClick={() => {
                const t =
                  touches.find((p) => p[0] > Math.round(now * 1e6)) ??
                  touches[0];
                if (t) seek(t[0] / 1e6);
              }}
            >
              <i className="rp-held" aria-hidden="true" /> Puck control
              {heldUs >= 100_000 && ` · ${duration(heldUs)}`}
            </Button>
          )}
          {!!decisions.length && (
            <Button
              variant="quiet"
              onClick={() => {
                const e =
                  decisions.find((d) => d.dot[0] > Math.round(now * 1e6)) ??
                  decisions[0];
                if (e) pick(e.j);
              }}
            >
              <i className="rp-coach" aria-hidden="true" /> Coaching
            </Button>
          )}
        </div>
      )}
      <div className="rp-zones">
        {zones.map((zone, i) => {
          const target =
            zone.find((p) => p[0] > Math.round(now * 1e6) + 500) ?? zone[0];
          const label = zoneLabels[i];
          const count = Math.round((zone.length * 100) / total);
          return (
            <Button
              key={label}
              variant="quiet"
              aria-label={`${label} · ${count}% · ${zone.length} of ${total} positions${target ? ` · Jump to ${replayClock(target[0] / 1e6)}` : ""}`}
              disabled={!target}
              onClick={() => target && seek(target[0] / 1e6)}
            >
              <span>{label}</span>
              <strong>{count}%</strong>
            </Button>
          );
        })}
      </div>
      <div className="rp-line rp-step-ice">
        <IconButton
          label="Previous position"
          disabled={!before}
          onClick={() => before && seek(before[0] / 1e6)}
        >
          <ChevronLeft size={18} aria-hidden />
        </IconButton>
        <span>
          {current ? stamp(current[0] / 1e6, 1) : "Between positions"}
        </span>
        <IconButton
          label="Next position"
          disabled={!next}
          onClick={() => next && seek(next[0] / 1e6)}
        >
          <ChevronRight size={18} aria-hidden />
        </IconButton>
      </div>
      {chart}
    </>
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
  mode,
  setMode,
  now,
  seek,
  pick,
  choose,
  seconds,
  hint,
  viewer,
}: PuckLayer & {
  log: Log;
  seconds: number;
  shirt?: number;
  scope?: Window;
  points?: MotionPoint[];
  catalog: Map<number, number[]>;
  loading: boolean;
  mode: string;
  setMode: (mode: string) => void;
  now: number;
  seek: Seek;
  pick: (j: Jump) => void;
  choose: (shirt: number) => void;
  hint?: number;
  viewer?: ViewerPrint;
}) {
  const options = useMemo(() => {
    const keys = Array.from(catalog.keys()).filter((k) =>
      validColor(printColor(k)),
    );
    if (shirt !== undefined && !keys.includes(shirt)) keys.push(shirt);
    return keys
      .sort(
        (a, b) =>
          Number(viewerPrint(b, viewer)) - Number(viewerPrint(a, viewer)) ||
          Number(printNumber(b) === hint) - Number(printNumber(a) === hint) ||
          printNumber(a) - printNumber(b) ||
          printColor(a) - printColor(b),
      )
      .map((k) => ({ id: String(k), name: printLabel(k) }));
  }, [shirt, catalog, hint, viewer]);
  const matches =
    hint === undefined
      ? []
      : options.filter(({ id }) => printNumber(Number(id)) === hint);
  return (
    <section className="rp-map" aria-label="Player view">
      <div className="rp-line">
        <h2>Positions</h2>
        <Options
          aria-label="Number and color"
          value={shirt === undefined ? "" : String(shirt)}
          empty="Choose jersey"
          options={options}
          disabled={!options.length}
          onChange={(e) => {
            const value = e.currentTarget.value;
            if (options.some((o) => o.id === value)) choose(Number(value));
          }}
        />
      </div>
      {shirt !== undefined ? (
        points ? (
          <RoutePanel
            paths={paths}
            findPuck={findPuck}
            showPuck={showPuck}
            mode={mode}
            setMode={setMode}
            log={log}
            seconds={seconds}
            shirt={shirt}
            scope={scope}
            points={points}
            now={now}
            seek={seek}
            pick={pick}
          />
        ) : (
          <InFlight>Loading positions</InFlight>
        )
      ) : loading ? (
        <InFlight>Loading jerseys</InFlight>
      ) : !options.length ? (
        <p className="hone-room__meta">No jersey colors in view.</p>
      ) : matches.length > 0 && matches.length <= 3 ? (
        <fieldset className="rp-line rp-matches" aria-label="Matching jerseys">
          {matches.map(({ id, name }) => (
            <Button
              key={id}
              variant="secondary"
              onClick={() => choose(Number(id))}
            >
              {name}
            </Button>
          ))}
        </fieldset>
      ) : hint !== undefined && !matches.length ? (
        <p className="hone-room__meta">No positions for #{hint}.</p>
      ) : null}
    </section>
  );
}
