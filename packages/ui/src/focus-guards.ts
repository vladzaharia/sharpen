import { type Place, rememberPlace } from "./layer-stack.js";

const TYPED =
  'textarea,input:not([type="checkbox"],[type="radio"],[type="range"],[type="color"],[type="file"])';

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

// Base UI's guards send focus back a frame late, so a quick second Tab gets
// past them to the page. Wrap at the ends here, before focus leaves. Layers
// opened from this one are portalled elsewhere and keep their own keys.
export function holdTab(popup: HTMLElement) {
  const wrap = (event: KeyboardEvent) => {
    if (event.key !== "Tab" || event.defaultPrevented) return;
    const stops = [
      ...popup.querySelectorAll<HTMLElement>(
        "a[href], button, input, select, textarea, summary, iframe, [tabindex], [contenteditable]",
      ),
    ].filter(
      (stop) =>
        stop.tabIndex >= 0 &&
        !stop.matches(":disabled, [data-base-ui-focus-guard]") &&
        !stop.closest("[inert]") &&
        stop.checkVisibility({ visibilityProperty: true }) &&
        // A radio group is one stop, on its choice.
        !(
          stop.matches('input[type="radio"]:not(:checked)') &&
          popup.querySelector(
            `input[name="${CSS.escape((stop as HTMLInputElement).name)}"]:checked`,
          )
        ),
    );
    const side = event.shiftKey
      ? Node.DOCUMENT_POSITION_PRECEDING
      : Node.DOCUMENT_POSITION_FOLLOWING;
    const from = document.activeElement ?? popup;
    if (
      stops.some(
        (stop) => stop !== from && from.compareDocumentPosition(stop) & side,
      )
    )
      return;
    event.preventDefault();
    stops.at(event.shiftKey ? -1 : 0)?.focus();
  };
  popup.addEventListener("keydown", wrap);
  return () => popup.removeEventListener("keydown", wrap);
}

// A pointer press on a button need not move focus (notably in WebKit).
// Keep that opener only for a layer mounted by this activation.
let pressed: HTMLElement | undefined;
/** The last thing used was a key, not a pointer. A page that was only loaded has seen neither. */
let keyed = false;
export function trackLayerOpener() {
  const forget = () => {
    pressed = undefined;
  };
  const key = () => {
    keyed = true;
    forget();
  };
  const point = () => {
    keyed = false;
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
  document.addEventListener("keydown", key, true);
  document.addEventListener("pointerdown", point, true);
  document.addEventListener("click", remember, true);
  return () => {
    document.removeEventListener("keydown", key, true);
    document.removeEventListener("pointerdown", point, true);
    document.removeEventListener("click", remember, true);
    pressed = undefined;
  };
}

/** Focus that the page gives by itself. A browser draws the ring around it on a page nobody has
 * touched yet; here it comes with the first key. A field to type in keeps its own. */
export function quietly<Target extends HTMLElement>(target: Target): Target {
  if (keyed || target.matches(TYPED)) return target;
  const speak = () => {
    delete target.dataset.quiet;
    target.removeEventListener("blur", speak);
    document.removeEventListener("keydown", speak, true);
  };
  target.dataset.quiet = "";
  target.addEventListener("blur", speak);
  document.addEventListener("keydown", speak, true);
  return target;
}

/** Where a layer that opens now gives focus back to. */
export function layerOpener(): Place {
  return rememberPlace(
    typeof document === "undefined"
      ? null
      : (pressed ?? document.activeElement),
  );
}
