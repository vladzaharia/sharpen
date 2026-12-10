import "./css/motion.css";

/** Durations in ms and the one easing. The CSS in css/motion.css uses the same values. */
export const MOTION = {
  enterMs: 200,
  popMs: 220,
  receiptMs: 200,
  countMs: 480,
  ease: "cubic-bezier(.2,.8,.2,1)",
} as const;

/** Class names for the CSS versions: add one to an element as it appears or changes. */
export const motionClass = {
  enter: "nr-enter",
  pop: "nr-pop",
  receipt: "nr-receipt",
  count: "nr-count",
} as const;

const FRAMES = {
  enter: [
    { opacity: 0, translate: "0 14px" },
    { opacity: 1, translate: "0 0" },
  ],
  pop: [{ scale: 0.5, opacity: 0 }, { scale: 1.08 }, { scale: 1, opacity: 1 }],
  receipt: [
    { opacity: 0, translate: "0 12px" },
    { opacity: 1, translate: "0 0" },
  ],
} satisfies Record<string, Keyframe[]>;
const DURATION = {
  enter: MOTION.enterMs,
  pop: MOTION.popMs,
  receipt: MOTION.receiptMs,
};

export function prefersReducedMotion(
  win: Pick<Window, "matchMedia"> | undefined = typeof window === "undefined"
    ? undefined
    : window,
): boolean {
  return win?.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** Plays an entrance, pop or receipt on an element. Under reduced motion it does nothing: the end state is already on screen. */
export function play(
  element: Pick<Element, "animate">,
  kind: keyof typeof FRAMES,
  win?: Pick<Window, "matchMedia">,
): Animation | null {
  if (prefersReducedMotion(win)) return null;
  return element.animate(FRAMES[kind], {
    duration: DURATION[kind],
    easing: MOTION.ease,
  });
}

const rolling = new WeakMap<object, () => void>();

/** Rolls a number up to its value and returns a cancel. The final text is set by a timer too, so it never depends on a frame. A new roll on the same element cancels the earlier one. Under reduced motion the value is set at once. */
export function countRoll(
  element: { textContent: string | null },
  to: number,
  from = 0,
  win?: Pick<Window, "matchMedia">,
): () => void {
  rolling.get(element)?.();
  element.textContent = String(to);
  if (prefersReducedMotion(win) || from === to) return () => {};
  const start = Date.now();
  let cancelled = false;
  const step = () => {
    if (cancelled) return;
    const progress = Math.min(1, (Date.now() - start) / MOTION.countMs);
    if (progress < 1) {
      element.textContent = String(Math.round(from + (to - from) * progress));
      requestAnimationFrame(step);
    }
  };
  element.textContent = String(from);
  requestAnimationFrame(step);
  const timer = setTimeout(() => {
    element.textContent = String(to);
    if (rolling.get(element) === cancel) rolling.delete(element);
  }, MOTION.countMs);
  const cancel = () => {
    cancelled = true;
    clearTimeout(timer);
    if (rolling.get(element) === cancel) rolling.delete(element);
  };
  rolling.set(element, cancel);
  return cancel;
}
