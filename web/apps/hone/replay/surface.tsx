import { ZoomIn } from "lucide-react";
import {
  type Ref,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { IconButton } from "../../../../packages/ui/src";
import type {
  ReplayLens,
  ReplaySpot,
  ReplayTick,
} from "../../../../src/team/coaching/replay-format";
import { progressiveSource } from "./deck";
import {
  aboveSkates,
  continueSkater,
  type Follow,
  followCamera,
  type PanoTarget,
  panoTargets,
  pickSkater,
  startTrack,
  type Track,
  targetSize,
} from "./follow";
import {
  advanceCamera,
  type Camera,
  camera,
  drawPerspective,
  focusCamera,
  type Mark,
  onPano,
  type Point,
  type Pose,
  videoMesh,
} from "./lens";
import styles from "./surface.css?url";

export type ReplaySurfaceHandle = {
  frame(
    video: HTMLVideoElement,
    seconds: number,
    tick: ReplayTick | null,
    plain?: boolean,
  ): void;
  clear(): void;
  zoom(direction: 1 | -1): void;
  reset(): void;
};

export type ReplayFocus = {
  seconds: number;
  marks: readonly Mark[];
  framing?: "net";
};
type Settings = {
  lens?: ReplayLens;
  pano?: boolean;
  overlay?: boolean;
  focus?: ReplayFocus;
  onManualChange?: (manual: boolean) => void;
  onFollowChange?: (following: boolean) => void;
  onViewChange?: (view: "auto") => void;
};
type TargetList = { revision: number; targets: PanoTarget[] };
type Props = Settings & {
  ref?: Ref<ReplaySurfaceHandle>;
  className?: string;
};

const center: Point = [0.5, 0.5];

export function replayFrameAllowed(
  video: HTMLVideoElement,
  seconds: number,
  lens: ReplayLens | undefined,
  tick: ReplayTick | null,
) {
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
    (!lens || (!!tick && video.videoWidth === video.videoHeight * 2))
  );
}

// Both the letterbox and the perspective projection use the same UV space.
// Only mark a measured contact. Never extrapolate between ticks or show IDs.
function project({ x, y }: Mark, view: Camera | null): Point | null {
  if (!onPano({ x, y })) return null;
  const p: Point | null = view
    ? view.project(x, y)
    : [(x + 0.5) / 3840, (y + 0.5) / 1920];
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
    Math.abs(focus.seconds - seconds) <=
      1 / 24 + Number.EPSILON * Math.max(1, Math.abs(seconds))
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
  following?: ReplaySpot,
) {
  const unit = Math.max(1, Math.min(1.6 * density, ctx.canvas.width / 720));
  const left = (ctx.canvas.width - width) / 2,
    top = (ctx.canvas.height - height) / 2;
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, width, height);
  ctx.clip();
  ctx.translate(left, top);
  ctx.beginPath();
  const feet: Point[] = [];
  const rx = unit * (view ? 9 : 6),
    ry = rx * 0.44;
  for (const spot of spots) {
    if (spot === following) continue;
    const p = contact(spot, view);
    if (!p) continue;
    const x = p[0] * width,
      y = p[1] * height;
    if (marks.length) feet.push([x, y]);
    ctx.moveTo(x + rx, y);
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  }
  ctx.strokeStyle = "black";
  ctx.lineWidth = unit * 3.5;
  ctx.stroke();
  ctx.strokeStyle = following ? "white" : accent;
  ctx.lineWidth = unit * 1.8;
  ctx.stroke();
  const target = following && contact(following, view);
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
  if (marks.length) {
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
  }
  ctx.restore();
}

type Frame = {
  video: HTMLVideoElement;
  source: string;
  local: number;
  seconds: number;
  tick: ReplayTick | null;
  plain: boolean;
  auto?: ReturnType<typeof advanceCamera>;
};

