/** The outer strip on the left and the right belongs to the phone, which goes back from there. */
const EDGE = 24;
/** A finger wobbles this far in a tap. */
const WOBBLE = 10;

type Finger = { target: Element; x: number; y: number; moved: boolean };

function atEdge(
  { clientX: x, clientY: y }: PointerEvent | Touch,
  target: unknown,
) {
  if (x >= EDGE && x <= window.innerWidth - EDGE) return;
  if (!(target instanceof Element) || target.closest("[data-edge]")) return;
  return { target, x, y, moved: false } satisfies Finger;
}

function follow(finger: Finger, { clientX, clientY }: PointerEvent | Touch) {
  if (Math.hypot(clientX - finger.x, clientY - finger.y) > WOBBLE)
    finger.moved = true;
}

/**
 * No drag starts in the outer strip: the page hears nothing of a finger that comes down there
 * until it leaves, and then only of a tap. `data-edge` on a part lets it follow such a finger,
 * for a sheet that is pulled down by its head.
 */
export function guardEdge(): () => void {
  const held = new Map<number, Finger>();
  // Swipes of calendars and drawers listen to touches, which come beside the pointer events.
  const touching = new Map<number, Finger & { touch: Touch }>();

  const down = (event: PointerEvent) => {
    if (!event.isTrusted || event.pointerType === "mouse") return;
    const finger = atEdge(event, event.target);
    if (!finger) return;
    held.set(event.pointerId, finger);
    event.stopPropagation();
  };
  const move = (event: PointerEvent) => {
    const finger = event.isTrusted && held.get(event.pointerId);
    if (!finger) return;
    follow(finger, event);
    event.stopPropagation();
  };
  const up = (event: PointerEvent) => {
    const finger = event.isTrusted && held.get(event.pointerId);
    if (!finger) return;
    held.delete(event.pointerId);
    event.stopPropagation();
    if (finger.moved || event.type === "pointercancel") return;
    for (const type of ["pointerdown", "pointerup"])
      finger.target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          composed: true,
          cancelable: true,
          pointerId: event.pointerId,
          pointerType: event.pointerType,
          isPrimary: event.isPrimary,
          clientX: finger.x,
          clientY: finger.y,
          button: 0,
          buttons: type === "pointerdown" ? 1 : 0,
        }),
      );
  };

  const touch = (event: TouchEvent) => {
    if (!event.isTrusted) return;
    const changed = [...event.changedTouches];
    if (event.type === "touchstart")
      for (const each of changed) {
        const finger = atEdge(each, each.target);
        if (finger) touching.set(each.identifier, { ...finger, touch: each });
      }
    const fingers = changed.flatMap((each) => {
      const finger = touching.get(each.identifier);
      if (finger) follow(finger, each);
      return finger ?? [];
    });
    if (!fingers.length) return;
    // A second finger in the middle of the page is heard as always.
    if (fingers.length === changed.length) event.stopPropagation();
    if (event.type !== "touchend" && event.type !== "touchcancel") return;
    for (const { target, moved, touch } of fingers) {
      touching.delete(touch.identifier);
      if (moved || event.type === "touchcancel") continue;
      for (const type of ["touchstart", "touchend"])
        target.dispatchEvent(
          new TouchEvent(type, {
            bubbles: true,
            composed: true,
            cancelable: true,
            touches: type === "touchstart" ? [touch] : [],
            targetTouches: type === "touchstart" ? [touch] : [],
            changedTouches: [touch],
          }),
        );
    }
  };

  const listening = new AbortController();
  const options = { capture: true, signal: listening.signal };
  window.addEventListener("pointerdown", down, options);
  window.addEventListener("pointermove", move, options);
  window.addEventListener("pointerup", up, options);
  window.addEventListener("pointercancel", up, options);
  for (const type of [
    "touchstart",
    "touchmove",
    "touchend",
    "touchcancel",
  ] as const)
    window.addEventListener(type, touch, { ...options, passive: true });
  return () => listening.abort();
}
