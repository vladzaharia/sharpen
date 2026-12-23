import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { MOTION, unseen, volumeOf, whileSeen } from "./motion.js";
import {
  ECHO_MS,
  isEcho,
  type Press,
  REST_MS,
  revealMs,
} from "./reveal-state.js";

type Tap = Press & { el: Element | null; down: boolean };
const tap: Tap = { at: -1e9, x: 0, y: 0, el: null, down: false };
const echo: Press & { el: Element | null } = { at: -1e9, x: 0, y: 0, el: null };

/** A layer or page that keeps its height while the finger is still there. */
type Held = {
  pads: HTMLElement;
  high: boolean;
  runs: Animation[];
  timer?: ReturnType<typeof setTimeout>;
};
const held = new Map<HTMLElement, Held>();

function down(event: PointerEvent) {
  tap.down = true;
  tap.at = performance.now();
  for (const [box, kept] of held)
    if (box.contains(event.target as Node))
      for (const run of kept.runs) run.pause();
}
function up(event: PointerEvent) {
  Object.assign(tap, {
    down: false,
    at: performance.now(),
    x: event.clientX,
    y: event.clientY,
    el:
      (event.target as Element).closest?.(
        "button, a, label, [role=switch], input, select",
      ) ?? null,
  });
}
/** The second press lands on what was pressed, or on nothing. */
function swallow(event: MouseEvent) {
  const target = event.target as Element;
  if (
    !event.detail ||
    !isEcho(echo, performance.now(), event.clientX, event.clientY) ||
    echo.el?.contains(target) ||
    target.closest?.("label")?.contains(echo.el)
  )
    return;
  event.preventDefault();
  event.stopImmediatePropagation();
}

let watchers = 0;
function watchPresses() {
  if (!watchers++) {
    addEventListener("pointerdown", down, true);
    addEventListener("pointerup", up, true);
    addEventListener("pointercancel", up, true);
    addEventListener("click", swallow, true);
  }
  return () => {
    if (--watchers) return;
    removeEventListener("pointerdown", down, true);
    removeEventListener("pointerup", up, true);
    removeEventListener("pointercancel", up, true);
    removeEventListener("click", swallow, true);
  };
}

const px = (value: string) => Number.parseFloat(value) || 0;
const page = () => (document.scrollingElement ?? document.body) as HTMLElement;
function scrollerOf(element: Element) {
  for (
    let parent = element.parentElement;
    parent && parent !== document.body && parent !== document.documentElement;
    parent = parent.parentElement
  )
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
  return page();
}

function release(box: HTMLElement) {
  const kept = held.get(box);
  if (!kept) return;
  clearTimeout(kept.timer);
  for (const run of kept.runs) run.cancel();
  box.style.height = "";
  kept.pads.style.paddingBottom = "";
  held.delete(box);
}

/** Takes the new height once the finger has gone. */
function letGo(box: HTMLElement) {
  const kept = held.get(box);
  if (!kept) return;
  if (!box.isConnected) return release(box);
  const left = REST_MS - (performance.now() - tap.at);
  if (tap.down || left > 0) {
    kept.timer = setTimeout(letGo, Math.max(left, 40), box);
    return;
  }
  if (kept.runs.some((run) => run.playState === "paused")) {
    for (const run of kept.runs) run.play();
    return;
  }
  if (unseen()) return release(box);
  const from = [
    box.offsetHeight,
    px(getComputedStyle(kept.pads).paddingBottom),
  ];
  const style = [box.style.height, kept.pads.style.paddingBottom] as const;
  box.style.height = "";
  kept.pads.style.paddingBottom = "";
  const to = [box.offsetHeight, px(getComputedStyle(kept.pads).paddingBottom)];
  [box.style.height, kept.pads.style.paddingBottom] = style;
  const timing = { duration: 260, fill: "forwards" as const };
  if (kept.high)
    kept.runs.push(
      box.animate(
        [{ height: `${from[0]}px` }, { height: `${to[0]}px` }],
        timing,
      ),
    );
  if (from[1] !== to[1])
    kept.runs.push(
      kept.pads.animate(
        [{ paddingBottom: `${from[1]}px` }, { paddingBottom: `${to[1]}px` }],
        timing,
      ),
    );
  if (!kept.runs.length) return release(box);
  Promise.all(kept.runs.map((run) => run.finished)).then(
    () => release(box),
    () => {},
  );
}

type Move = { from: number; to: number; run: Animation; also?: Animation };
const howFar = ({ from, to, run }: Move) =>
  from + (to - from) * (run.effect?.getComputedTiming().progress ?? 1);

/** Uncovers or covers `part`; what is under it follows, and the control that
 * was pressed stays where it is. Returns the move under way. */
