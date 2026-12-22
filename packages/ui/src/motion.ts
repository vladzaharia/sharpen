import {
  createContext,
  type RefObject,
  useContext,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import {
  durations,
  eases,
  type SpringName,
  type Volume,
  volumes,
} from "./tokens.js";

/** Shared with tokens-old.css. Controls keep their final layout throughout. */
export const MOTION = {
  enterMs: 180,
  popMs: 220,
  receiptMs: 160,
  countMs: 240,
  iceMs: 360,
  ease: "cubic-bezier(.2,.8,.2,1)",
} as const;

// Keep every reading at full contrast. Ease each leg separately so the
// contact frame lands at its authored offset, even on a short animation.
const FRAMES = {
  enter: [{ scale: "0.18 1" }, { scale: "1 1" }],
  pop: [
    { scale: 0.88, easing: MOTION.ease },
    { scale: 1.025, offset: 0.55, easing: "ease-in-out" },
    { scale: 1 },
  ],
  receipt: [{ translate: "0 -3px" }, { translate: "0 0" }],
  count: [
    { translate: "0 min(.16em, 4px)", scale: "1 .86", easing: MOTION.ease },
    { translate: "0 -1px", scale: "1 1", offset: 0.6, easing: "ease-in-out" },
    { translate: "0 0", scale: "1 1" },
  ],
  ice: [
    { color: "color-mix(in srgb, var(--accent) 28%, var(--ice))" },
    { color: "var(--markings)" },
  ],
} satisfies Record<string, Keyframe[]>;
type Change = Exclude<keyof typeof FRAMES, "enter">;
type MotionWindow = Pick<Window, "matchMedia">;
type MotionElement = Partial<
  Pick<Element, "animate" | "matches" | "querySelector">
>;
const controls =
  "button, input, textarea, select, a[href], summary, [tabindex], [contenteditable=true], [role=button], [role=switch], [role=tab], [role=radio]";

const preference = (
  win: MotionWindow | undefined = typeof window === "undefined"
    ? undefined
    : window,
) => win?.matchMedia?.("(prefers-reduced-motion: reduce)");

export function prefersReducedMotion(win?: MotionWindow): boolean {
  return preference(win)?.matches ?? false;
}

/** A changed value is already present. The animation is always disposable,
 * including when the user's preference changes while it is running. */
export function play(
  element: MotionElement,
  kind: Change,
  win?: MotionWindow,
): Animation | null {
  const media = preference(win);
  if (media?.matches || !element.animate) return null;
  if (element.matches?.(controls) || element.querySelector?.(controls))
    return null;
  const animation = element.animate(FRAMES[kind], {
    duration: MOTION[`${kind}Ms`],
    easing: kind === "count" || kind === "pop" ? "linear" : MOTION.ease,
  });
  return interruptible(animation, media);
}

function interruptible(
  animation: Animation,
  media: MediaQueryList | undefined,
) {
  if (animation && media?.addEventListener) {
    const cancel = () => animation.cancel();
    const release = () => media.removeEventListener("change", cancel);
    media.addEventListener("change", cancel);
    animation.addEventListener("cancel", release, { once: true });
    animation.addEventListener("finish", release, { once: true });
  }
  return animation;
}

/** Both the app bar and game stage chooser remount between destinations.
 * Keep only their active positions for the lifetime of this workspace. */
export type ActiveRules = Partial<Record<"page" | "step", string>>;
export const RuleHistory = createContext<RefObject<ActiveRules> | null>(null);

export function useActiveRule(
  bar: RefObject<HTMLElement | null>,
  kind: keyof ActiveRules,
) {
  const history = useContext(RuleHistory);
  const active = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    const root = bar.current;
    if (!root || !history) return;
    const selected =
      root.querySelector<HTMLElement>(
        `[aria-current="${kind}"], [data-active]`,
      ) ?? root.querySelector<HTMLElement>('[data-status="active"]');
    if (!selected) return;
    const key =
      kind === "step"
        ? selected.dataset.step
        : `${root.getAttribute("aria-label")}:${Array.from(root.children).indexOf(selected)}`;
    const previous = history.current[kind];
    history.current[kind] = key;
    if (!previous || previous === key) return;
    active.current?.cancel();
    const media = preference();
    // Some engines silently discard pseudoElement. Verify the target
    // before playing so an unsupported engine can never scale a button.
    if (
      media?.matches ||
      typeof Animation === "undefined" ||
      typeof KeyframeEffect === "undefined" ||
      !("pseudoElement" in KeyframeEffect.prototype)
    )
      return;
    const effect = new KeyframeEffect(selected, FRAMES.enter, {
      pseudoElement: "::before",
      duration: MOTION.enterMs,
      easing: MOTION.ease,
    });
    if (effect.pseudoElement !== "::before") return;
    const animation = new Animation(effect);
    active.current = interruptible(animation, media);
    animation.play();
  });
  useLayoutEffect(() => () => active.current?.cancel(), []);
}

