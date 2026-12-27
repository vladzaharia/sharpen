import {
  type CSSProperties,
  type KeyboardEvent,
  memo,
  type PointerEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ExerciseId } from "../../../../src/training/away/catalog";
import { pose } from "./floor";
import {
  type Camera,
  faces,
  floors,
  layout,
  type Part,
  pace,
  parts,
  partsOf,
  phase,
  room,
  standing,
  still,
} from "./moves";
import { add, type Point, view } from "./rig";

const QUIET = "(prefers-reduced-motion: reduce)";
const quiet = () => matchMedia(QUIET).matches;
const r1 = (n: number) => Math.round(n * 10) / 10;

const Shapes = memo(function Shapes({ list }: { list: Part[] }) {
  return list.map(({ d, fill }, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the shapes of one body, always as many
    <path key={i} d={d} fill={fill} />
  ));
});

/** One pose, standing still. */
export const Still = memo(function Still({
  id,
  time = 50,
}: {
  id: ExerciseId;
  time?: number;
}) {
  const b = room(id);
  const h = Math.max(120, b.bottom - b.top) + 10;
  return (
    <svg
      className="hone-workouts__figure"
      viewBox={`${r1(b.left - 8)} ${r1(b.bottom - h + 2)} ${r1(b.right - b.left + 16)} ${r1(h)}`}
      preserveAspectRatio="xMidYMax meet"
      aria-hidden="true"
      focusable="false"
    >
      <Shapes list={still(id, time)} />
    </svg>
  );
});

/** How far the floor climbs for each unit along it. */
const RISE = 0.0875;

/** Several poses side by side at one scale, on a floor that climbs. */
export const StillRow = memo(function StillRow({ ids }: { ids: ExerciseId[] }) {
  const { at, w, h } = layout(ids);
  const up = w * RISE;
  return (
    <svg
      className="hone-workouts__figure"
      viewBox={`-6 ${r1(-h - up - 6)} ${r1(w + 12)} ${r1(h + up + 12)}`}
      preserveAspectRatio="xMidYMax meet"
      aria-hidden="true"
      focusable="false"
    >
      {at.map(({ id, x, left, w: own }) => (
        <g
          key={id}
          transform={`translate(${r1(x)} ${r1(-(left + own / 2) * RISE)})`}
        >
          <Shapes list={still(id)} />
        </g>
      ))}
    </svg>
  );
});

/** Calls back on every frame while `on`, never while the element is out of sight. */
function useFrames(
  element: { current: Element | null },
  on: boolean,
  frame: (passed: number) => void,
) {
  const latest = useRef(frame);
  useLayoutEffect(() => {
    latest.current = frame;
  });
  useEffect(() => {
    if (!on || !element.current) return;
    let raf = 0;
    let last = 0;
    const step = (now: number) => {
      const passed = last ? Math.min(60, now - last) : 0;
      last = now;
      raf = requestAnimationFrame(step);
      latest.current(passed);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      raf = last = 0;
    };
    const seen = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) stop();
      else if (!raf) raf = requestAnimationFrame(step);
    });
    seen.observe(element.current);
    return () => {
      seen.disconnect();
      stop();
    };
  }, [on, element]);
}

function useSize(element: { current: Element | null }) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const node = element.current;
    if (!node) return;
    const measure = () =>
      setSize({ w: node.clientWidth, h: node.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    return () => watch.disconnect();
  }, [element]);
  return size;
}

/** The room a stage keeps free, in pixels, as its stylesheet says it. */
function rooms(node: Element | null) {
  const css = node && getComputedStyle(node);
  return (name: string) =>
    (css && Number.parseFloat(css.getPropertyValue(name))) || 0;
}

export type Face = "side" | "front" | "own";
export type StageHandle = { turn: (face: "side" | "front") => void };

/** One exercise, large, on a turntable. It turns under the finger and with the arrow keys; a
 * press plays it and stops it. */
