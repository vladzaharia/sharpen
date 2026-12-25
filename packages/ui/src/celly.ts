import { feel } from "./feel.js";
import { type Motion, unseen, volumeOf, whileSeen } from "./motion.js";
import { SLOPE } from "./tokens.js";

/** The outcomes worth one: a win, the most valuable player, a goalie found, a
 * new best, the lineup out, a sub in, a goal on the board, a target met, everyone here. */
export type CellyKind =
  | "win"
  | "mvp"
  | "goalie"
  | "best"
  | "lineup"
  | "sub"
  | "goal"
  | "target"
  | "here";
export type CellyOptions = { kind: CellyKind; colors?: string[] };

type Look = {
  count: number;
  size: number;
  /** Share of the usual way. */
  far?: number;
  /** Share of the usual time. */
  last?: number;
  /** A point as shares of the element, or strips along its whole width. */
  from: readonly [x: number, y: number] | "across";
  /** All strips to one side. */
  side?: 1 | -1;
  /** How high the first and the highest strip rise. */
  rise?: readonly [least: number, most: number];
};
const middle = [0.5, 0.5] as const;
const looks: Record<CellyKind, Look> = {
  win: { count: 32, size: 1.45, far: 1.25, last: 1.7, from: middle },
  mvp: { count: 22, size: 1.15, last: 1.35, from: [0.94, 0.4], side: -1 },
  goalie: { count: 16, size: 1, from: [0.5, 0.94], rise: [90, 240] },
  best: {
    count: 18,
    size: 1.3,
    far: 1.1,
    last: 1.35,
    from: [0.5, 0.94],
    rise: [90, 240],
  },
  lineup: { count: 20, size: 0.8, far: 1.3, from: [0.06, 0.6], side: 1 },
  sub: { count: 12, size: 0.9, from: middle },
  goal: { count: 14, size: 0.7, from: [0.5, 0.3], rise: [30, 90] },
  target: { count: 14, size: 0.7, from: [0.5, 0.04], rise: [-30, -30] },
  here: { count: 26, size: 0.6, far: 0.5, from: "across" },
};

type Strip = {
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  /** Where it ends, sideways, and how high it is thrown. */
  far: number;
  up: number;
  ms: number;
  /** Share of the way at which it begins to fall and fade. */
  turn: number;
};
type Burst = { strips: Strip[]; start?: number; end(): void };

const MOST = 160;
const TAN = Math.tan((SLOPE * Math.PI) / 180);
const FALL = 60;
/** Even numbers that look thrown, the same each time. */
const spread = (index: number, step: number, range: number) =>
  (index * step) % range;

/** cubic-bezier(.1, .7, .3, 1): out fast, then hanging. */
function eased(time: number) {
  const curve = (t: number, a: number, b: number) =>
    3 * a * t * (1 - t) ** 2 + 3 * b * t ** 2 * (1 - t) + t ** 3;
  let low = 0;
  let high = 1;
  for (let step = 0; step < 12; step++) {
    const half = (low + high) / 2;
    if (curve(half, 0.1, 0.3) < time) low = half;
    else high = half;
  }
  return curve((low + high) / 2, 0.7, 1);
}

function cut(
  { left, top, width, height }: DOMRect,
  { count, size, far = 1, last = 1, from, side, rise = [20, 20] }: Look,
  colors: string[],
): Strip[] {
  const way = Math.max(320, width * 0.8) * far;
  return Array.from({ length: count }, (_, index) => {
    const [x, y] =
      from === "across" ? [(index + 0.5) / count, middle[1]] : from;
    const tall = (8 + spread(index, 7, 14)) * size;
    return {
      x: left + width * x,
      y:
        tall / 2 +
        top +
        (y === middle[1]
          ? height * (0.15 + spread(index, 29, 70) / 100)
          : height * y + spread(index, 29, 40) - 20),
      width: (26 + spread(index, 23, 70)) * size,
      height: tall,
      color: colors[index % colors.length] ?? "currentColor",
      far:
        (side ?? (index % 2 ? 1 : -1)) *
        (0.35 + spread(index, 37, 60) / 100) *
        way,
      up: rise[0] + spread(index, 53, rise[1] - rise[0] || 1),
      ms: (620 + spread(index, 41, 240)) * last,
      turn: last > 1 ? 0.7 : 0.55,
    };
  });
}

const bursts = new Set<Burst>();
let canvas: HTMLCanvasElement | null = null;
let scale = 1;
let frame = 0;

