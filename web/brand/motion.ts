import { useLayoutEffect, useRef } from "react";

/** Shared with css/motion.css. Controls keep their final layout throughout. */
export const MOTION = {
  enterMs: 200,
  popMs: 220,
  receiptMs: 200,
  countMs: 280,
  ease: "cubic-bezier(.2,.8,.2,1)",
} as const;

export const motionClass = {
  enter: "nr-enter",
  pop: "nr-pop",
  receipt: "nr-receipt",
  count: "nr-count",
} as const;

const FRAMES = {
  enter: [{ opacity: 0.7 }, { opacity: 1 }],
  pop: [
    { scale: 0.84, opacity: 0.6 },
    { scale: 1.05, opacity: 1, offset: 0.65 },
    { scale: 1 },
  ],
  receipt: [{ opacity: 0.5 }, { opacity: 1 }],
  count: [
    { opacity: 0.4, translate: "0 .24em" },
    { opacity: 1, translate: "0 0" },
  ],
} satisfies Record<string, Keyframe[]>;
type Motion = keyof typeof FRAMES;
type MotionWindow = Pick<Window, "matchMedia">;
type MotionElement = Partial<
  Pick<Element, "animate" | "matches" | "querySelector">
>;
const controls =
  "button, input, textarea, select, a[href], [role=button], [role=switch]";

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
  kind: Motion,
  win?: MotionWindow,
): Animation | null {
  const media = preference(win);
  if (media?.matches || !element.animate) return null;
  if (element.matches?.(controls) || element.querySelector?.(controls))
    return null;
  const animation = element.animate(FRAMES[kind], {
    duration: MOTION[`${kind}Ms`],
    easing: MOTION.ease,
  });
  if (animation && media?.addEventListener) {
    const cancel = () => animation.cancel();
    const release = () => media.removeEventListener("change", cancel);
    media.addEventListener("change", cancel);
    animation.addEventListener("cancel", release, { once: true });
    animation.addEventListener("finish", release, { once: true });
  }
  return animation;
}

/** Attach to the changing detail, never the row, action or focus target. */
export function useChangeMotion<T extends Element>(
  value: string | number | undefined,
  kind: Motion,
) {
  const ref = useRef<T>(null);
  const previous = useRef(value);
  useLayoutEffect(() => {
    const changed = previous.current !== value;
    previous.current = value;
    if (!changed || !ref.current) return;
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
