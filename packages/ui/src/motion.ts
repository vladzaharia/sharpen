import {
  createContext,
  type RefObject,
  useContext,
  useLayoutEffect,
  useRef,
} from "react";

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
type Motion = Exclude<keyof typeof FRAMES, "enter">;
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
  kind: Motion,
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
  kind: Motion,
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
