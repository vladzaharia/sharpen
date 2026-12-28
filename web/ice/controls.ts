import { type RefObject, useLayoutEffect } from "react";

/** Only the extra rows fold. Check on a tap, after ruling out a drag or pinch. */
export function compactRink(surface: HTMLElement) {
  return !!surface.parentElement?.closest("[data-rink-idle]");
}

/** The game, its portalled lesson and the drill all keep the same canvas and
 * clock. Listen on the DOM container so activity in a portal counts too. */
export function useRinkBar(
  ref: RefObject<HTMLElement | null>,
  enabled: boolean,
  when?: string,
) {
  useLayoutEffect(() => {
    const frame = ref.current;
    if (!enabled || !frame) return;
    const media = when ? matchMedia(when) : null;
    const controller = new AbortController();
    const { signal } = controller;
    const down = new Set<number>();
    let timer: ReturnType<typeof setTimeout>;
    const show = () => {
      if (down.size) return;
      clearTimeout(timer);
      frame.removeAttribute("data-rink-idle");
      if (media && !media.matches) return;
      timer = setTimeout(() => {
        if (!frame.querySelector(":focus-visible"))
          frame.setAttribute("data-rink-idle", "");
      }, 3000);
    };
    // Wait for the target to handle the release. In particular the first
    // tap on the ice reveals the rows without changing playback.
    const lift = (event: PointerEvent) => {
      if (down.delete(event.pointerId)) show();
    };
    const hold = (event: PointerEvent) => {
      down.add(event.pointerId);
      clearTimeout(timer);
    };
    const move = (event: PointerEvent) => {
      if (event.pointerType === "mouse") show();
    };
    const blur = () => {
      // Hiding a mouse-focused scrubber fires focusout itself.
      if (!frame.hasAttribute("data-rink-idle")) show();
    };
    const cancel = () => {
      down.clear();
      show();
    };
    frame.addEventListener("pointerdown", hold, { signal, capture: true });
    frame.addEventListener("pointermove", move, { signal });
    window.addEventListener("pointerup", lift, { signal });
    window.addEventListener("pointercancel", lift, { signal });
    frame.addEventListener("click", show, { signal });
    frame.addEventListener("wheel", show, { signal, passive: true });
    frame.addEventListener("focusin", show, { signal });
    frame.addEventListener("focusout", blur, { signal });
    window.addEventListener("blur", cancel, { signal });
    window.addEventListener("keydown", show, { signal, capture: true });
    media?.addEventListener("change", show, { signal });
    show();
    return () => {
      controller.abort();
      clearTimeout(timer);
      frame.removeAttribute("data-rink-idle");
    };
  }, [ref, enabled, when]);
}
