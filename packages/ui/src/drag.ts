import { grab } from "./motion.js";

export type DragOptions = {
  axis: "x" | "y";
  /** Asked once the finger has chosen the axis, with the event that put it
   * down and its way so far. `false` leaves the gesture to the browser. */
  start?(down: PointerEvent, delta: number): boolean;
  /** Pixels from the element's own place, and pixels per millisecond. */
  move(delta: number, velocity: number): void;
  /** `end(0, 0)` when it was cancelled, or let go before it moved. */
  end(delta: number, velocity: number): void;
};

/** The outer pixels on both sides are the phone's, for going back. */
const EDGE = 24;
/** Pixels until the axis is known, before a browser begins to scroll. */
const CHOOSE = 3;
/** Pixels until a press is a drag. */
const BEGIN = { mouse: 3, other: 8 };
/** Milliseconds that count for the velocity. */
const RECENT = 100;
const OWN =
  "input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=slider]";

type Hand = {
  down: PointerEvent;
  /** Undecided, sure of the axis, or carrying the element. */
  stage: "open" | "chosen" | "drags";
  /** Where the pointer stood for a delta of 0. */
  zero: number;
  trail: { at: number; time: number }[];
};

/** Pointers that already carry something, so a drag inside another wins. */
const taken = new Set<number>();
const halt = (event: Event) => {
  event.preventDefault();
  event.stopPropagation();
};
const prevent = (event: Event) => event.preventDefault();

/** Follows a finger or the mouse along one axis. A press, the other axis, the
 * edges of the screen and a second finger stay with the browser. Returns how
 * to take it off again. */
export function drag(
  element: Element,
  { axis, start, move, end }: DragOptions,
): () => void {
  let hand: Hand | null = null;
  const along = (event: PointerEvent) =>
    axis === "x" ? event.clientX : event.clientY;

  const velocity = (now: number) => {
    const trail = hand?.trail.filter(({ time }) => now - time <= RECENT) ?? [];
    const first = trail[0];
    const last = trail.at(-1);
    return first && last && last.time > first.time
      ? (last.at - first.at) / (last.time - first.time)
      : 0;
  };

  /** Ends the gesture. Returns how far it had come. */
  const release = () => {
    if (!hand) return;
    const { down, stage } = hand;
    hand = null;
    taken.delete(down.pointerId);
    watch("removeEventListener");
    document.removeEventListener("selectstart", prevent, true);
    if (element.hasPointerCapture(down.pointerId))
      element.releasePointerCapture(down.pointerId);
    return stage;
  };
  /** `start` has answered, so `end` is owed. */
  const cancel = () => {
    const stage = release();
    if (stage && stage !== "open") end(0, 0);
  };

  const onDown = (event: Event) => {
    if (!(event instanceof PointerEvent) || hand || event.button) return;
    const { clientX, pointerType, target } = event;
    if (!event.isPrimary) return;
    // The head of a sheet runs from edge to edge and is pulled down, not aside.
    const whole = target instanceof Element && target.closest("[data-edge]");
    if (
      pointerType !== "mouse" &&
      !whole &&
      (clientX < EDGE || clientX > innerWidth - EDGE)
    )
      return;
    const own = target instanceof Element ? target.closest(OWN) : null;
    if (own && own !== element && element.contains(own)) return;
    hand = { down: event, stage: "open", zero: 0, trail: [] };
    watch("addEventListener");
  };

  const onMove = (event: PointerEvent) => {
    if (!hand || event.pointerId !== hand.down.pointerId) return;
    const { down } = hand;
    if (
      !element.isConnected ||
      (hand.stage === "open" && taken.has(down.pointerId))
    )
      return cancel();
    const x = event.clientX - down.clientX;
    const y = event.clientY - down.clientY;
    const way = axis === "x" ? x : y;
    if (hand.stage === "open") {
      if (Math.hypot(x, y) < CHOOSE) return;
      if (
        Math.abs(way) <= Math.abs(axis === "x" ? y : x) ||
        start?.(down, way) === false
      )
        return cancel();
      hand.stage = "chosen";
      taken.add(down.pointerId);
      document.addEventListener("selectstart", prevent, true);
      getSelection()?.removeAllRanges();
    }
    hand.trail.push({ at: along(event), time: event.timeStamp });
    if (hand.stage === "chosen") {
      if (
        Math.abs(way) <
        (down.pointerType === "mouse" ? BEGIN.mouse : BEGIN.other)
      )
        return;
      hand.stage = "drags";
      // Caught on its way it stays where it was seen, under the finger.
      hand.zero = along(event) - grab(element)[axis];
      element.setPointerCapture(down.pointerId);
    }
    move(along(event) - hand.zero, velocity(event.timeStamp));
  };
  const onUp = (event: PointerEvent) => {
    if (!hand || event.pointerId !== hand.down.pointerId) return;
    const delta = along(event) - hand.zero;
    const speed = velocity(event.timeStamp);
    const stage = release();
    // It never moved, so it is still a press.
    if (stage === "chosen") return end(0, 0);
    if (stage !== "drags") return;
    // Letting go of something carried is not a press on it.
    window.addEventListener("click", halt, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", halt, true));
    end(delta, speed);
  };
  const onLost = ({ pointerId, target, type }: PointerEvent) => {
    if (pointerId !== hand?.down.pointerId) return;
    // A finger is first held by what it touched, which loses it to the element.
    if (
      type === "lostpointercapture" &&
      target instanceof Element &&
      target !== element
    )
      return;
    cancel();
  };
  const onSecond = (event: PointerEvent) => {
    if (hand && event.pointerId !== hand.down.pointerId) cancel();
  };
  const onScroll = ({ target }: Event) => {
    if (target instanceof Node && target.contains(element)) cancel();
  };
  // The browser scrolls or drags a picture unless the first event is refused.
  const onNative = (event: Event) => {
    if (hand && (event.type === "dragstart" || hand.stage !== "open"))
      event.preventDefault();
  };

  const watch = (change: "addEventListener" | "removeEventListener") => {
    window[change]("pointermove", onMove as EventListener);
    window[change]("pointerup", onUp as EventListener);
    window[change]("pointercancel", onLost as EventListener);
    window[change]("lostpointercapture", onLost as EventListener);
    window[change]("pointerdown", onSecond as EventListener, true);
    window[change]("scroll", onScroll, true);
  };
  element.addEventListener("pointerdown", onDown);
  element.addEventListener("touchmove", onNative, { passive: false });
  element.addEventListener("dragstart", onNative);
  return () => {
    release();
    element.removeEventListener("pointerdown", onDown);
    element.removeEventListener("touchmove", onNative);
    element.removeEventListener("dragstart", onNative);
  };
}
