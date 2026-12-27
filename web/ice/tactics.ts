import { type Advice, hasStick } from "../apps/hone/rig/coach";
import type { Stance } from "../apps/hone/rig/pose";
import type { Rink } from "../apps/hone/rig/rink";
import { button, menu, press } from "./choices";
import { pen } from "./pen";
import type { viewer } from "./viewer";

export function tactics(
  layer: HTMLElement,
  rink: Rink,
  cameras: ReturnType<typeof viewer>,
  pause: () => void,
  restore: () => void,
  invalidate: () => void,
) {
  const ink = pen(layer, rink, cameras.toRink, cameras.drag, invalidate);
  const panel = document.createElement("div");
  panel.className = "rig-extra";
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", "Coaching tools");
  panel.hidden = true;
  let advice: Advice = {};
  let changed = false;
  function resetPose() {
    advice = {};
    rotation.value = "none";
    knee.value = "none";
    gaze.value = "none";
    press(blade, false);
    compare.value = "both";
  }
  function drawing(on: boolean) {
    if (on) pause();
    ink.active(on);
    press(draw, on);
  }
  function clear() {
    resetPose();
    drawing(false);
    ink.clear();
  }
  function set(open: boolean) {
    panel.hidden = !open;
    coach.setAttribute("aria-expanded", String(open));
    press(coach, open);
    if (!open) clear();
    invalidate();
  }
  function edit(change: Advice) {
    pause();
    Object.assign(advice, change);
    invalidate();
  }
  const coach = button("Coach", () => set(!!panel.hidden));
  coach.setAttribute("aria-expanded", "false");
  press(coach, false);
  const routes = menu(
    "Routes",
    {
      route: "Route",
      trail: "Last 4s",
      future: "Next 2s",
      pass: "Open passes",
      off: "No routes",
    },
    (v) => {
      if (v === "pass") pause();
      invalidate();
    },
  );
  const rotation = menu(
    "Coach turn",
    {
      none: "Turn",
      l45: "Turn −45°",
      l20: "Turn −20°",
      l10: "Turn −10°",
      r10: "Turn +10°",
      r20: "Turn +20°",
      r45: "Turn +45°",
    },
    (v) =>
      edit({
        turn: v === "none" ? 0 : Number(v.slice(1)) * (v[0] === "l" ? -1 : 1),
      }),
  );
  const knee = menu(
    "Lower hips",
    {
      none: "Hip height",
      b2: "Lower 2 in",
      b4: "Lower 4 in",
      b6: "Lower 6 in",
    },
    (v) => edit({ bend: v === "none" ? 0 : Number(v.slice(1)) }),
  );
  const gaze = menu(
    "Head turn",
    {
      none: "Head",
      left: "Look left",
      ahead: "Look ahead",
      right: "Look right",
    },
    (v) =>
      edit({
        gaze:
          v === "none"
            ? undefined
            : v === "left"
              ? 55
              : v === "right"
                ? -55
                : 0,
      }),
  );
  const blade = button("Blade down", () => {
    edit({ blade: !advice.blade });
    press(blade, !!advice.blade);
  });
  const compare = menu(
    "Compare",
    {
      both: "Both",
      actual: "Played",
      guide: "Coached",
    },
    invalidate,
  );
  const draw = button("Draw", () => drawing(!ink.drawing));
  const undo = button("Undo", () => ink.undo());
  const reset = button("Clear", () => {
    clear();
    restore();
    invalidate();
  });
  press(draw, false);
  press(blade, false);
  for (const tool of [
    routes,
    draw,
    undo,
    rotation,
    knee,
    gaze,
    blade,
    compare,
    reset,
  ])
    panel.appendChild(tool);
  let prior = "",
    priorTime = -1;
  function adjust(
    t: number,
    id: string,
    playing: boolean,
    moved: boolean,
    trial = false,
  ) {
    if (!trial && (priorTime !== t || playing)) {
      if (changed || ink.drawing || ink.runs.length) clear();
    } else if (prior !== id) resetPose();
    priorTime = t;
    prior = id;
    changed =
      moved ||
      !!(
        advice.turn ||
        advice.bend ||
        advice.blade ||
        advice.gaze !== undefined
      );
    undo.disabled = !ink.runs.length;
    reset.disabled = undo.disabled && !changed && !ink.drawing;
    compare.disabled = !changed;
    if (!changed) compare.value = "both";
  }
  function allow(s?: Stance, chosen = false) {
    rotation.disabled = !s;
    gaze.disabled = knee.disabled = !s;
    blade.disabled = !s || !hasStick(s);
    routes.disabled = !chosen;
  }
  return {
    coach,
    panel,
    set,
    allow,
    adjust,
    drawing,
    get route() {
      return routes.value;
    },
    get mode() {
      return compare.value;
    },
    get open() {
      return !panel.hidden;
    },
    get strokes() {
      return ink.runs;
    },
    get advice() {
      return advice;
    },
    get changes() {
      return !!(
        advice.turn ||
        advice.bend ||
        advice.blade ||
        advice.gaze !== undefined
      );
    },
    hide() {
      clear();
    },
    dispose() {
      ink.dispose();
    },
  };
}