function reveal(part: HTMLElement, open: boolean, before: Move | null) {
  const now = performance.now();
  const to = open ? 1 : 0;
  const from = before ? howFar(before) : 1 - to;
  before?.run.cancel();
  before?.also?.cancel();
  const end = () => {
    part.hidden = !open;
    part.inert = false;
  };
  const parent = part.parentElement;
  if (!parent?.checkVisibility()) {
    end();
    return null;
  }
  const pressed = now - tap.at < 160 && tap.el?.isConnected ? tap.el : null;
  const finger = part.contains(pressed) ? null : pressed;
  const layer = part.closest<HTMLElement>('dialog, [role="dialog"]');
  const scroller = scrollerOf(part);
  const box = layer ?? scroller;
  const top = scroller.scrollTop;
  const y = finger?.getBoundingClientRect().top ?? 0;
  const high = box.offsetHeight;
  const was = held.get(box);
  if (was?.runs.length) {
    for (const run of was.runs) run.cancel();
    was.runs = [];
    if (was.high) box.style.height = `${high}px`;
  }
  if (pressed)
    Object.assign(echo, { at: now, x: tap.x, y: tap.y, el: pressed });

  // How much room it takes, with the gaps and margins around it.
  let after = part.nextElementSibling as HTMLElement | null;
  while (after && !after.getClientRects().length)
    after = after.nextElementSibling as HTMLElement | null;
  const room = () =>
    after
      ? after.getBoundingClientRect().top - parent.getBoundingClientRect().top
      : px(getComputedStyle(parent).height);
  part.hidden = true;
  const shut = room();
  part.hidden = false;
  const full = room();
  const tall = part.offsetHeight;
  const below = px(getComputedStyle(part).marginBottom);
  const take = after || full !== shut ? full - shut : tall + below;

  // The end first, to see whether the finger would lose its place.
  part.hidden = !open;
  scroller.scrollTop = top;
  if (finger) {
    const slip = () => finger.getBoundingClientRect().top - y;
    if (was || Math.abs(slip()) > 1) {
      const kept = was ?? {
        pads: scroller === page() ? document.body : scroller,
        high: false,
        runs: [],
      };
      if (layer && !kept.high) {
        kept.high = true;
        box.style.height = `${high}px`;
        scroller.scrollTop = top;
      }
      if (slip() > 1) {
        // The page would run out under it: it keeps the room it needs.
        const foot =
          px(getComputedStyle(kept.pads).paddingBottom) + scroller.clientHeight;
        kept.pads.style.paddingBottom = `${foot}px`;
        const over = scroller.scrollHeight - scroller.clientHeight - top;
        kept.pads.style.paddingBottom = `${Math.max(0, foot - over)}px`;
        scroller.scrollTop = top;
      }
      held.set(box, kept);
      clearTimeout(kept.timer);
      kept.timer = setTimeout(letGo, REST_MS, box);
    }
  } else if (was) release(box);
  if (open)
    // It opened below the edge: the page brings it, unless somebody pressed
    // again in the meantime.
    setTimeout(() => {
      if (part.hidden || tap.down || tap.at > now || !part.isConnected) return;
      if (part.offsetHeight > scroller.clientHeight * 0.6) return;
      part.scrollIntoView({
        block: "nearest",
        behavior: unseen() ? "auto" : "smooth",
      });
    }, REST_MS + ECHO_MS);
  if (unseen()) {
    end();
    return null;
  }
  part.hidden = false;
  part.inert = !open;
  // What follows rises over the room it leaves. Where a gap cannot be taken
  // back (a grid) the next one takes the rest.
  part.style.marginBottom = `${below - take}px`;
  const rest = room() - shut;
  const who = Math.abs(rest) > 0.5 ? (after ?? parent) : null;
  const side = after ? "marginTop" : "marginBottom";
  const own = who ? px(getComputedStyle(who)[side]) : 0;
  part.style.marginBottom = "";
  const at = (shown: number) => ({
    marginBottom: `${below - take * (1 - shown)}px`,
    clipPath: `inset(-6px -60px ${shown === 1 ? -6 : tall * (1 - shown)}px -60px)`,
  });
  const timing = {
    duration: revealMs(from, to, volumeOf(part) === "calm"),
    easing: MOTION.ease,
    fill: "both" as const,
  };
  const run = part.animate([at(from), at(to)], timing);
  const also = who?.animate(
    [from, to].map((shown) => ({ [side]: `${own - rest * (1 - shown)}px` })),
    timing,
  );
  scroller.scrollTop = top;
  return { from, to, run, also };
}

const focusable =
  "a[href], button, input, select, textarea, [tabindex]:not([tabindex='-1'])";

/**
 * What only matters while a control above it is on. Closed it is gone for
 * the eye, the keys and a screen reader; what it holds keeps its values.
 */
export function Reveal({
  when,
  children,
  className = "",
}: {
  when: boolean;
  children: ReactNode;
  className?: string;
}) {
  const node = useRef<HTMLDivElement>(null);
  const move = useRef<Move | null>(null);
  const shown = useRef(when);
  // The effect alone changes `hidden` after the first drawing, so a render
  // never takes a part away while it is still closing.
  const [initial] = useState(!when);
  useLayoutEffect(watchPresses, []);
  useLayoutEffect(() => {
    const part = node.current;
    if (!part || shown.current === when) return;
    shown.current = when;
    if (!when && part.contains(document.activeElement)) {
      const before = [...document.querySelectorAll<HTMLElement>(focusable)]
        .filter(
          (item) =>
            part.compareDocumentPosition(item) &
              Node.DOCUMENT_POSITION_PRECEDING &&
            !item.matches(":disabled") &&
            item.checkVisibility({ visibilityProperty: true }),
        )
        .at(-1);
      before?.focus({ preventScroll: true });
    }
    const next = reveal(part, when, move.current);
    move.current = next;
    if (!next) return;
    const unwatch = whileSeen(() => next.run.finish());
    next.run.finished.then(
      () => {
        unwatch();
        if (move.current !== next) return;
        move.current = null;
        part.hidden = !when;
        part.inert = false;
        next.run.cancel();
        next.also?.cancel();
      },
      () => unwatch(),
    );
  }, [when]);
  return (
    <div ref={node} className={`ui-reveal ${className}`} hidden={initial}>
      {children}
    </div>
  );
}