/** Attach to the changing detail, never the row, action or focus target. */
export function useChangeMotion<T extends Element>(
  value: string | number | undefined,
  kind: Change,
) {
  const ref = useRef<T>(null);
  const previous = useRef(value);
  useLayoutEffect(() => {
    const changed = previous.current !== value;
    previous.current = value;
    if (!changed || value === undefined || !ref.current) return;
    const animation = play(ref.current, kind);
    return () => animation?.cancel();
  }, [value, kind]);
  return ref;
}

const rolling = new WeakMap<object, Animation>();

/** Roll in the real count in place. Never show invented intermediate values
 * or wait for a timer before the correct count reaches assistive technology. */
export function countRoll(
  element: { textContent: string | null } & MotionElement,
  to: number,
  from = 0,
  win?: MotionWindow,
): () => void {
  rolling.get(element)?.cancel();
  rolling.delete(element);
  element.textContent = String(to);
  if (from === to) return () => {};
  const animation = play(element, "count", win);
  if (!animation) return () => {};
  rolling.set(element, animation);
  return () => {
    animation.cancel();
    if (rolling.get(element) === animation) rolling.delete(element);
  };
}

export type Motion = {
  /** Resolves at the end, and also when something else took over. */
  finished: Promise<void>;
  /** Goes to the end at once. */
  stop(): void;
};
export type MoveOptions = {
  from?: Keyframe;
  ms?: number;
  spring?: SpringName;
  delay?: number;
};

const bezier = (curve: readonly number[]) =>
  `cubic-bezier(${curve.join(", ")})`;
const arrive = bezier(eases.ease);
const depart = bezier(eases["ease-exit"]);
/** Each spring's own time to rest. */
const rests: Record<SpringName, number> = {
  settle: durations.reorder,
  hop: durations.enter,
  digit: durations.digits,
  pop: durations.enter,
};

/** The volume an element stands in. */
export function volumeOf(element: Element): Volume {
  const name = element.closest("[data-volume]")?.getAttribute("data-volume") as
    | Volume
    | null
    | undefined;
  return name && name in volumes ? name : "loud";
}

/** Nobody would see it: motion is reduced or the page is in the background,
 * where a browser may hold every animation back until the person returns. */
export const unseen = () => prefersReducedMotion() || document.hidden;

const live = new Set<() => void>();
let watched: MediaQueryList | undefined;
const settle = () => {
  if (unseen()) for (const end of [...live]) end();
};
/** Calls `end` when motion is switched off or the page is hidden. */
export function whileSeen(end: () => void): () => void {
  if (!live.size) {
    watched = preference();
    watched?.addEventListener("change", settle);
    document.addEventListener("visibilitychange", settle);
  }
  live.add(end);
  return () => {
    if (!live.delete(end) || live.size) return;
    watched?.removeEventListener("change", settle);
    document.removeEventListener("visibilitychange", settle);
  };
}

type Run = Motion & {
  names: string[];
  over: boolean;
  /** Lets go of the element, which falls back to its own style. */
  cancel(): void;
};
const runs = new WeakMap<Element, Run>();
const still: Motion = { finished: Promise.resolve(), stop() {} };