function available(
  { video, seconds, tick, source, plain }: Frame,
  lens?: ReplayLens,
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
  let gpu: ReturnType<typeof videoMesh> | undefined;
  let backing: HTMLCanvasElement | undefined;
  let current: Frame | undefined;
  let cancelPresented: (() => void) | undefined;
  let view: Camera | null = null;
  let manual: Pose | undefined;
  let following: Follow | undefined;
  let revision = 0;
  let offered:
    | { frame: Frame; width: number; targets: PanoTarget[] }
    | undefined;
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  let accent = "";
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
  const follow = (next?: Follow) => {
    const changed = !!following !== !!next;
    following = next;
    if (changed) {
      announce(next ? "Following mark" : "Stopped following");
      settings.onFollowChange?.(!!next);
    }
  };
  const withdraw = () => {
    if (!offered) return;
    offered = undefined;
    present?.();
  };
  const clear = () => {
    withdraw();
    cancel();
    follow();
    cancelPresented?.();
    cancelPresented = undefined;
    current?.video.removeEventListener("play", playback);
    current?.video.removeEventListener("pause", playback);
    current = undefined;
    view = null;
    gpu?.clear();
    if (backing) backing.width = 0;
    ctx.clearRect(0, 0, layer.width, layer.height);
    marked = false;
  };
  const paint = () => {
    if (!current) return;
    const { video, seconds, tick } = current;
    const { pano, overlay } = settings;
    const lens = current.plain ? undefined : settings.lens;
    if (!available(current, lens)) return clear();
    const marks = current.plain
      ? []
      : pausedMarks(settings.focus, seconds, video.paused);
    const net = settings.focus?.framing === "net";
    if (marks.length) follow();
    view =
      lens && !pano && current.auto
        ? (following?.view ?? camera(lens, manual ?? current.auto.pose))
        : null;
    if (!video.paused) selected = false;
    if (view && !manual && selected && marks.length)
      view = focusCamera(view, marks, net);
    const ratio = video.videoWidth / video.videoHeight / (16 / 9);
    const w = view ? 1 : Math.min(1, ratio),
      h = view ? 1 : Math.min(1, 1 / ratio);
    const width = w * layer.width,
      height = h * layer.height;
    if (marked || !gpu) ctx.clearRect(0, 0, layer.width, layer.height);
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
    const spots = overlay && lens ? tick?.[4] : null;
    marked = !!spots?.length || !!marks.length;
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
        following?.spot,
      );
    if (
      present &&
      settings.onViewChange &&
      pano &&
      lens &&
      spots?.length &&
      video.paused &&
      !video.ended &&
      !settings.focus?.marks.length
    ) {
      const displayed = width / density;
      if (offered?.frame === current && offered.width === displayed) return;
      const targets = panoTargets(lens, spots, displayed, seconds);
      offered = { frame: current, width: displayed, targets };
      present(targets.length ? { revision: ++revision, targets } : undefined);
    } else withdraw();
  };
  function playback() {
    if (!current) return;
    if (current.video.ended) follow();
    else if (!settings.focus && !(settings.pano && settings.overlay)) return;
    paint();
  }
  const upload = () => {
    if (!current) return;
    const { video } = current;
    if (!available(current, settings.lens)) return clear();
    try {
      try {
        if (gpu === undefined) gpu = videoMesh(base);
        if (gpu && !gpu.upload(video)) {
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
        raw.drawImage(video, 0, 0);
      }
      paint();
    } catch {
      clear();
    }
  };
  const frame = (
    video: HTMLVideoElement,
    seconds: number,
    tick: ReplayTick | null,
    plain = false,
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
    if (!previous) {
      cancel();
      follow();
    } else if (following || gesture?.hit) {
      const elapsed = seconds - previous.seconds;
      const before = previous.tick?.[4],
        spots = tick?.[4];
      const next = (track: Track) =>
        before && spots && view
          ? continueSkater(
              track,
              before,
              spots,
              view,
              layer.width / density,
              elapsed,
            )
          : null;
      // If a track is lost while a finger is down, never pick its replacement.
      if (gesture?.hit) gesture.hit = next(gesture.hit);
      if (following) {
        const track = next(following);
        follow(
          track
            ? followCamera(
                following.view,
                track,
                following.since,
                seconds,
                elapsed,
              )
            : undefined,
        );
      }
    }
    if (current?.video !== video) {
      current?.video.removeEventListener("play", playback);
      current?.video.removeEventListener("pause", playback);
      video.addEventListener("play", playback);
      video.addEventListener("pause", playback);
    }
    current = {
      video,
      seconds,
      tick,
      plain,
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
    upload();
    if (current) cancelPresented = onPresented(video, upload);
  };
  const recover = () => {
    if (current && current.video.currentTime === current.local) upload();
    else clear();
  };
  const lost = (event: Event) => {
    event.preventDefault();
    gpu = null;
    recover();
  };
  const restored = () => {
    gpu = undefined;
    if (backing) backing.width = 0;
    backing = undefined;
    ctx.clearRect(0, 0, layer.width, layer.height);
    recover();
  };
  base.addEventListener("webglcontextlost", lost);
  base.addEventListener("webglcontextrestored", restored);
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
    if (width !== base.width) {
      base.width = layer.width = width;
      base.height = layer.height = (width * 9) / 16;
    }
    paint();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(base);
  resize();

  const choose = (pose?: Pose) => {
    const wasManual = !!manual;
    if (pose && (!view || !settings.lens)) return;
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
  const select = (track: Track) => {
    if (!view || !current) return;
    if (!available(current, settings.lens)) return clear();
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
  return {
    frame,
    clear,
    reset,
    zoom,
    selectPano(target: PanoTarget) {
      if (
        !current ||
        current !== offered?.frame ||
        !offered.targets.includes(target) ||
        !settings.onViewChange ||
        !settings.pano ||
        !settings.overlay ||
        !current.video.paused ||
        current.video.ended
      )
        return false;
      if (!available(current, settings.lens)) {
        clear();
        return false;
      }
      // Commit the camera and selected contact together. React will mirror
      // the mode without interpreting the handoff as a manual camera change.
      settings.onViewChange("auto");
      settings = { ...settings, pano: false };
      if (manual) {
        manual = undefined;
        settings.onManualChange?.(false);
      }
      follow(target.follow);
      paint();
      return true;
    },
    configure(next: Settings) {
      const selectionChanged = !!settings.onViewChange !== !!next.onViewChange;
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
      const newLens =
        settings.lens?.some((v, i) => v !== next.lens?.[i]) ||
        !!next.lens !== !!settings.lens;
      settings = next;
      if (changed) {
        cancel();
        follow();
      }
      if (focusChanged) selected = !!next.focus;
      if (newLens) {
        clear();
        if (manual) reset();
      }
      if (changed || selectionChanged) {
        if (next.overlay || next.focus) {
          const style = getComputedStyle(layer);
          accent = style.color;
          font = style.fontFamily;
        }
        paint();
      }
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
        if (gesture.hit === undefined)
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
  lens,
  pano,
  overlay,
  focus,
  onManualChange,
  onFollowChange,
  onViewChange,
  className,
}: Props) {
  const base = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLCanvasElement>(null);
  const [status, announce] = useState("");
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
      lens,
      pano,
      overlay,
      focus,
      onManualChange,
      onFollowChange,
      onViewChange,
    });
    if (handoff.current && !pano) pan.current?.focus({ preventScroll: true });
    handoff.current = false;
  }, [
    lens,
    pano,
    overlay,
    focus,
    onManualChange,
    onFollowChange,
    onViewChange,
  ]);
  useImperativeHandle(
    ref,
    () => ({
      frame: (...args) => surface.current?.frame(...args),
      clear: () => surface.current?.clear(),
      zoom: (direction) => surface.current?.zoom(direction),
      reset: () => surface.current?.reset(),
    }),
    [],
  );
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
      {choices && lens && pano && canFollow && onViewChange && (
        <div className="hone-pano-targets">
          {choices.targets.map((target, i) => (
            <IconButton
              key={`${choices.revision}-${target.follow.spot[0]}`}
              label={`Follow skater ${i + 1} of ${choices.targets.length} in Auto`}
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
      {lens && !pano && (
        <button
          ref={pan}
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
