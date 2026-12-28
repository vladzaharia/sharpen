import { fingers, step } from "../../apps/hone/replay/world/move";
import { available, type IceFrame } from "../frame";
import { type LessonStage, openLesson } from "../stage";
import { marks } from "./marks";
import { type Lesson, prepare } from "./scene";

// Several drill panes can remain mounted. Only the one that requested 3D
// most recently keeps a stage. The others immediately regain their diagram.
let leave: (() => void) | undefined;

export type Drawing = { draw(): void; reset(): void };

type Host = {
  canvas: HTMLCanvasElement;
  ink: HTMLCanvasElement;
  button: HTMLButtonElement;
  signal: AbortSignal;
  read(): { lesson: Lesson; percent: number; guides: boolean };
  play(): void;
  ready(): void;
  turned(): void;
  fail(): void;
};

export async function attach(host: Host): Promise<Drawing | undefined> {
  const { signal, button, canvas, ink, fail } = host;
  if (signal.aborted) return;
  const overlay = ink.getContext("2d");
  if (!overlay) {
    fail();
    return;
  }
  const context = overlay;
  let source = host.read().lesson;
  let lesson = prepare(source);
  leave?.();
  leave = fail;
  let observer: ResizeObserver | undefined;
  let stage: LessonStage | undefined;
  let paint: ReturnType<typeof marks> | undefined;
  let width = 0;
  let height = 0;
  let area: IceFrame | undefined;
  let shown = false;
  let lastTime = -1;
  let lastGuide = false;
  signal.addEventListener(
    "abort",
    () => {
      if (leave === fail) leave = undefined;
      observer?.disconnect();
      stage?.dispose();
    },
    { once: true },
  );

  function draw(force = false) {
    if (!stage || !paint || signal.aborted || !width || !height) return;
    try {
      const { percent, guides, lesson: next } = host.read();
      if (
        !force &&
        source === next &&
        percent === lastTime &&
        guides === lastGuide
      )
        return;
      lastTime = percent;
      lastGuide = guides;
      // The two halves have one framing. Keep the same context and camera
      // while changing the actors' routes or a drill's assigned sweaters.
      if (source !== next) {
        source = next;
        lesson = prepare(source);
        paint = marks(context, stage, lesson);
      }
      const frame = lesson.frame(percent);
      stage.draw(frame);
      paint(frame, percent, guides, width, height, area);
      if (!shown) {
        shown = true;
        host.ready();
      }
    } catch {
      fail();
    }
  }

  stage = await openLesson(
    canvas,
    {
      anchors: lesson.anchors,
      bearing: lesson.bearing,
      cut: !lesson.answer,
      fail,
      invalidate: () => draw(true),
    },
    signal,
  );
  if (signal.aborted) {
    stage.dispose();
    return;
  }
  paint = marks(context, stage, lesson);
  const guide =
    canvas.parentElement?.querySelector<HTMLElement>(".ice-view__area");
  const resize = () => {
    if (signal.aborted) return;
    const space = available(guide ?? null);
    const next =
      space &&
      (space.w !== canvas.clientWidth || space.h !== canvas.clientHeight)
        ? space
        : undefined;
    if (
      width === canvas.clientWidth &&
      height === canvas.clientHeight &&
      area?.x === next?.x &&
      area?.y === next?.y &&
      area?.w === next?.w &&
      area?.h === next?.h
    )
      return;
    area = next;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    const scale = Math.min(devicePixelRatio, 2);
    ink.width = Math.round(width * scale);
    ink.height = Math.round(height * scale);
    context.setTransform(scale, 0, 0, scale, 0, 0);
    stage?.resize(width, height, area);
    draw(true);
  };
  observer = new ResizeObserver(resize);
  observer.observe(canvas);
  if (guide) observer.observe(guide);

  const orbit = (x: number, y: number) => {
    stage?.orbit(x, y);
    host.turned();
    draw(true);
  };
  const zoom = (by: number) => {
    stage?.zoom(by);
    host.turned();
    draw(true);
  };
  const hand = fingers({ pan: orbit, zoom, tap: host.play, drag: orbit });
  button.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button !== 0) return;
      button.setPointerCapture(e.pointerId);
      hand.down(e.pointerId, e.clientX, e.clientY);
    },
    { signal },
  );
  button.addEventListener(
    "pointermove",
    (e) => hand.move(e.pointerId, e.clientX, e.clientY),
    { signal },
  );
  button.addEventListener("pointerup", (e) => hand.up(e.pointerId), { signal });
  for (const name of ["pointercancel", "lostpointercapture"] as const) {
    button.addEventListener(name, (e) => hand.cancel(e.pointerId), { signal });
  }
  button.addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      zoom(Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.002));
    },
    { passive: false, signal },
  );
  button.addEventListener(
    "keydown",
    (e) => {
      if (e.altKey || e.metaKey || e.ctrlKey) return;
      const by = step(e.key, e.shiftKey);
      if (by) orbit(by[0] * 12, by[1] * 12);
      else if (e.key === "=" || e.key === "+") zoom(1.2);
      else if (e.key === "-") zoom(1 / 1.2);
      else if (e.key !== " " && e.key !== "Enter") return;
      else {
        e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    },
    { signal },
  );

  resize();
  return {
    draw,
    reset() {
      stage?.reset();
      draw(true);
    },
  };
}
