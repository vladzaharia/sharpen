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
