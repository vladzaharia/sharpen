import { ZoomIn } from "lucide-react";
import {
  type Ref,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { IconButton } from "../../../../packages/ui/src";
import type { XY } from "../../../../src/team/coaching/record/form";
import type {
  ReplaySpot,
  ReplayTick,
} from "../../../../src/team/coaching/replay-format";
import {
  printColor,
  printKey,
  printNumber,
  samePrint,
  sightingLabel,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import type { ReplayPuckPath } from "../../../../src/team/coaching/replay-puck";
import { type PlayCamera, type PlayCrop, playCamera } from "./action-camera";
import { type Chase, type Chased, nearest, stay } from "./chase";
import { sameExposure } from "./clock";
import {
  beforeSample,
  observationUs,
  type Preview,
  progressiveSource,
} from "./deck";
import {
  aboveSkates,
  continueSkater,
  type Follow,
  followCamera,
  jerseyTargets,
  maxObservationSeconds,
  type PanoTarget,
  panoTargets,
  pickSkater,
  startTrack,
  type Track,
  targetSize,
} from "./follow";
import { gapCamera } from "./gap-camera";
import { lookForJersey, type Selection } from "./jersey-search";
import {
  advanceCamera,
  type Camera,
  camera,
  drawPerspective,
  focusCamera,
  type Lens,
  type Mark,
  onPano,
  type Point,
  type Pose,
  videoMesh,
} from "./lens";
import { share, stretchOf } from "./picture";
import { measuredPuck } from "./puck-layer";
import { type OpeningPath, routeTarget } from "./route-open";
import { onlyPrint, paintShirt } from "./shirts";
import styles from "./surface.css?url";
import {
  type Fine,
  type Laid,
  type Piece,
  paintShapes,
  type Shown,
} from "./trails";
import type { Kits } from "./world/load";
import { type FilmPuck, type PuckSpot, paintPuckMark } from "./world/puck";

// Values are per-replay number and sweater-colour keys, including #0.
export type JerseyList = { revision: number; numbers: number[] };
export type ReplaySurfaceHandle = {
  selectJersey(
    list: JerseyList,
    number: number,
    priorLocal?: number,
    focusCamera?: boolean,
  ): boolean;
  /** The film canvas, only when this frame was drawn without overlays. */
  frame(
    video: HTMLVideoElement,
    seconds: number,
    tick: ReplayTick | null,
    plain?: boolean,
    join?: boolean,
    skipped?: ReplayTick[],
    preview?: Preview,
  ): HTMLCanvasElement | undefined;
  clear(join?: boolean): void;
  zoom(direction: 1 | -1): void;
  reset(): void;
  /** Where the viewer holds the picture, when they moved it. */
  held?(): Pose | undefined;
  /** The picture as it is framed now; nothing on a plain or whole film. */
  shown?(): Camera | null;
  hold?(pose: Pose): void;
};

export type FilmTrails = {
  laid: Laid;
  shown: Shown;
  film(place: XY): Mark | null;
};

/** What lies on the ice while the film stands still, and who can be pressed there. */
export type FilmPause = {
  lay(fine: Fine): Piece[];
  /** Whether the page answers a press here, and the picture stays as it is. */
  hits(event: PointerEvent): boolean;
  /** Where a place on the ice is, from the corner of `over`; told with every
   * picture drawn. Nothing: no rink on screen. */
  seen(at?: (place: XY) => Point | null, over?: DOMRect): void;
  /** The next picture is on its way. */
  waits(): void;
};

export type ReplayFocus = {
  seconds: number;
  marks: readonly Mark[];
  framing?: "net" | "jersey";
};
type Settings = {
  covered?: boolean;
  /** A smaller, unmarked film alongside the play. No source clears it. */
  inset?: { width: number; paint(source?: HTMLCanvasElement): void };
  lens?: Lens;
  pano?: boolean;
  overlay?: boolean;
  opening?: OpeningPath;
  puckPaths?: ReplayPuckPath[];
  puckFocus?: number;
  /** The puck of the game's record, where this film shows it. */
  recordPuck?: FilmPuck;
  /** The lines on the ice: what they are, which are on, and where a place on
   * the ice is in the panorama's pixels. */
  trails?: FilmTrails;
  /** Only where there are trails: they say where the ice is. */
  pause?: FilmPause;
  /** Whom the picture stays on, by the record. */
  chase?: Chase;
  focus?: ReplayFocus;
  kits?: Kits;
  /** The print of the player the stop on screen is about. */
  cited?: number;
  onManualChange?: (manual: boolean) => void;
  onFollowChange?: (following: boolean) => void;
  /** Whose path is followed, and the number on them in this picture. */
  onFollowed?: (followed: Followed | undefined) => void;
  onViewChange?: (view: "auto") => void;
  onJerseys?: (list: JerseyList | undefined) => void;
  onJerseyPick?: (number: number | undefined, local: number) => void;
  /** Somebody in the picture was pressed. With it the marks follow nobody. */
  onPress?: (spot: ReplaySpot) => void;
};
export type Followed = { path: number; print: number | null };
type TargetList = { revision: number; targets: PanoTarget[] };
type Props = Settings & {
  ref?: Ref<ReplaySurfaceHandle>;
  className?: string;
  /** A picture inside something to press has no camera of its own. */
  still?: boolean;
};

const center: Point = [0.5, 0.5];

function observationStep(
  before: ReplaySpot[],
  after: ReplaySpot[],
  fallback: number,
) {
  const from = observationUs(before);
  const to = observationUs(after);
  if (from === undefined && to === undefined) return fallback;
  if (from === undefined || to === undefined) return Number.NaN;
  if (before === after) return 0;
  return to - from >= 100_000 ? (to - from) / 1e6 : Number.NaN;
}

export function replayFrameAllowed(
  video: HTMLVideoElement,
  seconds: number,
  lens: Lens | undefined,
  tick: ReplayTick | null,
) {
  // A half turn by a quarter is a 2:1 picture. A film that names its own span
  // has whatever shape it has: its pixels need not be square in degrees.
  const shaped =
    (lens?.length ?? 0) > 3 || video.videoWidth === video.videoHeight * 2;
  return (
    Number.isFinite(seconds) &&
    seconds >= 0 &&
    !video.error &&
    video.readyState >= 2 &&
    !video.seeking &&
    (video.currentSrc?.startsWith("blob:") || progressiveSource(video)) &&
    video.src === video.currentSrc &&
    video.videoWidth > 0 &&
    video.videoHeight > 0 &&
    (!lens || (!!tick && shaped))
  );
}

// Both the letterbox and the perspective projection use the same UV space.
// Only mark a measured contact. Never extrapolate between ticks or show IDs.
function project({ x, y }: Mark, view: Camera | null): Point | null {
  if (!onPano({ x, y })) return null;
  const p: Point | null = view ? view.project(x, y) : share(x, y);
  return p?.every((n) => n >= 0 && n <= 1) ? p : null;
}

export function contact(spot: ReplaySpot, view: Camera | null): Point | null {
  const [, x, y, w, h, , , quality] = spot;
  return quality && w > 0 && h > 0 ? project({ x, y }, view) : null;
}

export function pausedMarks(
  focus: ReplayFocus | undefined,
  seconds: number,
  paused: boolean,
) {
  return paused &&
    focus &&
    (focus.framing === "jersey"
      ? sameExposure(focus.seconds, seconds)
      : Math.abs(focus.seconds - seconds) <=
        1 / 24 + Number.EPSILON * Math.max(1, Math.abs(seconds)))
    ? focus.marks
    : [];
}

export function labels(
  marks: readonly Mark[],
  view: Camera | null,
  width: number,
  height: number,
  radius: number,
  feet: Point[],
  footprint: Point = [radius * 0.6, radius * 0.3],
  net = false,
) {
  const result: { number: number; at: Point; label: Point }[] = [];
  for (const [i, mark] of marks.entries()) {
    const p = project(mark, view);
    if (!p) continue;
    const at: Point = [p[0] * width, p[1] * height];
    let label: Point | undefined;
    // The body occupies the ice above the measured contact. Prefer the
    // outside edge of the pair and leave that lane empty on small screens.
    const left = net ? i === 0 : at[0] < width / 2;
    const side = left ? -1 : 1;
    // Keep net labels over the glass, away from skaters on either side.
    // Pano needs the side offsets to separate adjacent references at scale.
    const high = net && view;
    const directions = [2 * side, -2 * side, 3 * side, -3 * side, 4, -1, 1, 0];
    if (high) directions.unshift(side * 0.5, 0, side);
    const start = high ? Math.max(3, Math.min(5, height / (6 * radius))) : 2.5;
    for (let distance = start; distance <= 6 && !label; distance++) {
      for (const step of directions) {
        const angle = (step * Math.PI) / 4;
        const x = at[0] + radius * distance * Math.sin(angle);
        const y = at[1] - radius * distance * Math.cos(angle);
        if (Math.min(x, y, width - x, height - y) < 1.2 * radius) continue;
        if (
          result.some(
            ({ label: [u, v] }) => Math.hypot(x - u, y - v) < 2.25 * radius,
          )
        )
          continue;
        // Leave the full skate ellipse and its outline visible even when a
        // clustered marker must move sideways on a large screen.
        if (
          marks.some((other) => {
            if (mark === other) return false;
            const center = project(other, view);
            if (!center) return false;
            const offset = y - center[1] * height;
            return (
              Math.abs(x - center[0] * width) < radius * 1.75 &&
              offset >= -5 * radius &&
              offset <= 1.25 * radius
            );
          }) ||
          feet.some(
            ([u, v]) =>
              Math.hypot(
                Math.max(0, Math.abs(x - u) - footprint[0]),
                Math.max(0, Math.abs(y - v) - footprint[1]),
              ) <
              1.15 * radius,
          )
        )
          continue;
        label = [x, y];
        break;
      }
    }
    if (label) result.push({ number: i + 1, at, label });
  }
  return result;
}

function observations(
  ctx: CanvasRenderingContext2D,
  spots: ReplaySpot[],
  marks: readonly Mark[],
  view: Camera | null,
  width: number,
  height: number,
  accent: string,
  font: string,
  density: number,
  net: boolean,
  jersey: boolean,
  following?: ReplaySpot,
  cited?: ReplaySpot,
  kits?: Kits,
  dot?: PuckSpot<Point>,
  lie?: (ctx: CanvasRenderingContext2D) => void,
) {
  const unit = Math.max(1, Math.min(1.6 * density, ctx.canvas.width / 720));
  const left = (ctx.canvas.width - width) / 2,
    top = (ctx.canvas.height - height) / 2;
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, width, height);
  ctx.clip();
  ctx.translate(left, top);
  lie?.(ctx);
  ctx.beginPath();
  const feet: Point[] = [];
  const rx = unit * (view ? 9 : 6),
    ry = rx * 0.44;
  // One player in question, picked or cited by the stop, is ringed.
  const ringed = following ?? cited;
  for (const spot of marks.length ? spots : []) {
    const p = contact(spot, view);
    if (p) feet.push([p[0] * width, p[1] * height]);
  }
  const target = ringed && contact(ringed, view);
  if (target) {
    const x = target[0] * width,
      y = target[1] * height;
    // A second outline distinguishes the selected contact without color.
    ctx.beginPath();
    for (const scale of [1, 1.65]) {
      ctx.moveTo(x + rx * scale, y);
      ctx.ellipse(x, y, rx * scale, ry * scale, 0, 0, Math.PI * 2);
    }
    ctx.strokeStyle = "black";
    ctx.lineWidth = unit * 4;
    ctx.stroke();
    ctx.strokeStyle = accent;
    ctx.lineWidth = unit * 2;
    ctx.stroke();
  }
  if (jersey && marks[0]) {
    // The citation is on the shirt. Leave the digits unobstructed and
    // avoid a numbered lesson pin that could be mistaken for the print.
    const p = project(marks[0], view);
    if (p) {
      const x = p[0] * width,
        y = p[1] * height;
      const radius = Math.max(10 * density, width * (view ? 0.055 : 0.009));
      const arm = Math.min(10 * density, radius * 0.55);
      ctx.beginPath();
      for (const dx of [-1, 1])
        for (const dy of [-1, 1]) {
          ctx.moveTo(x + dx * (radius - arm), y + dy * radius);
          ctx.lineTo(x + dx * radius, y + dy * radius);
          ctx.lineTo(x + dx * radius, y + dy * (radius - arm));
        }
      ctx.lineJoin = "round";
      ctx.strokeStyle = "black";
      ctx.lineWidth = density * 4;
      ctx.stroke();
      ctx.strokeStyle = accent;
      ctx.lineWidth = density * 2;
      ctx.stroke();
    }
  } else if (marks.length) {
    const radius = 11 * density;
    const pins = labels(
      marks,
      view,
      width,
      height,
      radius,
      feet,
      [rx + unit * 1.75, ry + unit * 1.75],
      net,
    );
    ctx.lineCap = "round";
    ctx.fillStyle = "black";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 ${12 * density}px ${font}`;
    for (const { at, label } of pins) {
      ctx.beginPath();
      ctx.moveTo(...at);
      ctx.lineTo(...label);
      ctx.strokeStyle = "black";
      ctx.lineWidth = density * 4;
      ctx.stroke();
      ctx.strokeStyle = accent;
      ctx.lineWidth = density * 2;
      ctx.stroke();
    }
    for (const {
      number,
      label: [x, y],
    } of pins) {
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = "black";
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "white";
      ctx.fillText(String(number), x, y + density * 0.5, 1.65 * radius);
    }
  } else if (ringed) {
    paintShirt(
      ctx,
      spots,
      view,
      width,
      height,
      density,
      font,
      accent,
      ringed,
      kits,
    );
  }
  ctx.restore();
  // Over every ring, path and shirt.
  if (dot) {
    const wide = width / density;
    paintPuckMark(
      ctx,
      {
        // In the letterbox of the whole panorama the picture starts inside
        // the canvas.
        at: [left + dot.at[0] * width, top + dot.at[1] * height],
        solid: dot.solid,
      },
      Math.min(9, Math.max(6, wide * 0.012)) * density,
      density,
    );
  }
}

type Frame = {
  video: HTMLVideoElement;
  source: string;
  local: number;
  pausedAt?: number;
  puckFocus?: number;
  seconds: number;
  tick: ReplayTick | null;
  plain: boolean;
  auto?: ReturnType<typeof advanceCamera>;
  priorPlay?: PlayCrop;
  play?: PlayCamera;
  priorChase?: Chased;
  chased?: Chased;
  preview?: Preview;
};

function available(
  { video, seconds, tick, source, plain }: Frame,
  lens?: Lens,
) {
  return (
    video.currentSrc === source &&
    replayFrameAllowed(video, seconds, plain ? undefined : lens, tick)
  );
}

// WebKit can fire loadeddata with HAVE_ENOUGH_DATA before the decoder has
// handed over its first pixels. Refresh only this paused frame on presentation.
export function onPresented(video: HTMLVideoElement, draw: () => void) {
  if (!video.paused || typeof video.requestVideoFrameCallback !== "function")
    return;
  const time = video.currentTime,
    source = video.currentSrc;
  let active = true;
  const id = video.requestVideoFrameCallback(() => {
    if (
      active &&
      video.paused &&
      !video.seeking &&
      video.currentTime === time &&
      video.currentSrc === source &&
      video.src === source
    )
      draw();
    active = false;
  });
  return () => {
    if (active) video.cancelVideoFrameCallback(id);
    active = false;
  };
}

// No timers or secondary video. Only a deck frame may replace the displayed
// pixels. Gestures, resizing and toggles redraw that same texture while paused.
export function mountSurface(
  base: HTMLCanvasElement,
  layer: HTMLCanvasElement,
  announce: (message: string) => void,
  present?: (choices?: TargetList) => void,
) {
  const ctx = layer.getContext("2d");
  if (!ctx) return;
  let settings: Settings = {};
  // Compile the projection while the movie loads. Waiting for the first
  // playing picture can consume several frames on a cold GPU.
  const prepareMesh = () => {
    try {
      return videoMesh(base);
    } catch {
      return null;
    }
  };
  let gpu = prepareMesh();
  let backing: HTMLCanvasElement | undefined;
  let current: Frame | undefined;
  // The decoder can move past a pause or a cue's exclusive end before the
  // film returns. Retain one approved exposure, never read a later playhead.
  let retained: VideoFrame | undefined;
  const release = () => {
    retained?.close();
    retained = undefined;
  };
  let requestedPuck: number | undefined;
  let cancelPresented: (() => void) | undefined;
  let view: Camera | null = null;
  let manual: Pose | undefined;
  let following: Selection | undefined;
  let opening = true;
  let pendingCrop: PlayCrop | undefined;
  let pendingChase: Chased | undefined;
  // A late chapter can carry one pending selection, never a video, decoded
  // picture or unvalidated overlay. A cancellation invalidates it immediately.
  let pending:
    | { track: Selection; seconds: number; spots: ReplaySpot[] }
    | undefined;
  let revision = 0;
  let shirts:
    | { frame: Frame; list?: JerseyList; readings: Map<number, ReplaySpot> }
    | undefined;
  const withdrawNumbers = () => {
    const active = shirts?.list;
    shirts = undefined;
    if (active) settings.onJerseys?.(undefined);
  };
  let offered:
    | { frame: Frame; width: number; targets: PanoTarget[] }
    | undefined;
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  let accent = "";
  let inks: Record<Piece["paint"], string> = {
    me: "",
    "me-edge": "",
    puck: "",
    "puck-edge": "",
    guess: "",
    tape: "",
    way: "",
  };
  let font = "sans-serif";
  let density = 1;
  let selected = false;
  let marked = false;
  const pointers = new Map<number, Point>();
  let gesture:
    | {
        start: Point;
        distance: number;
        view: Camera;
        dragging: boolean;
        hit?: Track | null;
      }
    | undefined;

  const cancel = () => {
    pointers.clear();
    gesture = undefined;
  };
  // Undefined means stopped. A selected mark can lose and regain a reading.
  let reported: number | null | undefined;
  let told: string | undefined;
  const tell = (next?: Pick<Selection, "spot" | "hidden">) => {
    const followed: Followed | undefined = next && {
      path: next.spot[0],
      print:
        !next.hidden && next.spot[7] === 2 && next.spot[14] != null
          ? printKey(next.spot[14], next.spot[8])
          : null,
    };
    const key = followed && `${followed.path}:${followed.print}`;
    if (told === key) return;
    told = key;
    settings.onFollowed?.(followed);
  };
  const follow = (next?: Selection, defer = false) => {
    pending = undefined;
    following = next;
    if (defer) return;
    tell(next);
    const jersey = !next
      ? undefined
      : !next.hidden && next.spot[7] === 2
        ? next.spot[14] != null
          ? printKey(next.spot[14], next.spot[8])
          : null
        : null;
    if (reported === jersey) return;
    const changed = (reported !== undefined) !== !!next;
    reported = jersey;
    announce(
      !next
        ? "Stopped following"
        : jersey != null
          ? `Following ${sightingLabel(jersey)}`
          : "Following mark",
    );
    if (changed) settings.onFollowChange?.(!!next);
  };
  const withdraw = () => {
    if (!offered) return;
    offered = undefined;
    present?.();
  };
  const clear = (join = false) => {
    if (current && !join) opening = false;
    const crop = join && current?.tick?.[4]?.length && current.play;
    pendingCrop = crop
      ? {
          u: crop.u,
          v: crop.v,
          zoom: crop.zoom,
          velocity: crop.velocity,
          seconds: crop.seconds,
        }
      : undefined;
    pendingChase = join ? current?.chased : undefined;
    const keep =
      join && current?.tick?.[4] && following?.spot.length === 15
        ? { track: following, seconds: current.seconds, spots: current.tick[4] }
        : undefined;
    withdraw();
    withdrawNumbers();
    settings.pause?.waits();
    cancel();
    follow();
    pending = keep;
    cancelPresented?.();
    cancelPresented = undefined;
    current?.video.removeEventListener("play", playback);
    current?.video.removeEventListener("pause", playback);
    release();
    current = undefined;
    view = null;
    gpu?.clear();
    settings.inset?.paint();
    if (backing) backing.width = 0;
    ctx.clearRect(0, 0, layer.width, layer.height);
    marked = false;
  };
  const paint = () => {
    if (!current) return;
    const { video, seconds, tick } = current;
    const { pano, overlay, puckPaths } = settings;
    const lens = current.plain ? undefined : settings.lens;
    if (!available(current, lens)) return clear();
    // The pause clock can be ahead of the last presented texture. Bind
    // choices to that first paused paint, never to a later clock change.
    if (video.paused) current.pausedAt ??= video.currentTime;
    else current.pausedAt = undefined;
    const marks = current.plain
      ? []
      : pausedMarks(settings.focus, seconds, video.paused);
    const net = settings.focus?.framing === "net";
    const jersey = settings.focus?.framing === "jersey" && marks.length === 1;
    if (marks.length) follow();
    view =
      lens && !pano && current.auto
        ? (following?.view ??
          pending?.track.view ??
          camera(lens, manual ?? current.auto.pose))
        : null;
    if (!video.paused) selected = false;
    const trail =
      lens &&
      puckPaths?.length &&
      tick?.[4]?.length &&
      !video.ended &&
      (!video.paused || current.pausedAt === video.currentTime)
        ? measuredPuck(puckPaths, seconds, observationUs(tick[4]))
        : undefined;
    const found =
      lens && !video.ended
        ? settings.recordPuck?.(seconds, !!reduced?.matches)
        : undefined;
    // Keep a measured puck in shot. Repaints of a paused frame must never
    // advance the crop.
    // The record says where they are, so this does not wait for the marks.
    if (view && settings.chase && !manual && !following && !pending)
      if (!marks.length)
        current.chased ??= stay(
          view,
          settings.chase,
          seconds,
          current.priorChase,
          !!reduced?.matches,
        );
    const chased = settings.chase && !marks.length ? current.chased : undefined;
    if (!following && !pending) {
      const here = view && chased && settings.chase?.at(seconds);
      const spot =
        here && nearest(tick?.[4] ?? [], here, stretchOf(view?.lens));
      tell(spot ? { spot } : undefined);
    }
    if (chased && view && !manual && !following && !pending) view = chased.view;
    else if (view && !manual && !following && !pending && tick) {
      if (selected && marks.length) {
        view = focusCamera(view, marks, settings.focus?.framing ?? "play");
      } else {
        const dot = trail?.at(-1);
        current.play ??= playCamera(
          view,
          tick,
          seconds,
          dot ? { x: dot[1], y: dot[2] } : undefined,
          current.priorPlay,
          current.preview,
          puckPaths,
          found?.at,
        );
        view = current.play.view;
      }
    }
    // A requested pause may reframe this picture, never the next one.
    // Leave the director's pose and any deliberate camera choice untouched.
    if (current.puckFocus !== undefined) {
      const spot = trail?.at(-1);
      if (
        spot &&
        view &&
        video.paused &&
        !manual &&
        !following &&
        !pending &&
        !chased &&
        !settings.focus &&
        Math.round(current.puckFocus * 1e6) === spot[0] &&
        Math.round(seconds * 1e6) === spot[0]
      )
        view = focusCamera(view, [{ x: spot[1], y: spot[2] }]) ?? view;
      else current.puckFocus = undefined;
    }
    const ratio = video.videoWidth / video.videoHeight / (16 / 9);
    const w = view ? 1 : Math.min(1, ratio),
      h = view ? 1 : Math.min(1, 1 / ratio);
    const width = w * layer.width,
      height = h * layer.height;
    // At a stop the player it is about is ringed, with the overlay off too.
    const about =
      !jersey && lens && video.paused && settings.cited !== undefined
        ? onlyPrint(tick?.[4] ?? [], settings.cited)
        : undefined;
    const spots =
      !jersey && lens ? (overlay ? tick?.[4] : about ? [about] : null) : null;
    // Only the film itself goes into the inset, before any marks. Keep
    // camera, chase and jersey readings live even with both pictures hidden.
    if (!settings.covered || settings.inset) {
      if (marked || !gpu) ctx.clearRect(0, 0, layer.width, layer.height);
      marked = false;
      if (gpu) gpu.draw(view, w, h);
      else if (backing) {
        if (view) drawPerspective(ctx, backing, view);
        else
          ctx.drawImage(
            backing,
            (layer.width - width) / 2,
            (layer.height - height) / 2,
            width,
            height,
          );
      }
      settings.inset?.paint(gpu ? base : layer);
    }
    if (!settings.covered) {
      const spot = found && project(found.at, view);
      const dot = found && spot ? { at: spot, solid: found.solid } : undefined;
      // Laid out for this very picture, so they stay put on the ice while the
      // camera moves over it.
      const { trails } = settings;
      const at = (place: XY): Point | null => {
        const mark = trails?.film(place);
        if (!mark) return null;
        const p: Point | null = view
          ? view.project(mark.x, mark.y)
          : share(mark.x, mark.y);
        return p && [p[0] * width, p[1] * height];
      };
      const fine: Fine = (x, y, [ax, ay]) => {
        const [a, b] = [at([x, y]), at([x + ax, y + ay])];
        const long = a && b && Math.hypot(b[0] - a[0], b[1] - a[1]);
        return long ? density / long : 0;
      };
      const laid = trails && lens && !video.ended;
      const pause = laid ? settings.pause : undefined;
      const lines: Piece[] = laid
        ? [
            ...trails.laid.lay({
              at: seconds,
              shown: trails.shown,
              still: !!reduced?.matches,
              fine,
            }),
            ...(pause?.lay(fine) ?? []),
          ]
        : [];
      const [wide, high] = [layer.clientWidth, layer.clientHeight];
      const scale = density || 1;
      // The end of the film has no lines, and nobody to press.
      if (!pause) settings.pause?.seen();
      pause?.seen((place) => {
        const spot = at(place);
        return (
          spot && [
            (wide - width / scale) / 2 + spot[0] / scale,
            (high - height / scale) / 2 + spot[1] / scale,
          ]
        );
      }, layer.getBoundingClientRect());
      marked = !!spots?.length || !!marks.length || !!dot || !!lines.length;
      if (marked)
        observations(
          ctx,
          spots ?? [],
          marks,
          view,
          width,
          height,
          accent,
          font,
          density,
          net,
          jersey,
          following?.hidden ? undefined : following?.spot,
          about,
          settings.kits,
          dot,
          lines.length ? (ctx) => paintShapes(ctx, lines, at, inks) : undefined,
        );
    }
    const paused =
      settings.onViewChange &&
      video.paused &&
      !video.ended &&
      !settings.focus?.marks.length;
    if (paused && settings.onJerseys && lens && spots?.length) {
      if (shirts?.frame !== current) {
        const readings = new Map<number, ReplaySpot>();
        for (const [number, target] of jerseyTargets(lens, spots, seconds))
          readings.set(number, [...target.spot]);
        const numbers = Array.from(readings.keys()).sort((a, b) => a - b);
        const list = numbers.length
          ? { numbers, revision: ++revision }
          : undefined;
        const previous = shirts?.list;
        shirts = { frame: current, list, readings };
        if (list || previous) settings.onJerseys(list);
      }
    } else withdrawNumbers();
    if (present && paused && pano && lens && spots?.length) {
      const displayed = width / density;
      if (offered?.frame === current && offered.width === displayed) return;
      const targets = panoTargets(lens, spots, displayed, seconds);
      offered = { frame: current, width: displayed, targets };
      present(targets.length ? { revision: ++revision, targets } : undefined);
    } else withdraw();
  };
  function playback() {
    if (!current) return;
    if (pending && !beforeSample(current.video, current.tick)) follow();
    if (
      current.video.ended &&
      (!following ||
        following.spot.length === 12 ||
        (!following.spot[13] &&
          !following.search &&
          following.pinned === undefined))
    )
      follow();
    else if (
      !settings.focus &&
      !settings.puckPaths?.length &&
      !settings.recordPuck &&
      !settings.trails &&
      !settings.chase &&
      !((settings.pano || settings.onJerseys) && settings.overlay)
    )
      return;
    paint();
  }
  const upload = () => {
    if (!current) return;
    const { video } = current;
    if (!available(current, settings.lens)) return clear();
    if (settings.covered && !settings.inset) {
      release();
      // Pin the decoder's frame without copying its pixels to the GPU.
      // Other engines keep the usual texture, still without painting.
      if (typeof VideoFrame === "function") {
        try {
          retained = new VideoFrame(video);
        } catch {}
        if (retained) return paint();
      }
    }
    const source = retained ?? video;
    try {
      try {
        if (gpu && !gpu.upload(source)) {
          gpu.dispose();
          gpu = null;
        }
      } catch {
        gpu?.dispose();
        gpu = null;
      }
      if (!gpu) {
        backing ??= document.createElement("canvas");
        if (backing.width !== video.videoWidth)
          backing.width = video.videoWidth;
        if (backing.height !== video.videoHeight)
          backing.height = video.videoHeight;
        const raw = backing.getContext("2d", { alpha: false });
        if (!raw) return clear();
        raw.drawImage(source, 0, 0);
      }
      paint();
    } catch {
      clear();
    } finally {
      release();
    }
  };
  const frame = (
    video: HTMLVideoElement,
    seconds: number,
    tick: ReplayTick | null,
    plain = false,
    join = false,
    skipped?: ReplayTick[],
    preview?: Preview,
  ) => {
    cancelPresented?.();
    if (plain && manual) {
      manual = undefined;
      settings.onManualChange?.(false);
    }
    const previous =
      current?.video === video && current.source === video.currentSrc
        ? current
        : undefined;
    const waiting = beforeSample(video, tick);
    const bridge =
      (previous
        ? pending &&
          seconds >= previous.seconds &&
          (waiting || beforeSample(video, previous.tick))
        : join) &&
      !plain &&
      !settings.pano &&
      settings.overlay &&
      !settings.focus?.marks.length;
    const held = bridge ? pending : undefined;
    pending = undefined;
    if (!previous) cancel();
    // The same sample from a map read again: a number was put right. Whoever
    // is followed stays on their path, with the number it has now.
    if (
      previous?.tick &&
      tick &&
      previous.tick !== tick &&
      sameExposure(previous.seconds, seconds)
    ) {
      previous.tick = tick;
      const spot = tick[4]?.find((s) => s[0] === following?.spot[0]);
      if (following && spot) {
        const { jersey, print, pinned, ...kept } = following;
        following = { ...kept, ...startTrack(spot) };
      }
    }
    const prior = previous ?? (bridge ? current : undefined);
    const start = held?.seconds ?? prior?.seconds;
    const before = held?.spots ?? prior?.tick?.[4];
    const active = held?.track ?? following;
    let resumed: Selection | undefined;
    if (
      waiting &&
      bridge &&
      active?.spot.length === 15 &&
      (active.spot[13] || active.search || active.pinned !== undefined) &&
      before &&
      start !== undefined &&
      seconds > start
    ) {
      // Show the new camera without a marker. The first measured picture
      // must still pass every skipped sample and the reciprocal link check.
      if (following && !following.hidden)
        follow({ ...following, hidden: true });
      pending = { track: active, seconds: start, spots: before };
    } else if (active || gesture?.hit) {
      const elapsed = start === undefined ? -1 : seconds - start;
      const displayStep = elapsed / ((skipped?.length ?? 0) + 1);
      const next = (
        selected: Track,
        camera: Camera | null,
        pressing = false,
      ): Track | null => {
        const spots = tick?.[4];
        if (
          !camera ||
          !before ||
          !spots ||
          plain ||
          !(elapsed >= 0 && Number.isFinite(elapsed)) ||
          (bridge && elapsed <= 0) ||
          (skipped?.length ?? 0) > 3 ||
          ((bridge || skipped?.length) && selected.spot.length !== 15)
        )
          return null;
        const measured =
          selected.spot.length === 15 ? observationUs(spots) : undefined;
        if (measured !== undefined) {
          const age = Math.round(seconds * 1e6) - measured;
          if (age < 0 || age > maxObservationSeconds * 1e6) return null;
        }
        // Check the complete measured path, even if the decoder omitted
        // some pictures. Only the last, actually displayed tick is drawn.
        let point = selected;
        let row = before;
        for (const sample of skipped ?? []) {
          if (!sample[4]) return null;
          const update = continueSkater(
            point,
            row,
            sample[4],
            camera,
            layer.width / density,
            observationStep(row, sample[4], displayStep),
          );
          if (!update || (pressing && update.hidden)) return null;
          // Skipped readings can contradict a selection. They cannot become
          // a jersey the viewer deliberately chose on screen.
          point = { ...update, print: selected.print };
          row = sample[4];
        }
        return continueSkater(
          point,
          row,
          spots,
          camera,
          layer.width / density,
          selected.spot.length === 15
            ? observationStep(row, spots, displayStep)
            : displayStep,
        );
      };
      // A press cannot acquire a new skater after a cut or disappearance.
      if (gesture?.hit) {
        const updated = next(gesture.hit, view, true);
        gesture.hit = updated?.hidden ? null : updated;
      }
      if (active) {
        const track = active.search ? null : next(active, active.view);
        const moving =
          preview && tick && !reduced?.matches && (!video.paused || join);
        // The measurement chain already passed. Limit the camera motion
        // for a late picture independently of the observation clock.
        const nextFollow =
          track && replayFrameAllowed(video, seconds, settings.lens, tick)
            ? followCamera(
                active.view,
                track,
                active.since,
                seconds,
                Math.min(displayStep, maxObservationSeconds),
                active.velocity,
                moving && !track.hidden && !skipped?.length
                  ? preview(tick, 1)
                  : undefined,
              )
            : undefined;
        const spots = tick?.[4];
        const measured = spots && observationUs(spots);
        const guide = (next: Selection) =>
          moving &&
          typeof measured === "number" &&
          start !== undefined &&
          elapsed > 0 &&
          (next.hidden || active.hidden || active.approaching)
            ? gapCamera(
                active,
                next,
                start,
                seconds,
                tick,
                preview,
                !!skipped?.length,
              )
            : next;
        if (nextFollow) {
          follow(guide({ ...nextFollow, pinned: active.pinned }), !!held);
        } else if (
          settings.onJerseyPick &&
          settings.overlay &&
          !settings.pano &&
          settings.lens &&
          !settings.focus?.marks.length &&
          active.spot.length === 15 &&
          !plain &&
          (previous || bridge) &&
          elapsed >= 0 &&
          (!bridge || elapsed > 0) &&
          spots &&
          typeof measured === "number" &&
          Math.round(seconds * 1e6) >= measured &&
          Math.round(seconds * 1e6) - measured <= maxObservationSeconds * 1e6 &&
          !skipped?.some((row) => !row[4]) &&
          replayFrameAllowed(video, seconds, settings.lens, tick)
        ) {
          const result = guide(
            lookForJersey(active, spots, measured, seconds, !!skipped?.length),
          );
          if (!result.search) resumed = result;
          follow(result, !!held || !!resumed);
        } else follow(undefined, !!held);
      }
    }
    // Only the first playback of an explicit skating example may start
    // Follow. A seek, camera choice or Stop must always win.
    if (opening) {
      const route = settings.opening;
      const spots = tick?.[4];
      if (
        !route ||
        active ||
        gesture ||
        manual ||
        plain ||
        settings.pano ||
        !settings.overlay ||
        !settings.onJerseyPick ||
        !settings.lens ||
        settings.focus ||
        seconds < route.at ||
        seconds > Math.min(route.end, route.at + 1 + maxObservationSeconds) ||
        !replayFrameAllowed(video, seconds, settings.lens, tick)
      )
        opening = false;
      else if (spots) {
        const target = routeTarget(
          route,
          settings.lens,
          spots,
          observationUs(spots),
          seconds,
        );
        if (target) {
          opening = false;
          resumed = { ...target, pinned: target.print };
          follow(resumed, true);
        }
      }
    }
    if (current?.video !== video) {
      current?.video.removeEventListener("play", playback);
      current?.video.removeEventListener("pause", playback);
      video.addEventListener("play", playback);
      video.addEventListener("pause", playback);
    }
    // A blank map row, even one missed by the decoder, ends the trail.
    // A fresh seek can use its own authorized path without playback history.
    const cut =
      (current &&
        ((!previous && !join) ||
          current.plain ||
          !current.tick?.[4]?.length)) ||
      skipped?.some((sample) => !sample[4]?.length);
    current = {
      video,
      seconds,
      tick,
      plain,
      puckFocus:
        previous && sameExposure(previous.seconds, seconds)
          ? previous.puckFocus
          : requestedPuck,
      priorPlay: cut
        ? undefined
        : join
          ? (current?.play ?? pendingCrop)
          : previous?.play,
      priorChase:
        previous?.chased ??
        (join ? (current?.chased ?? pendingChase) : undefined),
      preview,
      auto: tick
        ? advanceCamera(
            tick,
            seconds,
            !video.paused ? previous?.auto : undefined,
          )
        : undefined,
      source: video.currentSrc,
      local: video.currentTime,
    };
    pendingCrop = undefined;
    pendingChase = undefined;
    requestedPuck = undefined;
    upload();
    // A deferred handoff is visible only after both layers drew successfully.
    if ((held || resumed) && current && !pending) follow(following);
    if (resumed && current && following === resumed)
      settings.onJerseyPick?.(resumed.pinned, resumed.spot[0]);
    if (current) cancelPresented = onPresented(video, upload);
    return current && gpu && !settings.covered ? base : undefined;
  };
  const recover = () => {
    if (retained && current && available(current, settings.lens)) return;
    if (current && current.video.currentTime === current.local) upload();
    else clear();
  };
  const lost = (event: Event) => {
    event.preventDefault();
    gpu = null;
    recover();
  };
  const restored = () => {
    gpu = prepareMesh();
    if (backing) backing.width = 0;
    backing = undefined;
    ctx.clearRect(0, 0, layer.width, layer.height);
    recover();
  };
  base.addEventListener("webglcontextlost", lost);
  base.addEventListener("webglcontextrestored", restored);
  // Keep the tracking coordinates at full scale. When only the small
  // picture needs the projection, draw just that many pixels.
  const fitFilm = () => {
    if (settings.covered && !settings.inset) return;
    const width =
      settings.covered && settings.inset
        ? 16 * Math.ceil(settings.inset.width / 16)
        : layer.width;
    if (base.width === width) return;
    base.width = width;
    base.height = (width * 9) / 16;
  };
  const resize = () => {
    const displayed = Math.min(base.clientWidth, (base.clientHeight * 16) / 9);
    if (!displayed) return withdraw();
    const pixels = Math.min(
      1920,
      displayed * Math.min(2, window.devicePixelRatio),
    );
    const width = 16 * Math.max(1, Math.round(pixels / 16));
    // A remount can reuse both canvas buffers. Their CSS scale is still new.
    density = width / displayed;
    if (width !== layer.width) {
      layer.width = width;
      layer.height = (width * 9) / 16;
    }
    fitFilm();
    paint();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(base);
  resize();

  const choose = (pose?: Pose) => {
    const wasManual = !!manual;
    if (pose && (!view || !settings.lens)) return;
    opening = false;
    follow();
    manual =
      pose && settings.lens ? camera(settings.lens, pose)?.pose : undefined;
    paint();
    if (!!manual !== wasManual) settings.onManualChange?.(!!manual);
  };
  const zoom = (direction: 1 | -1) => {
    if (view) choose(view.reframe(center, center, 1.25 ** direction));
  };
  const reset = () => {
    cancel();
    if (current) {
      // Selecting the same path again resets the camera before the seek.
      current.puckFocus = undefined;
      requestedPuck = settings.puckFocus;
    }
    choose();
  };
  const hit = (point?: Point) => {
    if (!settings.overlay || !view || !current || settings.focus?.marks.length)
      return;
    const spot = pickSkater(
      view,
      current.tick?.[4] ?? [],
      layer.width / density,
      point,
    );
    if (!spot) return spot;
    return spot === following?.spot ? following : startTrack(spot);
  };
  // Tie time jumps to the deliberate selection only. Losing a reading
  // during playback must not change the list or pick another skater.
  const selectHistory = ({ spot, side, print }: Track) => {
    const number = spot[14];
    // A tap can span a change of sample. Keep the observed pair when its
    // color fades, and never combine separately observed color and digits.
    const key = print ?? (validColor(side) ? undefined : (number ?? undefined));
    const unique =
      key !== undefined &&
      current?.tick?.[4]?.every(
        (s) =>
          s === spot ||
          (number == null ? s[14] !== printNumber(key) : !samePrint(s, spot)),
      );
    if (unique && following && key !== undefined && validColor(printColor(key)))
      following.pinned = key;
    settings.onJerseyPick?.(unique ? key : undefined, spot[0]);
  };
  const select = (track: Track) => {
    if (!view || !current) return;
    if (!available(current, settings.lens)) return clear();
    if (settings.onPress) return settings.onPress(track.spot);
    if (track.spot === following?.spot) return reset();
    const { seconds, video } = current;
    const next = followCamera(
      view,
      track,
      seconds,
      seconds,
      video.paused || reduced?.matches ? undefined : 0,
    );
    if (!next) return announce("Mark outside camera range");
    if (manual) {
      manual = undefined;
      settings.onManualChange?.(false);
    }
    follow(next);
    selectHistory(next);
    paint();
  };
  const point = (event: PointerEvent): Point => {
    const rect = layer.getBoundingClientRect();
    const width = Math.min(rect.width, (rect.height * 16) / 9);
    return [
      0.5 + (event.clientX - rect.left - rect.width / 2) / width,
      0.5 + ((event.clientY - rect.top - rect.height / 2) * 16) / (9 * width),
    ];
  };
  const position = () => {
    const [a, b] = pointers.values();
    if (!a || !b) return { start: a ?? center, distance: 0 };
    const start: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    return {
      start,
      distance: Math.hypot(a[0] - b[0], ((a[1] - b[1]) * 9) / 16),
    };
  };
  const handoff = (target: Follow) => {
    if (
      !current ||
      !settings.onViewChange ||
      !settings.overlay ||
      settings.focus?.marks.length ||
      !current.video.paused ||
      current.video.ended
    )
      return false;
    if (!available(current, settings.lens)) {
      clear();
      return false;
    }
    if (current.video.currentTime !== current.pausedAt) {
      // WebKit's paused clock can move on with no new picture to draw. The
      // choices are stale then, but the picture is not: keep it on screen.
      withdraw();
      withdrawNumbers();
      return false;
    }
    if (settings.onPress) {
      settings.onPress(target.spot);
      return true;
    }
    // Commit the selected contact from this exact exposure with its camera.
    cancel();
    settings.onViewChange("auto");
    settings = { ...settings, pano: false };
    if (manual) {
      manual = undefined;
      settings.onManualChange?.(false);
    }
    // Reframing the very same observation must retain even tentative vetoes.
    if (following?.spot === target.spot)
      follow({ ...following, view: target.view });
    else follow(target);
    selectHistory(following ?? target);
    paint();
    return true;
  };
  return {
    frame,
    clear,
    reset,
    zoom,
    held: () => manual,
    shown: () => (current && available(current, settings.lens) ? view : null),
    hold: (pose: Pose) => {
      // The first picture may not be drawn yet: `choose` would refuse it.
      if (!settings.lens) return;
      opening = false;
      manual = camera(settings.lens, pose)?.pose;
      settings.onManualChange?.(!!manual);
      paint();
    },
    selectPano(target: PanoTarget) {
      return !!(
        current &&
        current === offered?.frame &&
        offered.targets.includes(target) &&
        settings.pano &&
        handoff(target.follow)
      );
    },
    selectJersey(list: JerseyList, number: number, priorLocal?: number) {
      if (
        !current ||
        current !== shirts?.frame ||
        !list ||
        shirts.list !== list ||
        !settings.lens ||
        !settings.onJerseys ||
        !list.numbers.includes(number)
      )
        return false;
      // Recheck the live picture when the native picker closes. A reused
      // number is not a ticket to a later frame or a different selection.
      const target = jerseyTargets(
        settings.lens,
        current.tick?.[4] ?? [],
        current.seconds,
      ).get(number);
      const original = shirts.readings.get(number);
      return (
        !!target &&
        !!original &&
        original.every((v, i) => v === target.spot[i]) &&
        // A history jump can seek to a different skater. Reused digits or
        // a different track require an explicit choice on the new picture.
        (priorLocal === undefined ||
          (target.spot[0] === priorLocal && validColor(target.spot[8]))) &&
        handoff(target)
      );
    },
    configure(next: Settings) {
      const insetChanged = settings.inset !== next.inset;
      if (insetChanged) settings.inset?.paint();
      const reveal =
        (settings.covered && !next.covered) ||
        (next.inset && (insetChanged || settings.covered !== next.covered));
      const puckChanged = next.puckFocus !== settings.puckFocus;
      if (puckChanged) {
        // A synchronous seek may already have presented the requested frame.
        if (current) current.puckFocus = next.puckFocus;
        requestedPuck =
          current &&
          next.puckFocus !== undefined &&
          sameExposure(current.seconds, next.puckFocus)
            ? undefined
            : next.puckFocus;
      }
      const pathsChanged = next.puckPaths !== settings.puckPaths;
      if (pathsChanged || next.pano !== settings.pano) pendingCrop = undefined;
      if (current && pathsChanged) {
        // Late puck data must still pass the edge check on this picture,
        // but should not reset an in-flight move. Recompose paused shots
        // immediately and discard the old crop on withdrawal.
        current.priorPlay =
          next.puckPaths && !current.video.paused ? current.play : undefined;
        current.play = undefined;
      }
      const lineChanged =
        puckChanged ||
        next.recordPuck !== settings.recordPuck ||
        next.trails !== settings.trails ||
        next.pause !== settings.pause ||
        next.chase !== settings.chase ||
        pathsChanged;
      const somebody =
        next.chase?.key !== settings.chase?.key ? next.chase : undefined;
      if (current && next.chase?.key !== settings.chase?.key) {
        // From the picture on screen, unless it stands still.
        current.priorChase =
          next.chase && view && !current.video.paused
            ? { view, seconds: current.seconds - 1 / 30, seen: current.seconds }
            : undefined;
        current.chased = undefined;
      }
      const selectionChanged =
        !!settings.onViewChange !== !!next.onViewChange ||
        !!settings.onJerseys !== !!next.onJerseys;
      const focusChanged =
        settings.focus?.seconds !== next.focus?.seconds ||
        settings.focus?.framing !== next.focus?.framing ||
        settings.focus?.marks.length !== next.focus?.marks.length ||
        settings.focus?.marks.some(
          ({ x, y }, i) =>
            x !== next.focus?.marks[i]?.x || y !== next.focus?.marks[i]?.y,
        );
      const changed =
        focusChanged ||
        next.pano !== settings.pano ||
        next.overlay !== settings.overlay;
      const dyed = next.kits !== settings.kits;
      const newLens =
        settings.lens?.some((v, i) => v !== next.lens?.[i]) ||
        settings.lens?.length !== next.lens?.length;
      if (changed || selectionChanged || newLens) withdrawNumbers();
      if (current && (changed || newLens || !next.opening)) opening = false;
      // What stood there is not to stand there again when the pause comes back.
      if (!next.pause) settings.pause?.seen();
      settings = next;
      if (reveal) fitFilm();
      if (changed) {
        cancel();
        follow();
      }
      if (focusChanged) selected = !!next.focus;
      if (newLens) {
        clear();
        if (manual) reset();
      }
      if (somebody) {
        opening = false;
        follow();
        if (manual) {
          manual = undefined;
          settings.onManualChange?.(false);
        }
      }
      if (changed || selectionChanged || lineChanged || dyed) {
        if (
          next.overlay ||
          next.focus ||
          next.puckPaths?.length ||
          next.recordPuck ||
          next.trails ||
          next.chase
        ) {
          const style = getComputedStyle(layer);
          accent = style.color;
          if (next.trails) {
            const [me = "", ice = "", white = ""] = [
              "--hone",
              "--film-ice",
              "--film-ink",
            ].map((name) => style.getPropertyValue(name).trim());
            inks = {
              me,
              "me-edge": ice,
              puck: ice,
              "puck-edge": white,
              guess: ice,
              tape: white,
              way: ice,
            };
          }
          font = style.fontFamily;
        }
      } else if (!reveal) return;
      if (reveal && retained) upload();
      else paint();
    },
    key(key: string, repeat = false) {
      if (!view) return false;
      switch (key) {
        case "f":
        case "F": {
          if (!settings.overlay || settings.focus?.marks.length) return false;
          if (repeat) return true;
          if (following) reset();
          else {
            const target = hit();
            if (target) select(target);
            else announce("No clear mark near center");
          }
          break;
        }
        case "ArrowLeft":
          choose(view.reframe([0.36, 0.5], center));
          break;
        case "ArrowRight":
          choose(view.reframe([0.64, 0.5], center));
          break;
        case "ArrowUp":
          choose(view.reframe([0.5, 0.36], center));
          break;
        case "ArrowDown":
          choose(view.reframe([0.5, 0.64], center));
          break;
        case "+":
        case "=":
          zoom(1);
          break;
        case "-":
          zoom(-1);
          break;
        case "Home":
          reset();
          break;
        default:
          return false;
      }
      return true;
    },
    down(event: PointerEvent) {
      if (!view || event.button !== 0 || pointers.size >= 2) return;
      const start = point(event);
      if (!start.every((n) => n >= 0 && n <= 1)) return;
      pointers.set(event.pointerId, start);
      gesture = {
        ...position(),
        view,
        dragging: pointers.size > 1,
        hit: pointers.size === 1 ? hit(start) : undefined,
      };
      return true;
    },
    move(event: PointerEvent) {
      if (!gesture || !pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, point(event));
      const { start, distance } = position();
      const [x, y] = gesture.start;
      // At the play's own framing one finger belongs to the page.
      if (event.pointerType === "touch" && pointers.size === 1 && !manual) {
        if (
          Math.hypot(
            (start[0] - gesture.start[0]) * layer.clientWidth,
            (start[1] - gesture.start[1]) * layer.clientHeight,
          ) >= 4
        ) {
          gesture.dragging = true;
          gesture.hit = undefined;
        }
        return;
      }
      if (
        !gesture.dragging &&
        Math.hypot(
          (start[0] - x) * layer.clientWidth,
          (start[1] - y) * layer.clientHeight,
        ) < 4
      )
        return;
      gesture.dragging = true;
      gesture.hit = undefined;
      choose(
        gesture.view.reframe(
          gesture.start,
          start,
          gesture.distance ? Math.max(0.1, distance / gesture.distance) : 1,
        ),
      );
    },
    up(event: PointerEvent) {
      if (!gesture || !pointers.delete(event.pointerId)) return;
      if (event.type === "pointerup" && !gesture.dragging) {
        // A finger's tap never moves a picture the viewer has not taken hold of.
        if (settings.pause?.hits(event)) {
          // The press itself is answered where the click arrives.
        } else if (
          gesture.hit === undefined &&
          (event.pointerType !== "touch" || manual)
        )
          choose(gesture.view.reframe(gesture.start, center));
        else if (gesture.hit && hit(point(event))?.spot === gesture.hit.spot)
          select(gesture.hit);
      }
      gesture =
        pointers.size && view
          ? { ...position(), view, dragging: true }
          : undefined;
    },
    dispose() {
      observer.disconnect();
      base.removeEventListener("webglcontextlost", lost);
      base.removeEventListener("webglcontextrestored", restored);
      clear();
      gpu?.dispose();
    },
  };
}

export function ReplaySurface({
  ref,
  covered,
  inset,
  lens,
  pano,
  overlay,
  opening,
  puckPaths,
  puckFocus,
  recordPuck,
  trails,
  pause,
  chase,
  focus,
  kits,
  onManualChange,
  onFollowChange,
  onFollowed,
  onViewChange,
  onJerseys,
  onJerseyPick,
  onPress,
  className,
  still,
}: Props) {
  const base = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLCanvasElement>(null);
  const [status, announce] = useState("");
  const [held, setHeld] = useState(false);
  const manualChange = useCallback(
    (manual: boolean) => {
      setHeld(manual);
      onManualChange?.(manual);
    },
    [onManualChange],
  );
  const [choices, present] = useState<TargetList>();
  const pan = useRef<HTMLButtonElement>(null);
  const handoff = useRef(false);
  const surface = useRef<ReturnType<typeof mountSurface>>(undefined);
  useLayoutEffect(() => {
    if (base.current && layer.current)
      surface.current = mountSurface(
        base.current,
        layer.current,
        announce,
        present,
      );
    return () => {
      surface.current?.dispose();
      surface.current = undefined;
    };
  }, []);
  useLayoutEffect(() => {
    surface.current?.configure({
      covered,
      inset,
      lens,
      pano,
      overlay,
      opening,
      puckPaths,
      puckFocus,
      recordPuck,
      trails,
      pause,
      chase,
      focus,
      kits,
      onManualChange: manualChange,
      onFollowChange,
      onFollowed,
      onViewChange,
      onJerseys,
      onJerseyPick,
      onPress,
    });
    if (handoff.current && !pano) pan.current?.focus({ preventScroll: true });
    handoff.current = false;
  }, [
    covered,
    inset,
    lens,
    pano,
    overlay,
    opening,
    puckPaths,
    puckFocus,
    recordPuck,
    trails,
    pause,
    chase,
    focus,
    kits,
    manualChange,
    onFollowChange,
    onFollowed,
    onViewChange,
    onJerseys,
    onJerseyPick,
    onPress,
  ]);
  useImperativeHandle(
    ref,
    () => ({
      frame: (...args) => surface.current?.frame(...args),
      clear: (join) => surface.current?.clear(join),
      selectJersey: (list, number, priorLocal, focusCamera = true) => {
        if (!surface.current?.selectJersey(list, number, priorLocal))
          return false;
        if (!focusCamera) return true;
        if (pan.current) pan.current.focus({ preventScroll: true });
        else handoff.current = true;
        return true;
      },
      zoom: (direction) => surface.current?.zoom(direction),
      reset: () => surface.current?.reset(),
      held: () => surface.current?.held?.(),
      shown: () => surface.current?.shown?.() ?? null,
      hold: (pose) => surface.current?.hold?.(pose),
    }),
    [],
  );
  // WebKit would pan the page with two fingers unless the move is refused.
  const attach = useCallback((button: HTMLButtonElement | null) => {
    pan.current = button;
    const pinch = (event: TouchEvent) => {
      if (event.touches.length > 1) event.preventDefault();
    };
    button?.addEventListener("touchmove", pinch, { passive: false });
    return () => {
      button?.removeEventListener("touchmove", pinch);
      pan.current = null;
    };
  }, []);
  const canFollow = overlay && !focus?.marks.length;
  return (
    <div
      className={["hone-replay-surface", className].filter(Boolean).join(" ")}
    >
      {styles && (
        <link rel="stylesheet" href={styles} precedence="hone-replay-surface" />
      )}
      <canvas ref={base} width={16} height={9} aria-label="Game video" />
      <canvas ref={layer} width={16} height={9} inert />
      <span className="sr-only" role="status">
        {status}
      </span>
      {choices && lens && pano && canFollow && onViewChange && !pause && (
        <div className="hone-pano-targets">
          {choices.targets.map((target, i) => (
            <IconButton
              key={`${choices.revision}-${target.follow.spot[0]}`}
              label={`Follow ${target.follow.spot[14] != null ? sightingLabel(printKey(target.follow.spot[14], target.follow.spot[8])) : "skater"} ${i + 1} of ${choices.targets.length} in Auto`}
              variant="quiet"
              style={{
                left: `calc(50% + ${target.x - targetSize / 2}px)`,
                top: `calc(50% + ${target.y - aboveSkates}px)`,
                width: targetSize,
                height: targetSize,
              }}
              onClick={() => {
                handoff.current = surface.current?.selectPano(target) === true;
              }}
            >
              <ZoomIn size={16} aria-hidden />
            </IconButton>
          ))}
        </div>
      )}
      {lens && !pano && !still && (
        <button
          ref={attach}
          data-held={held || undefined}
          type="button"
          aria-label="Pan and zoom video"
          aria-keyshortcuts={`ArrowLeft ArrowRight ArrowUp ArrowDown + - Home${canFollow ? " F" : ""}`}
          aria-description={
            canFollow
              ? "F starts or stops following the mark nearest the center."
              : undefined
          }
          onKeyDown={(e) => {
            if (
              !e.ctrlKey &&
              !e.metaKey &&
              !e.altKey &&
              surface.current?.key(e.key, e.repeat)
            ) {
              e.stopPropagation();
              e.preventDefault();
            }
          }}
          onClick={(e) => {
            if (e.detail === 0) surface.current?.zoom(1);
          }}
          onPointerDown={(e) => {
            if (surface.current?.down(e.nativeEvent))
              e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => surface.current?.move(e.nativeEvent)}
          onPointerUp={(e) => surface.current?.up(e.nativeEvent)}
          onPointerCancel={(e) => surface.current?.up(e.nativeEvent)}
          onLostPointerCapture={(e) => surface.current?.up(e.nativeEvent)}
        />
      )}
    </div>
  );
}
