import { type RefObject, useEffect } from "react";
import { feel } from "../../../../packages/ui/src/feel";

/** How long a finger stays on a player before they come along with it. */
const HOLD = 320;
/** What a resting finger may stray. */
const REST = 8;

/** A finger that goes up or down on a sweater moves the page. One that stays on it, or goes
 * across, carries the player: only then does the board hear of its moves. */
export function useHold(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    let slot: HTMLElement | null = null;
    let timer = 0;
    let carries = false;
    let from = { x: 0, y: 0 };
    const letGo = () => {
      clearTimeout(timer);
      slot?.removeAttribute("data-lifted");
      slot = null;
      carries = false;
    };
    const down = (event: PointerEvent) => {
      if (event.pointerType !== "touch" || !event.isPrimary) return;
      letGo();
      const on = (event.target as Element).closest<HTMLElement>("[data-grab]");
      if (!on) return;
      slot = on;
      from = { x: event.clientX, y: event.clientY };
      timer = window.setTimeout(() => {
        carries = true;
        on.toggleAttribute("data-lifted", true);
        feel("light");
      }, HOLD);
    };
    const go = (event: PointerEvent) => {
      if (!slot || event.pointerType !== "touch" || !event.isPrimary) return;
      if (carries) return;
      const x = Math.abs(event.clientX - from.x);
      const y = Math.abs(event.clientY - from.y);
      if (Math.max(x, y) >= REST) {
        clearTimeout(timer);
        if (x > y) {
          carries = true;
          return;
        }
      }
      event.stopImmediatePropagation();
    };
    // Whoever is carried keeps the page still.
    const still = (event: TouchEvent) => {
      if (carries && event.cancelable) event.preventDefault();
    };
    const menu = (event: Event) => {
      if (slot) event.preventDefault();
    };
    node.addEventListener("pointerdown", down);
    node.addEventListener("touchmove", still, { passive: false });
    node.addEventListener("contextmenu", menu);
    window.addEventListener("pointermove", go, true);
    window.addEventListener("pointerup", letGo);
    window.addEventListener("pointercancel", letGo);
    return () => {
      letGo();
      node.removeEventListener("pointerdown", down);
      node.removeEventListener("touchmove", still);
      node.removeEventListener("contextmenu", menu);
      window.removeEventListener("pointermove", go, true);
      window.removeEventListener("pointerup", letGo);
      window.removeEventListener("pointercancel", letGo);
    };
  }, [root]);
}