const NONE: Record<string, string> = {
  translate: "0px",
  scale: "1",
  rotate: "0deg",
  transform: "matrix(1, 0, 0, 1, 0, 0)",
};
/** Computed values, in the middle of an animation too. */
function look(element: Element, names: string[]): Record<string, string> {
  const style = getComputedStyle(element);
  return Object.fromEntries(
    names.map((name) => {
      const value = style.getPropertyValue(
        name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`),
      );
      return [name, value === "none" ? (NONE[name] ?? value) : value];
    }),
  );
}

function run(
  element: Element,
  frames: Keyframe[],
  timing: { duration: number; easing: string; delay?: number },
  { names, away = false }: { names: string[]; away?: boolean },
): Run {
  const animation = element.animate(frames, { ...timing, fill: "both" });
  let done = () => {};
  const finished = new Promise<void>((resolve) => {
    done = resolve;
  });
  // What is under a finger waits for it, or the press would let go beside
  // the control it began on.
  const go = () => {
    window.removeEventListener("pointerup", go, true);
    window.removeEventListener("pointercancel", go, true);
    // The click follows the pointer in the same task.
    setTimeout(() => {
      if (!self.over) animation.play();
    });
  };
  const hold = () => {
    animation.pause();
    window.addEventListener("pointerup", go, true);
    window.addEventListener("pointercancel", go, true);
  };
  const end = () => {
    if (self.over) return;
    self.over = true;
    unwatch();
    element.removeEventListener("pointerdown", hold);
    window.removeEventListener("pointerup", go, true);
    window.removeEventListener("pointercancel", go, true);
    // What has left stays out until its owner removes it or moves it again.
    if (!away) self.cancel();
    done();
  };
  const stop = () => {
    if (self.over) return;
    animation.finish();
    end();
  };
  const self: Run = {
    names,
    over: false,
    finished,
    stop,
    cancel() {
      if (runs.get(element) === self) runs.delete(element);
      animation.cancel();
      end();
    },
  };
  const unwatch = whileSeen(stop);
  element.addEventListener("pointerdown", hold);
  animation.finished.then(end, end);
  runs.set(element, self);
  if (unseen()) stop();
  return self;
}

/** Moves an element to `to`, or through several keyframes, from `from` or from
 * where it is seen now. The element's own style is its final state: a move
 * that ends there lets go, one that ends elsewhere has left and stays out. */
export function move(
  element: Element,
  to: Keyframe | Keyframe[],
  { from, ms, spring, delay = 0 }: MoveOptions = {},
): Motion {
  const steps = Array.isArray(to) ? to : [to];
  const last = steps.at(-1);
  if (!last) return still;
  const before = runs.get(element);
  const names = Object.keys(last).filter(
    (name) => !["offset", "easing", "composite"].includes(name),
  );
  const running = before && !before.over;
  const seen =
    before || !from
      ? look(element, [
          ...new Set([...names, "opacity", ...(before?.names ?? [])]),
        ])
      : null;
  before?.cancel();

  const own = look(element, names);
  const probe = element.animate([last, last], { duration: 1, fill: "both" });
  probe.finish();
  const end = look(element, names);
  probe.cancel();
  const away = names.some((name) => own[name] !== end[name]);

  if (volumeOf(element) === "calm" && (away || from || running)) {
    const opacity = away || running ? (seen?.opacity ?? 1) : 0;
    return run(
      element,
      [{ opacity }, away ? { opacity: 0 } : {}],
      {
        duration: durations.fade,
        easing: "linear",
        delay: Math.min(delay, durations.fade),
      },
      { names: ["opacity"], away },
    );
  }
  const start: Keyframe = {
    ...(running || !from ? seen : from),
    ...(from?.easing && { easing: from.easing }),
  };
  const easing =
    (spring &&
      getComputedStyle(element)
        .getPropertyValue(`--spring-${spring}`)
        .trim()) ||
    (away ? depart : arrive);
  const duration =
    ms ??
    (spring ? rests[spring] : away ? durations.layerOut : durations.layerIn);
  return run(
    element,
    [start, ...steps],
    { duration, easing, delay },
    { names: Object.keys(start).filter((name) => name !== "easing"), away },
  );
}

function together(motions: Motion[]): Motion {
  return motions.length
    ? {
        finished: Promise.all(motions.map((motion) => motion.finished)).then(
          () => {},
        ),
        stop() {
          for (const motion of motions) motion.stop();
        },
      }
    : still;
}

const inView = ({ top, right, bottom, left }: DOMRect) =>
  bottom > 0 && right > 0 && top < innerHeight && left < innerWidth;

/** Lets `change` put the elements in new places, then moves each there from
 * where it was seen. `change` has to be done when it returns: in React, wrap
 * the state in `flushSync`. */
export function flip(
  elements: Iterable<Element>,
  change: () => void,
  { ms, spring = "settle", delay = 0 }: Omit<MoveOptions, "from"> = {},
): Motion {
  const all = [...elements];
  if (unseen()) {
    change();
    return still;
  }
  const before = all.map((element) => {
    const now = runs.get(element);
    return {
      place: element.getBoundingClientRect(),
      // A fade that is under way goes on.
      rest: now && !now.over ? look(element, now.names) : {},
    };
  });
  change();
  for (const element of all) runs.get(element)?.cancel();
  const after = all.map((element) => element.getBoundingClientRect());
  return together(
    all.flatMap((element, index) => {
      const was = before[index];
      const is = after[index];
      if (!was || !is || !element.isConnected) return [];
      const x = was.place.left - is.left;
      const y = was.place.top - is.top;
      if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) return [];
      if (!inView(was.place) && !inView(is)) return [];
      const calm = volumeOf(element) === "calm";
      const start = { ...was.rest, translate: `${x}px ${y}px` };
      return run(
        element,
        [start, {}],
        {
          duration: calm ? durations.fade : (ms ?? rests[spring]),
          easing:
            getComputedStyle(element)
              .getPropertyValue(`--spring-${spring}`)
              .trim() || arrive,
          delay: calm ? 0 : delay,
        },
        { names: Object.keys(start) },
      );
    }),
  );
}

/** Takes an element that moves into the hand. Returns how far from its own
 * place it was seen, in pixels. */
export function grab(element: Element): { x: number; y: number } {
  const before = runs.get(element);
  if (!before) return { x: 0, y: 0 };
  const was = element.getBoundingClientRect();
  before.cancel();
  const is = element.getBoundingClientRect();
  return { x: was.left - is.left, y: was.top - is.top };
}

function subscribe(listener: () => void) {
  const media = preference();
  media?.addEventListener("change", listener);
  const volume = new MutationObserver(listener);
  volume.observe(document.documentElement, {
    attributeFilter: ["data-volume"],
  });
  return () => {
    media?.removeEventListener("change", listener);
    volume.disconnect();
  };
}
const pageVolume = () => volumeOf(document.documentElement);

/** Whether to stand still, and how strongly the page speaks. Server output and
 * the first hydration pass are identical and still. */
export function useMotion(): { still: boolean; volume: Volume } {
  return {
    still: useSyncExternalStore(subscribe, prefersReducedMotion, () => true),
    volume: useSyncExternalStore(subscribe, pageVolume, () => "loud"),
  };
}