export function MovingStage({
  id,
  label,
  time,
  playing,
  slow,
  lit,
  other,
  stands,
  move,
  press,
  opens,
  faced,
  ref,
}: {
  id: ExerciseId;
  label: string;
  time: number;
  playing: boolean;
  slow?: boolean;
  /** The muscles that are lit, in the words of the catalogue. */
  lit?: string;
  /** From the other side, for the second arm or leg. */
  other?: boolean;
  /** Between two sets: upright, whatever the exercise. */
  stands?: boolean;
  move: (time: number) => void;
  press?: () => void;
  /** A press opens a page: one name, and nothing is held down. */
  opens?: boolean;
  faced?: (face: Face) => void;
  ref?: Ref<StageHandle>;
}) {
  const root = useRef<HTMLButtonElement>(null);
  const { w: W, h: H } = useSize(root);
  const start = useCallback((): Camera => {
    const { yaw, pitch } = faces(pose(id, 50)).side;
    return { yaw: yaw + (other ? 180 : 0), pitch };
  }, [id, other]);
  const [cam, setCam] = useState(start);
  const spin = useRef(0);
  useLayoutEffect(() => {
    cancelAnimationFrame(spin.current);
    setCam(start());
  }, [start]);
  useEffect(() => () => cancelAnimationFrame(spin.current), []);

  useFrames(root, playing, (passed) => {
    let t = time + (passed / (pace(id) * (slow ? 2 : 1))) * 100;
    if (t >= 100) t -= 100;
    move(t);
  });
  useImperativeHandle(
    ref,
    () => ({
      turn(face) {
        const to = faces(pose(id, 50))[face];
        faced?.(face);
        cancelAnimationFrame(spin.current);
        if (quiet()) return setCam({ yaw: to.yaw, pitch: to.pitch });
        const from = cam;
        const began = performance.now();
        const go = (now: number) => {
          const x = Math.min(1, (now - began) / 420);
          const e = 1 - (1 - x) ** 3;
          setCam({
            yaw: from.yaw + (to.yaw - from.yaw) * e,
            pitch: from.pitch + (to.pitch - from.pitch) * e,
          });
          if (x < 1) spin.current = requestAnimationFrame(go);
        };
        spin.current = requestAnimationFrame(go);
      },
    }),
    [id, cam, faced],
  );
  function by(angle: number) {
    cancelAnimationFrame(spin.current);
    setCam((c) => ({ ...c, yaw: ((c.yaw + angle + 540) % 360) - 180 }));
    faced?.("own");
  }
  const held = useRef<{ x: number; moved: boolean } | null>(null);
  const muscles = useMemo(() => (lit ? partsOf(lit) : undefined), [lit]);

  function drawn() {
    if (!W || !H) return null;
    const p = stands ? pose("squat", 0) : pose(id, time);
    const b = room(stands ? "squat" : id, true);
    const { list, eye } = parts(p, cam, { lit: muscles });
    const free = rooms(root.current);
    const foot = free("--room-foot");
    // Upright it leaves the right of the field to the clock.
    const across = W - (stands ? Math.min(W * 0.4, 320) : free("--room-right"));
    const half = Math.max(-b.left, b.right) + 8;
    const tall = Math.max(b.bottom - b.top, 118) + 6;
    const k = Math.min(
      across / 2 / half,
      (H - free("--room-top") - foot) / tall,
    );
    const cx = across / 2;
    const ground = H - foot;
    // The turntable: a ring of marks on the floor shows that it turned.
    const R = Math.max(half * 0.92, 58);
    const under: Point = [p.center[0], 0, p.center[2]];
    let ring = "";
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const s: Point = [Math.sin(a), 0, Math.cos(a)];
      const u = eye(add(under, s, R));
      const v = eye(add(under, s, R + (i % 12 === 0 ? 14 : 7)));
      ring += `M${r1(u[0])} ${r1(u[1])}L${r1(v[0])} ${r1(v[1])}`;
    }
    const tan = free("--tan");
    const far = ground - 18 * k;
    return (
      <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true" focusable="false">
        <path
          d={`M0 ${r1(far + cx * tan)}L${W} ${r1(far - (W - cx) * tan)}V${r1(H + W)}H0Z`}
          fill="var(--floor)"
        />
        <g
          transform={`translate(${r1(cx)} ${r1(ground)}) scale(${Math.round(k * 100) / 100})`}
        >
          <path
            d={ring}
            transform={tan ? `matrix(1 ${-tan} 0 1 0 0)` : undefined}
            stroke="var(--ring)"
            strokeWidth={r1(1.6 / k)}
            fill="none"
          />
          <Shapes list={list} />
        </g>
      </svg>
    );
  }
  return (
    <button
      type="button"
      ref={root}
      className="hone-workouts__turntable"
      aria-label={opens ? label : `${label}, ${phase(time).toLowerCase()}`}
      aria-pressed={opens ? undefined : playing}
      onPointerDown={(e: PointerEvent<HTMLButtonElement>) => {
        if (e.button) return;
        held.current = { x: e.clientX, moved: false };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const from = held.current;
        if (!from) return;
        const dx = e.clientX - from.x;
        if (!from.moved && Math.abs(dx) < 5) return;
        held.current = { x: e.clientX, moved: true };
        by(dx * 0.7);
      }}
      onPointerCancel={() => {
        held.current = null;
      }}
      onClick={() => {
        // The end of a turn is not a press.
        const turned = held.current?.moved;
        held.current = null;
        if (!turned) press?.();
      }}
      onKeyDown={(e: KeyboardEvent) => {
        const angle = { ArrowLeft: -15, ArrowRight: 15 }[e.key];
        if (!angle) return;
        e.preventDefault();
        by(angle);
      }}
    >
      {drawn()}
    </button>
  );
}

