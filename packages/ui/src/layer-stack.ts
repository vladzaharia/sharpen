import { type Motion, unseen, whileSeen } from "./motion.js";

/** Finds an element again. With `near` also what now stands nearest to where it
 * was, once it is gone. */
export type Place = (near?: boolean) => HTMLElement | undefined;

/** What opens over the page right now, lowest first. */
const open: HTMLElement[] = [];
const listeners = new Set<() => void>();
/** Where focus goes from a layer that is gone. Kept after it closed: what opened from it may still ask. */
const returns = new WeakMap<Element, Place>();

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

/** Remembers where an element stands. */
export function rememberPlace(node: Element | null): Place {
  const path: { parent: Element; index: number }[] = [];
  for (let at = node; at?.parentElement; at = at.parentElement)
    path.push({
      parent: at.parentElement,
      index: Array.prototype.indexOf.call(at.parentElement.children, at),
    });
  return (near) => {
    if (!(node instanceof HTMLElement) || node === document.body)
      return undefined;
    if (usable(node)) return node;
    for (const { parent, index } of path) {
      const back = returns.get(parent);
      // Only through what is gone: under a question that closes, its sheet is
      // still deaf for a moment, but it stays.
      if (back && (!parent.isConnected || parent.closest("[data-leaving]")))
        return back(near);
      if (!near) continue;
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
            // It shows itself over the page when it has focus.
            !item.matches(".skip-link") &&
            usable(item),
        );
        if (found) return found;
      }
    }
    if (!near) return undefined;
    // Asked for one at a time: a list of selectors answers in page order, `main` first.
    const heading = ["main h1", "h1", "main"]
      .map((wanted) => document.querySelector<HTMLElement>(wanted))
      .find((found) => !!found);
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
/** For so long a page may give focus itself, because it knows better. */
const CLAIM = 400;
/** Saving often takes the row away a moment after its question closed, or holds
 * its button until the answer is there. Focus follows, until the person does
 * something else. */
export function keepFocus(find: Place) {
  const layers = open.length;
  let near: HTMLElement | undefined;
  let claim: ReturnType<typeof setTimeout> | undefined;
  const look = () => {
    // Another layer has its own way to find its first control.
    if (open.length > layers) return stop();
    const { activeElement } = document;
    if (activeElement !== document.body && activeElement !== near) return;
    const own = find();
    if (own) own.focus({ preventScroll: true });
    else if (activeElement === document.body)
      claim ??= setTimeout(() => {
        claim = undefined;
        if (document.activeElement !== document.body) return;
        near = find(true);
        near?.focus({ preventScroll: true });
      }, CLAIM);
  };
  const observer = new MutationObserver(look);
  const stop = () => {
    observer.disconnect();
    clearTimeout(claim);
    clearTimeout(end);
    window.removeEventListener("pointerdown", stop, true);
    window.removeEventListener("keydown", stop, true);
  };
  const end = setTimeout(stop, SETTLING);
  window.addEventListener("pointerdown", stop, true);
  window.addEventListener("keydown", stop, true);
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributeFilter: ["disabled", "aria-disabled", "hidden", "inert"],
  });
  look();
}

/**
 * Call while `nodes` are being taken off the page. Their owner is done at
 * once: focus, history and the page do not wait. What was seen stays for its
 * way out, deaf and mute, in `ghost`. With `holds` the ghost takes every touch
 * until it is gone, and for at least so many milliseconds, so that nothing
 * under it is pressed by the second of two taps.
 */
export function leave(
  nodes: Element[],
  go: () => Motion[],
  ghost: HTMLElement = document.createElement("div"),
  holds = 0,
) {
  const first = nodes[0]?.closest("[data-base-ui-portal]") ?? nodes[0];
  const parent = first?.parentElement;
  // Motion that nobody sees is left out, the hold on touches is not.
  const still = unseen();
  if (!parent || (still && !holds)) return;
  const next = first.nextSibling;
  const had = new Set(parent.children);
  const scrolled = nodes
    .flatMap((node) => [node, ...node.querySelectorAll("*")])
    .filter((node) => node.scrollTop || node.scrollLeft)
    .map((node) => [node, node.scrollTop, node.scrollLeft] as const);
  queueMicrotask(() => {
    if (nodes.some((node) => node.isConnected)) return;
    // What is inert is passed over by a touch: a ghost that holds touches off
    // is not inert itself, only what it shows.
    ghost.inert = !holds;
    ghost.ariaHidden = "true";
    ghost.dataset.leaving = "";
    if (!still)
      for (const node of nodes) {
        (node as HTMLElement).inert = true;
        ghost.appendChild(node);
      }
    for (const node of ghost.querySelectorAll("[role]"))
      node.removeAttribute("role");
    // What took its place in the same turn stays above it.
    const came = [...parent.children].find(
      (child) => !had.has(child) && !child.hasAttribute("data-leaving"),
    );
    parent.insertBefore(
      ghost,
      next?.parentNode === parent ? next : (came ?? null),
    );
    for (const [node, top, left] of scrolled) {
      node.scrollTop = top;
      node.scrollLeft = left;
    }
    const began = performance.now();
    let unwatch: (() => void) | undefined;
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      unwatch?.();
      const rest = holds - (performance.now() - began);
      if (rest <= 0) return ghost.remove();
      ghost.replaceChildren();
      setTimeout(() => ghost.remove(), rest);
    };
    if (still) return end();
    unwatch = whileSeen(end);
    void Promise.all(go().map((motion) => motion.finished)).then(end);
  });
}