function lay() {
  canvas = document.createElement("canvas");
  canvas.ariaHidden = "true";
  scale = Math.min(devicePixelRatio, 2);
  canvas.width = innerWidth * scale;
  canvas.height = innerHeight * scale;
  Object.assign(canvas.style, {
    position: "fixed",
    inset: "0 auto auto 0",
    width: `${innerWidth}px`,
    height: `${innerHeight}px`,
    zIndex: "2147483647",
    pointerEvents: "none",
  });
  // A modal dialog lies above everything outside it.
  const modal = [...document.querySelectorAll("dialog:modal")].at(-1);
  (modal ?? document.body).appendChild(canvas);
}

function draw(now: number) {
  const pen = canvas?.getContext("2d");
  if (!canvas?.isConnected || !pen) {
    for (const burst of [...bursts]) burst.end();
    return;
  }
  pen.setTransform(1, 0, 0, 1, 0, 0);
  pen.clearRect(0, 0, canvas.width, canvas.height);
  for (const burst of [...bursts]) {
    burst.start ??= now;
    const passed = now - burst.start;
    burst.strips = burst.strips.filter((strip) => passed < strip.ms);
    if (!burst.strips.length) burst.end();
    for (const { x, y, far, up, turn, ms, ...strip } of burst.strips) {
      const way = eased(passed / ms);
      const falling = way > turn;
      const part = falling ? (way - turn) / (1 - turn) : way / turn;
      const side = far * (falling ? 0.8 + 0.2 * part : 0.8 * part);
      const lift = falling ? FALL * part - up : -up * part;
      const wide = falling ? 1 - 0.4 * part : 0.2 + 0.8 * part;
      pen.globalAlpha = falling ? 1 - part : 1;
      pen.fillStyle = strip.color;
      pen.setTransform(
        scale * wide,
        -scale * TAN * wide,
        0,
        scale,
        scale * (x + side),
        scale * (y - side * TAN + lift),
      );
      pen.fillRect(
        -strip.width / 2,
        -strip.height / 2,
        strip.width,
        strip.height,
      );
    }
  }
  if (bursts.size) frame = requestAnimationFrame(draw);
}

/** Near white, written short or long. */
export const pale = (color: string) =>
  /^#(?:[ef]{3}|(?:[ef].){3})$/i.test(color);

type Worn = (element: Element, kind: CellyKind) => Motion | undefined;
let worn: Worn | undefined;
/** For a special theme, which throws its own pieces instead of the strips. */
export function cellyThrough(play: Worn): () => void {
  worn = play;
  return () => {
    if (worn === play) worn = undefined;
  };
}

/** Cut strips in the team's colours, thrown from the element along the slope.
 * Once for an outcome, never for a save. Nothing under them is held up. */
export function celly(
  element: Element,
  { kind, colors }: CellyOptions,
): Motion {
  feel("success", element);
  const themed = worn?.(element, kind);
  if (themed) return themed;
  if (unseen() || volumeOf(element) === "calm")
    return { finished: Promise.resolve(), stop() {} };
  const style = getComputedStyle(element);
  const own = colors?.length
    ? colors
    : ["--accent", "--snow", "--frost", "--line-strong"]
        .map((name) => style.getPropertyValue(name).trim())
        .filter(Boolean);
  // A pale strip across a lit digit makes a 4 a 9, so a win has none.
  const deep = own.filter((color) => !pale(color));
  const strips = cut(
    element.getBoundingClientRect(),
    looks[kind],
    kind === "win" && deep.length ? deep : own,
  );
  let done = () => {};
  const finished = new Promise<void>((resolve) => {
    done = resolve;
  });
  const end = () => {
    if (!bursts.delete(burst)) return;
    unwatch();
    if (!bursts.size) {
      cancelAnimationFrame(frame);
      canvas?.remove();
      canvas = null;
    }
    done();
  };
  const unwatch = whileSeen(end);
  const burst: Burst = { strips, end };
  let room = MOST - strips.length;
  for (const older of [...bursts].reverse()) {
    older.strips = older.strips.slice(0, Math.max(0, room));
    room -= older.strips.length;
  }
  bursts.add(burst);
  if (bursts.size === 1) {
    lay();
    frame = requestAnimationFrame(draw);
  }
  return { finished, stop: end };
}

/** Holds the moment of an outcome before what comes next. A press or a key
 * ends the wait and does what it was for. */
export async function outcome(
  element: Element,
  { hold = 700, ...options }: CellyOptions & { hold?: number },
): Promise<void> {
  celly(element, options);
  if (unseen() || volumeOf(element) === "calm") return;
  await new Promise<void>((resolve) => {
    const end = () => {
      clearTimeout(timer);
      unwatch();
      window.removeEventListener("pointerdown", end, true);
      window.removeEventListener("keydown", key, true);
      resolve();
    };
    const key = ({ repeat }: KeyboardEvent) => {
      if (!repeat) end();
    };
    const timer = setTimeout(end, hold);
    const unwatch = whileSeen(end);
    window.addEventListener("pointerdown", end, true);
    window.addEventListener("keydown", key, true);
  });
}
