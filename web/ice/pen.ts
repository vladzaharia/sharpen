import type { Spot } from "../apps/hone/rig/demo/board";
import type { Rink } from "../apps/hone/rig/rink";

// Intercept strokes before the host starts a player drag. Store ink in sheet
// space so orbiting to ice level keeps a coach's line on the same patch of ice.
export function pen(
  layer: HTMLElement,
  rink: Rink,
  project: (x: number, y: number) => Spot | null,
  freeze: (on: boolean) => void,
  invalidate: () => void,
) {
  const stage = layer.parentElement as HTMLElement;
  const ancestor = stage.parentElement as HTMLElement;
  const runs: Spot[][] = [];
  let drawing = false;
  let current: number | null = null;
  let last: Spot | null = null;
  const end = () => {
    if (current === null) return;
    if (layer.hasPointerCapture(current)) layer.releasePointerCapture(current);
    current = null;
    last = null;
    freeze(false);
  };
  function active(on: boolean) {
    drawing = on;
    if (!drawing) end();
    stage.dataset.pen = String(drawing);
  }
  function handle(event: PointerEvent) {
    if (
      !drawing ||
      layer.hidden ||
      !(event.target instanceof Node) ||
      !layer.contains(event.target)
    )
      return;
    if (event.target instanceof Element && event.target.closest("button"))
      return;
    event.stopPropagation();
    event.preventDefault();
    if (
      event.type === "pointerdown" &&
      current === null &&
      event.button === 0
    ) {
      current = event.pointerId;
      layer.setPointerCapture(current);
      freeze(true);
    }
    if (event.pointerId !== current) return;
    if (event.type === "pointercancel" || event.type === "lostpointercapture") {
      end();
      return;
    }
    const box = layer.getBoundingClientRect();
    const spot = project(event.clientX - box.left, event.clientY - box.top);
    if (
      spot &&
      spot.x >= 0 &&
      spot.x <= rink.length &&
      spot.y >= 0 &&
      spot.y <= rink.width
    ) {
      if (!last) {
        if (runs.length >= 64) runs.shift();
        runs.push([spot]);
        last = spot;
      } else if (Math.hypot(last.x - spot.x, last.y - spot.y) > 0.075) {
        const line = runs.at(-1);
        if (line && line.length < 1024) line.push(spot);
        last = spot;
      }
      invalidate();
    } else last = null;
    if (event.type === "pointerup") end();
  }
  const events = [
    "pointerdown",
    "pointermove",
    "pointerup",
    "pointercancel",
    "lostpointercapture",
  ] as const;
  for (const event of events) ancestor.addEventListener(event, handle, true);
  return {
    active,
    get drawing() {
      return drawing;
    },
    runs,
    undo() {
      end();
      runs.pop();
      invalidate();
    },
    clear() {
      end();
      runs.length = 0;
    },
    dispose() {
      end();
      delete stage.dataset.pen;
      for (const event of events)
        ancestor.removeEventListener(event, handle, true);
    },
  };
}