function Mover({
  id,
  at,
  transform,
}: {
  id: ExerciseId;
  at: number;
  transform: string;
}) {
  const list = useMemo(() => {
    if (at === 50) return still(id);
    const p = pose(id, at);
    return parts(p, view(p, false)).list;
  }, [id, at]);
  return (
    <g transform={transform}>
      <Shapes list={list} />
    </g>
  );
}

export type LineSpot = {
  x: number;
  w: number;
  top: number;
  base: number;
  foot: number;
  row: number;
};
export type Laid = {
  spots: LineSpot[];
  rows: number;
  width: number;
  left: number;
  right: number;
  tan: number;
};
type Run = { i: number; from: number; long: number };

/** A workout in a row on climbing floors. Seen for the first time each does one repetition, one
 * after the other, over within five seconds; then they stand. Pointed at, one does it again. */
export function MovingLine({
  ids,
  quiet: resting,
  className = "",
  children,
}: {
  ids: ExerciseId[];
  /** They stand and do nothing. */
  quiet?: boolean;
  className?: string;
  /** What stands on the picture: the names, laid out for these places. */
  children?: (
    laid: Laid,
    moving: ReadonlySet<number>,
    again: (index: number) => void,
  ) => ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  const [free, setFree] = useState({
    left: 0,
    right: 0,
    top: 0,
    foot: 0,
    tan: 0,
  });
  const n = floors(ids.length, width);
  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return;
    const measure = () => {
      const read = rooms(node);
      // The most it may be high is its --stage; what the bodies need may be less.
      const most = node.querySelector(".hone-workouts__line-most");
      setWidth(node.clientWidth);
      setHeight(most?.clientHeight ?? node.clientHeight);
      setFree({
        left: read("--room-left"),
        right: read("--room-right"),
        top: read("--room-top"),
        foot: read("--room-foot"),
        tan: read("--tan"),
      });
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    const most = node.querySelector(".hone-workouts__line-most");
    if (most) watch.observe(most);
    return () => watch.disconnect();
  }, []);

  const laid = useMemo(() => {
    if (!width || !height || !ids.length) return null;
    const per = Math.ceil(ids.length / n);
    const sets = Array.from({ length: n }, (_, r) =>
      layout(ids.slice(r * per, r * per + per)),
    );
    const { left, right, top, foot, tan } = free;
    const gap = 8;
    const tall = sets.reduce((sum, s) => sum + s.h, 0);
    const fixed = top + width * tan + n * foot + (n - 1) * gap;
    const across = width - left - right;
    const k = Math.min(
      ...sets.map((s) => across / (s.w + 4)),
      (height - fixed) / tall,
    );
    const H = Math.min(height, Math.ceil(fixed + tall * k));
    const spots: LineSpot[] = [];
    const bodies: { id: ExerciseId; transform: string }[] = [];
    const grounds: string[] = [];
    let base = H - foot;
    for (let r = n - 1; r >= 0; r--) {
      const s = sets[r];
      if (!s) continue;
      const line = base;
      const y = (x: number) => line - x * tan;
      const off = left + (across - s.w * k) / 2;
      const low = r < n - 1;
      grounds.unshift(
        `M0 ${r1(y(0) - 5)}L${width} ${r1(y(width) - 5)}V${r1(low ? y(width) + foot : H)}L0 ${r1(low ? y(0) + foot : H)}Z`,
      );
      bodies.unshift(
        ...s.at.map(({ id, x, left: l, w }) => ({
          id,
          transform: `translate(${r1(off + x * k)} ${r1(y(off + (l + w / 2) * k))}) scale(${Math.round(k * 1000) / 1000})`,
        })),
      );
      spots.unshift(
        ...s.at.map(({ left: l, w }) => ({
          x: off + (l + w / 2) * k,
          w: w * k,
          top: line - s.h * k,
          base: line,
          foot,
          row: r,
        })),
      );
      base -= s.h * k + foot + gap;
    }
    return {
      H,
      bodies,
      grounds,
      names: { spots, rows: n, width, left, right, tan },
    };
  }, [ids, width, height, n, free]);

  // The repetitions that are under way, on one clock.
  const [runs, setRuns] = useState<Run[]>([]);
  const [now, setNow] = useState(0);
  useFrames(root, runs.length > 0, (passed) => {
    const next = now + passed;
    setNow(next);
    if (runs.some((r) => next >= r.from + r.long))
      setRuns(runs.filter((r) => next < r.from + r.long));
  });
  const key = ids.join();
  const played = useRef("");
  const ready = !!laid;
  useEffect(() => {
    const node = root.current;
    if (!node || !ready || resting || quiet()) return;
    const seen = new IntersectionObserver(
      ([entry]) => {
        if (!entry || entry.intersectionRatio < 0.5 || played.current === key)
          return;
        played.current = key;
        const own = key.split(",") as ExerciseId[];
        const long = own.map((id) => Math.min(pace(id), 2800));
        const step =
          own.length > 1
            ? Math.min(900, (4800 - Math.max(...long)) / (own.length - 1))
            : 0;
        setNow(0);
        setRuns(long.map((l, i) => ({ i, from: i * step, long: l })));
      },
      { threshold: [0, 0.5] },
    );
    seen.observe(node);
    return () => seen.disconnect();
  }, [key, ready, resting]);
  function again(i: number) {
    const id = ids[i];
    if (!id || resting || quiet() || runs.some((r) => r.i === i)) return;
    setRuns([...runs, { i, from: now, long: Math.min(pace(id), 3600) }]);
  }
  const at = new Map(
    runs.flatMap((r) => {
      const u = (now - r.from) / r.long;
      // From the middle of the movement once round.
      return u >= 0 && u < 1 ? [[r.i, (50 + u * 100) % 100] as const] : [];
    }),
  );
  return (
    <div
      className={`hone-workouts__line ${className}`}
      ref={root}
      style={
        {
          "--floors": n,
          height: laid ? `${laid.H}px` : undefined,
        } as CSSProperties
      }
    >
      <span className="hone-workouts__line-most" aria-hidden="true" />
      {laid && (
        <>
          <svg
            viewBox={`0 0 ${width} ${laid.H}`}
            aria-hidden="true"
            focusable="false"
          >
            {laid.grounds.map((d) => (
              <path key={d} d={d} fill="var(--floor)" />
            ))}
            {laid.bodies.map(({ id, transform }, i) => (
              <Mover
                // biome-ignore lint/suspicious/noArrayIndexKey: one exercise may stand in it twice
                key={`${i}-${id}`}
                id={id}
                transform={transform}
                at={at.get(i) ?? 50}
              />
            ))}
          </svg>
          {children?.(laid.names, new Set(at.keys()), again)}
        </>
      )}
    </div>
  );
}

