// WebKit exposes the guards as buttons so VoiceOver can follow focus.
// Base UI sets their roles in a layout effect and provides no label prop.
// Keep its handlers, hidden guards and any names it supplies intact.
export function nameFocusGuards(
  popup: HTMLElement | null,
  label: string,
  trigger?: HTMLElement | null,
) {
  if (!popup) return;
  queueMicrotask(() => {
    const guards = [
      popup.previousElementSibling,
      popup.nextElementSibling,
      // A non-modal select also portals focus from the original field.
      ...(trigger?.parentElement?.querySelectorAll(
        ':scope > [data-base-ui-focus-guard][data-type="outside"]',
      ) ?? []),
    ];
    for (const guard of guards) {
      if (
        guard?.matches(
          '[data-base-ui-focus-guard][role="button"]:not([aria-label], [aria-labelledby])',
        )
      )
        guard.setAttribute("aria-label", label);
    }
  });
}

// A pointer press on a button need not move focus (notably in WebKit).
// Keep that opener only for a layer mounted by this activation. Keyboard
// openings already have Base UI's previously focused element.
let pressed: HTMLElement | undefined;
export function trackLayerOpener() {
  const forget = () => {
    pressed = undefined;
  };
  const remember = (event: MouseEvent) => {
    // A second activation can precede the next frame. Base UI can also
    // forward a click to a native input within the *same* activation.
    if (!event.detail && !event.isTrusted) return;
    forget();
    if (!event.detail || !(event.target instanceof Element)) return;
    const trigger = event.target.closest<HTMLElement>(
      'button, a[href], [role="button"]',
    );
    if (!trigger || trigger === document.activeElement) return;
    pressed = trigger;
    requestAnimationFrame(() => {
      if (pressed === trigger) pressed = undefined;
    });
  };
  document.addEventListener("keydown", forget, true);
  document.addEventListener("click", remember, true);
  return () => {
    document.removeEventListener("keydown", forget, true);
    document.removeEventListener("click", remember, true);
    pressed = undefined;
  };
}

export function layerOpener() {
  const trigger = pressed;
  if (!trigger) return;
  return () =>
    trigger.isConnected && !trigger.matches(":disabled") ? trigger : true;
}
