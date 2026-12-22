/** The outer strip on the left and the right belongs to the phone, which goes back from there. */
export const EDGE = 24;
/** A finger wobbles this far in a tap. */
const WOBBLE = 10;

/**
 * No drag starts in the outer strip: the page hears nothing of a finger that comes down there
 * until it leaves, and then only of a tap. `data-edge` on a part lets it follow such a finger,
 * for a sheet that is pulled down by its head.
 */
export function guardEdge(): () => void {
  const held = new Map<
    number,
    { target: Element; x: number; y: number; moved: boolean }
  >();

  const down = (event: PointerEvent) => {
    const { target, clientX: x, clientY: y } = event;
    if (!event.isTrusted || event.pointerType === "mouse") return;
    if (x >= EDGE && x <= window.innerWidth - EDGE) return;
    if (!(target instanceof Element) || target.closest("[data-edge]")) return;
    held.set(event.pointerId, { target, x, y, moved: false });
    event.stopPropagation();
  };
  const move = (event: PointerEvent) => {
    const finger = event.isTrusted && held.get(event.pointerId);
    if (!finger) return;
    const { clientX, clientY } = event;
    if (Math.hypot(clientX - finger.x, clientY - finger.y) > WOBBLE)
      finger.moved = true;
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

  const listening = new AbortController();
  const options = { capture: true, signal: listening.signal };
  window.addEventListener("pointerdown", down, options);
  window.addEventListener("pointermove", move, options);
  window.addEventListener("pointerup", up, options);
  window.addEventListener("pointercancel", up, options);
  return () => listening.abort();
}