/** One repetition as a strip of poses. The slider under it is the browser's own. */
export function MovingStrip({
  id,
  time,
  seek,
}: {
  id: ExerciseId;
  time: number;
  seek: (time: number) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const { w } = useSize(root);
  const n = Math.max(5, Math.min(11, Math.round(w / 74)));
  const on = Math.min(n - 1, Math.floor((time / 100) * n));
  return (
    <div
      className="hone-workouts__strip"
      ref={root}
      style={{ "--at": `${time}%` } as CSSProperties}
    >
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={Math.round(time)}
        aria-label="Movement"
        aria-valuetext={phase(time)}
        onChange={(e) => seek(e.currentTarget.valueAsNumber)}
      />
      <div className="hone-workouts__strip-frames" aria-hidden="true">
        {w > 0 &&
          Array.from({ length: n }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the frames of one strip, in time
            <span key={i} data-on={i === on || undefined}>
              <Still id={id} time={Math.round(((i + 0.5) / n) * 100)} />
            </span>
          ))}
      </div>
      <i className="hone-workouts__strip-flag" aria-hidden="true" />
    </div>
  );
}

/** The body from the front and from behind. Each muscle that has exercises can be pressed; the
 * same choice stands under it as buttons with words. */
export function BodyMap({
  chosen,
  press,
}: {
  chosen?: Set<string>;
  press: (part: string) => void;
}) {
  const sides = useMemo(() => [standing(0), standing(180)], []);
  return (
    <svg
      className="hone-workouts__figure hone-workouts__body"
      viewBox="-52 -182 208 186"
      preserveAspectRatio="xMidYMax meet"
      aria-hidden="true"
      focusable="false"
    >
      {sides.map((list, side) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: front and back
        <g key={side} transform={`translate(${side * 104} 0)`}>
          {list.map(({ d, fill, name }, i) =>
            name ? (
              // biome-ignore lint/a11y/noStaticElementInteractions: hidden from readers, its buttons with words stand below
              <path
                // biome-ignore lint/suspicious/noArrayIndexKey: the shapes of one body, always as many
                key={i}
                d={d}
                data-part={name}
                data-on={chosen?.has(name) || undefined}
                onClick={() => press(name)}
              />
            ) : (
              // biome-ignore lint/suspicious/noArrayIndexKey: the shapes of one body, always as many
              <path key={i} d={d} fill={fill} />
            ),
          )}
        </g>
      ))}
    </svg>
  );
}
