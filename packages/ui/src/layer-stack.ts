import { type Motion, unseen, whileSeen } from "./motion.js";

/** What opens over the page right now, lowest first. */
const open: HTMLElement[] = [];
const listeners = new Set<() => void>();
/** Where focus goes from a layer that is gone. Kept after it closed: what opened from it may still ask. */
const returns = new WeakMap<Element, () => HTMLElement | undefined>();

export const topLayer = () => open.at(-1);
/** A sheet or dialog came, left or changed its size. */
export function watchLayers(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function layersChanged() {
  for (const listener of [...listeners]) listener();
}
export function addLayer(layer: HTMLElement) {
  open.push(layer);
  layersChanged();
  return () => {
    open.splice(open.indexOf(layer), 1);
    layersChanged();
  };
}

const FOCUSABLE =
  'button, a[href], input:not([type="hidden"]), select, textarea, summary, [tabindex="0"], [role="combobox"]';
const usable = (node: HTMLElement) =>
  node.isConnected &&
  !node.closest("[inert]") &&
  !node.matches(':disabled, [data-disabled], [aria-disabled="true"]') &&
  node.checkVisibility({ visibilityProperty: true });

/** Remembers where an element stands. The answer finds it again or, once it is
 * gone, what now stands nearest to that place. */
export function rememberPlace(node: Element | null) {
  const path: { parent: Element; index: number }[] = [];
  for (let at = node; at?.parentElement; at = at.parentElement)
    path.push({
      parent: at.parentElement,
      index: Array.prototype.indexOf.call(at.parentElement.children, at),
    });
  return (): HTMLElement | undefined => {
    if (!(node instanceof HTMLElement) || node === document.body)
      return undefined;
    if (usable(node)) return node;
    for (const { parent, index } of path) {
      const back = returns.get(parent);
      if (back) return back();
      if (!parent.isConnected || parent.closest("[inert]")) continue;
      if (parent.matches("main, body")) break;
      const after = [...parent.children].slice(index);
      const before = [...parent.children].slice(0, index).reverse();
      for (const sibling of [...after, ...before]) {
        const found = [
          sibling,
          ...sibling.querySelectorAll<HTMLElement>(FOCUSABLE),
        ].find(
          (item): item is HTMLElement =>
            item instanceof HTMLElement &&
            item.matches(FOCUSABLE) &&
            usable(item),
        );
        if (found) return found;
      }
    }
    const heading = document.querySelector<HTMLElement>("main h1, h1, main");
    if (!heading || !usable(heading)) return undefined;
    if (!heading.matches(FOCUSABLE)) heading.tabIndex = -1;
    return heading;
  };
}

/** `layer` hands focus to what `find` finds, also for layers opened from it. */
export function returnsTo(layer: Element, find: () => HTMLElement | undefined) {
  returns.set(layer, find);
}

/** For so long after a layer closed, the page may still answer to it. */
const SETTLING = 3000;
/** Saving often takes the row away a moment after focus went back to it, or
 * holds its button until the answer is there. Focus was given to `given`. */
export function keepFocus(
  find: () => HTMLElement | undefined,
  given: HTMLElement,
) {
  let at = given;
  const layers = open.length;
  const observer = new MutationObserver(() => {
    const { activeElement } = document;
    // Another layer has its own way to find its first control.
    if (open.length > layers) return stop();
    if (activeElement !== document.body && activeElement !== at) return;
    const next = find();
    if (!next || next === activeElement) return;
    at = next;
    next.focus({ preventScroll: true });
  });
  const stop = () => {
    observer.disconnect();
    clearTimeout(timer);
    window.removeEventListener("pointerdown", stop, true);
    window.removeEventListener("keydown", stop, true);
  };
  const timer = setTimeout(stop, SETTLING);
  window.addEventListener("pointerdown", stop, true);
  window.addEventListener("keydown", stop, true);
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributeFilter: ["disabled", "aria-disabled", "hidden", "inert"],
  });
}

/**
 * Call while `nodes` are being taken off the page. Their owner is done at
 * once: focus, history and the page do not wait. What was seen stays for its
 * way out, deaf and mute, in `ghost`.
 */
export function leave(
  nodes: Element[],
  go: () => Motion[],
  ghost: HTMLElement = document.createElement("div"),
) {
  const first = nodes[0]?.closest("[data-base-ui-portal]") ?? nodes[0];
  const parent = first?.parentElement;
  if (!parent || unseen()) return;
  const next = first.nextSibling;
  const scrolled = nodes
    .flatMap((node) => [node, ...node.querySelectorAll("*")])
    .filter((node) => node.scrollTop || node.scrollLeft)
    .map((node) => [node, node.scrollTop, node.scrollLeft] as const);
  queueMicrotask(() => {
    if (nodes.some((node) => node.isConnected)) return;
    ghost.inert = true;
    ghost.ariaHidden = "true";
    ghost.dataset.leaving = "";
    ghost.append(...nodes);
    for (const node of ghost.querySelectorAll("[role]"))
      node.removeAttribute("role");
    parent.insertBefore(ghost, next?.parentNode === parent ? next : null);
    for (const [node, top, left] of scrolled) {
      node.scrollTop = top;
      node.scrollLeft = left;
    }
    const end = () => {
      unwatch();
      ghost.remove();
    };
    const unwatch = whileSeen(end);
    void Promise.all(go().map((motion) => motion.finished)).then(end);
  });
}
