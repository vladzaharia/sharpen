import { Toast } from "@base-ui/react/toast";
import { Check, Info, TriangleAlert, X } from "lucide-react";
import {
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { IconButton } from "./buttons.js";
import { feel } from "./feel.js";
import { leave, topLayer, watchLayers } from "./layer-stack.js";
import { flip, move } from "./motion.js";
import { paintProps } from "./paint.js";
import { durations } from "./tokens.js";

/* Toasts: one region for receipts, so nothing is inserted inline. */

type Action = { label: string; run: () => void };
type Receipt = {
  order: number;
  undo?: () => void;
  action?: Action;
  sign?: ReactElement;
  heard?: boolean;
};
const toastManager = Toast.createToastManager<Receipt>();
let receiptOrder = 0;

// The provider's limit only hides older messages. Giving an operation a
// stable id replaces its actual message and timer, even across re-renders.
const queuedFailures = new Map<string, symbol>();
const receiptId = (scope: string) => `receipt:${scope}`;

/** Milliseconds a receipt stays. A failure stays until it is dismissed. */
const STAYS = { said: 3500, undo: 8000 };

export type ToastOptions = {
  /** Use the same scope for a refusal, its retry and later changes to that outcome. */
  scope?: string;
  /** Only for what can really be taken back. Also on Ctrl+Z and Cmd+Z. */
  undo?: () => void;
  /** Stands in place of the check mark. */
  sign?: ReactElement;
  /** The way back to what the receipt is about. */
  action?: Action;
  /** The page itself shows it: the words are only read out, and `undo` has its button
   * on the page until `onClose`. */
  heard?: boolean;
  onClose?: () => void;
};

/** A receipt is a line, not a sentence: it ends without a period. */
const line = (words: string) => words.trim().replace(/([^.])\.$/, "$1");

/** Says what was just done, in the past tense: "Published". */
export function toast(
  words: string,
  tone: "success" | "error" | "neutral" = "success",
  options: ToastOptions | string = {},
) {
  const {
    scope = "",
    undo,
    sign,
    action,
    heard,
    onClose,
  } = typeof options === "string" ? { scope: options } : options;
  const title = line(words);
  const id = receiptId(scope);
  const order = ++receiptOrder;
  const show = () => {
    toastManager.add({
      id,
      title,
      type: tone,
      data: { order, undo, sign, action, heard },
      onClose,
      timeout: tone === "error" ? 0 : undo ? STAYS.undo : STAYS.said,
    });
  };
  if (tone !== "error") {
    queuedFailures.delete(id);
    show();
    return;
  }
  // Let an inline Failure render first. A newer answer for this operation
  // can arrive before the frame, but a different operation cannot cancel it.
  const ticket = Symbol();
  queuedFailures.set(id, ticket);
  requestAnimationFrame(() =>
    setTimeout(() => {
      if (queuedFailures.get(id) !== ticket) return;
      queuedFailures.delete(id);
      if (inline.has(title)) toastManager.close(id);
      else show();
    }),
  );
}

/** Says it to a screen reader only: the pressed control shows it already. */
export const hear = (words: string, scope?: string) =>
  toast(words, "success", { scope, heard: true });

/** Clear one resolved operation, or every queued and visible receipt on exit. */
export function clearToasts(scope?: string) {
  if (scope === undefined) {
    queuedFailures.clear();
    toastManager.close();
    return;
  }
  const id = receiptId(scope);
  queuedFailures.delete(id);
  toastManager.close(id);
}

/* Failures shown inline (Failure, Notice) are not toasted a second time. */
const inline = new Map<string, number>();
const inlineListeners = new Set<() => void>();
let inlineVersion = 0;

function inlineChanged() {
  inlineVersion++;
  for (const listener of inlineListeners) listener();
}

export function useInlineFailure(message: unknown) {
  const text = typeof message === "string" ? line(message) : null;
  useEffect(() => {
    if (!text) return;
    inline.set(text, (inline.get(text) ?? 0) + 1);
    inlineChanged();
    return () => {
      const left = (inline.get(text) ?? 1) - 1;
      if (left > 0) inline.set(text, left);
      else inline.delete(text);
      inlineChanged();
    };
  }, [text]);
}

function ReceiptTitle() {
  const title = useRef<HTMLHeadingElement>(null);
  const [scrollable, setScrollable] = useState(false);
  useLayoutEffect(() => {
    const node = title.current;
    if (!node) return;
    const measure = () => setScrollable(node.scrollHeight > node.clientHeight);
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, []);
  return (
    <Toast.Title
      className="toast-title"
      ref={title}
      tabIndex={scrollable ? 0 : undefined}
      data-base-ui-swipe-ignore=""
      onKeyDown={(event) => {
        if (!scrollable || (event.key !== "Home" && event.key !== "End"))
          return;
        event.preventDefault();
        const node = event.currentTarget;
        node.scrollTop = event.key === "Home" ? 0 : node.scrollHeight;
      }}
    />
  );
}

/** Below this the receipt is a strip across the screen. */
const phone = () => !matchMedia("(min-width: 48em)").matches;
const viewportOf = (node: Element) =>
  node.closest<HTMLElement>(".toast-viewport");

/** Where it comes from and goes to: along the slope on a phone. */
function away(node: HTMLElement) {
  if (!phone()) return "-110% 0";
  if (viewportOf(node)?.hasAttribute("data-head")) return "0 -104%";
  const rise = Number.parseFloat(
    getComputedStyle(node).getPropertyValue("--tan"),
  );
  return rise ? `-104% ${1.04 * node.offsetWidth * rise}px` : "0 160%";
}

const typing =
  "input, textarea, select, [contenteditable]:not([contenteditable=false])";

/** Calls `again` once nobody is pressing, scrolling or typing. */
function whenStill(again: () => void) {
  let timer = 0;
  let held = false;
  const stop = new AbortController();
  const soon = () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (held || document.activeElement?.matches(typing)) return;
      stop.abort();
      again();
    }, 250);
  };
  const on = (names: string[], listener: () => void) => {
    for (const name of names)
      window.addEventListener(name, listener, {
        capture: true,
        passive: true,
        signal: stop.signal,
      });
  };
  on(["pointerdown", "touchstart"], () => {
    held = true;
  });
  on(["pointerup", "pointercancel", "touchend", "touchcancel"], () => {
    held = false;
    soon();
  });
  on(["scroll", "focusout"], soon);
  soon();
  return () => {
    clearTimeout(timer);
    stop.abort();
  };
}

/** Room for a receipt, as a length on one element. More is given at once. Less
 * pulls in the end of what scrolls, so it waits until the reader is still. */
function room(name: string) {
  let at: HTMLElement | undefined;
  let given = 0;
  let cancel: (() => void) | undefined;
  const write = (node: HTMLElement | undefined, height: number) => {
    if (at !== node) at?.style.removeProperty(name);
    at = height ? node : undefined;
    given = height;
    if (height) node?.style.setProperty(name, `${height}px`);
    else node?.style.removeProperty(name);
  };
  return (node: HTMLElement | undefined, height = 0) => {
    cancel?.();
    cancel = undefined;
    if (height >= given || (node && node !== at)) write(node, height);
    else cancel = whenStill(() => write(at, height));
  };
}

/** `--toast`: what whatever scrolls adds at its end. */
const give = room("--toast");
/** `--receipt`: the same for the sheet or dialog the receipt lies over. */
const reserve = room("--receipt");

/** What a page keeps in reach at its end, and its main button wherever that stands. */
const FEET =
  '.app-dock, main .ui-foot, main .ui-actions-row, main .button--primary, main .ui-stack__block:not([data-form="open"]) button.ui-strip__press';

/** Whatever stays put while the page scrolls under it: a page's own foot. */
function stuckUnder(viewport: HTMLElement, left: number, width: number) {
  const { top, bottom } = viewport.getBoundingClientRect();
  const found = new Set<Element>();
  for (const x of [0.04, 0.5, 0.96])
    for (const y of [top + 4, (top + bottom) / 2, bottom - 4])
      for (const hit of document.elementsFromPoint(left + width * x, y)) {
        if (viewport.contains(hit)) continue;
        for (
          let node: Element | null = hit;
          node && node !== document.body && !found.has(node);
          node = node.parentElement
        )
          if (/sticky|fixed/.test(getComputedStyle(node).position)) {
            // A column or a whole screen that stays put is no foot, nor is the
            // strip that a page keeps for the receipts.
            if (
              node.clientHeight < innerHeight * 0.4 &&
              !node.querySelector(":scope > [data-receipts]")
            )
              found.add(node);
            break;
          }
      }
  return [...found];
}

/** The page's own actions stay in reach: the receipt stands above its foot,
 * never between the foot's rows. */
function clearOfFoot(viewport: HTMLElement, rest: DOMRect, from: number) {
  let bottom = from;
  const lift = (nodes: Iterable<Element>) => {
    const boxes = [...nodes]
      .map((node) => node.getBoundingClientRect())
      .filter(
        (box) => box.height && box.left < rest.right && box.right > rest.left,
      )
      .sort((a, b) => b.bottom - a.bottom);
    const before = bottom;
    for (const box of boxes)
      if (box.top < bottom && box.bottom > bottom - rest.height)
        bottom = box.top;
    if (bottom < rest.height) bottom = before;
    if (bottom === before) return false;
    viewport.style.insetBlockEnd = `${Math.max(0, innerHeight - bottom)}px`;
    return true;
  };
  // One foot may stand on another; what is under the new place is asked again.
  for (let step = 0; step < 3; step++) {
    const stuck = lift(stuckUnder(viewport, rest.left, rest.width));
    if (!lift(document.querySelectorAll(FEET)) && !stuck) break;
  }
  return bottom;
}

/** Calls `again` when the page under the receipt draws or scrolls. */
function watchPage(viewport: HTMLElement, again: () => void) {
  let frame = 0;
  const soon = () => {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      again();
    });
  };
  const drawn = new MutationObserver((changes) => {
    if (changes.some(({ target }) => !viewport.contains(target))) soon();
  });
  drawn.observe(document.body, { childList: true, subtree: true });
  // Larger text or a late picture moves the button without drawing anything new.
  const sized = new ResizeObserver(soon);
  const main = document.querySelector("main");
  if (main) sized.observe(main);
  window.addEventListener("scroll", soon, { capture: true, passive: true });
  return () => {
    drawn.disconnect();
    sized.disconnect();
    window.removeEventListener("scroll", soon, { capture: true });
    cancelAnimationFrame(frame);
  };
}

/** What was last pressed. */
let pressed: Element | undefined;
if (typeof document !== "undefined")
  document.addEventListener(
    "pointerdown",
    ({ target }) => {
      if (target instanceof Element && !viewportOf(target)) pressed = target;
    },
    { capture: true, passive: true },
  );

const ROW = "li, tr, [role=row], [role=group], [role=radiogroup], .ui-actions";

/** A receipt lying on the row just used would take away the next press there. */
function onRowUsed(box: {
  left: number;
  right: number;
  top: number;
  bottom: number;
}) {
  const row = pressed?.isConnected && (pressed.closest(ROW) ?? pressed);
  if (!row) return false;
  const used = row.getBoundingClientRect();
  return (
    used.height > 0 &&
    used.height < innerHeight * 0.4 &&
    used.bottom > box.top &&
    used.top < box.bottom &&
    used.right > box.left &&
    used.left < box.right
  );
}

/** The strip a page keeps at its foot for the receipts. One that lies in it is
 * clear of everything, whatever slides past behind it on the way to the next job. */
function inKeptStrip({ top, bottom, height }: DOMRect) {
  return [...document.querySelectorAll("[data-receipts]")].some((strip) => {
    const kept = strip.getBoundingClientRect();
    return (
      kept.height > 0 &&
      Math.abs(kept.bottom - bottom) < 2 &&
      kept.top < top + height / 2
    );
  });
}

/** A page with a dock at its foot: what a thumb needs next stands there, right above
 * the bar of the app, and stays there. */
const docked = () =>
  [...document.querySelectorAll<HTMLElement>("main *")].some((node) => {
    // The cheap question first: most of a page is not that wide at that height.
    const box = node.getBoundingClientRect();
    if (
      !box.height ||
      box.height > innerHeight * 0.4 ||
      box.width < innerWidth * 0.5 ||
      box.bottom < innerHeight * 0.7 ||
      box.top > innerHeight
    )
      return false;
    const { position, bottom } = getComputedStyle(node);
    return position === "sticky" && bottom !== "auto";
  });

/** Whether the receipt that is up lies over the header, and since where on which page: a
 * button that is scrolled under it does not send it from one end to the other. */
let over:
  | { order: number; page: string; from: number; head: boolean }
  | undefined;

/** One place for every receipt. On a phone it lies right above the bar of the app, and
 * over the header where the page has its dock or its button there. With a sheet or dialog in that place
 * it stands right on top of it, or above its buttons where there is no room. */
function seat(viewport: HTMLElement, order = 0) {
  const receipt = viewport.querySelector<HTMLElement>(".toast");
  if (!receipt) return;
  viewport.style.removeProperty("inset-block-end");
  viewport.removeAttribute("data-above");
  viewport.removeAttribute("data-head");
  let reserved = 0;
  // The viewport stands still while the receipt in it moves.
  const rest = viewport.getBoundingClientRect();
  if (!rest.height) return;
  let { bottom } = rest;
  const layer = topLayer();
  // What lies under it, the page or the foot of the menu, gets that much more
  // room at its end so it can be scrolled clear. The receipt stands off the
  // foot by its margin on a phone and by 20px wider.
  const gap = phone()
    ? Number.parseFloat(getComputedStyle(viewport).marginBlockEnd) || 0
    : 20;
  give(document.documentElement, layer ? 0 : rest.height + gap);
  const screen = layer?.parentElement?.getBoundingClientRect();
  if (layer && screen) {
    // offset* leave out the motion of a layer that is still coming.
    const top = screen.top + layer.offsetTop;
    const left = screen.left + layer.offsetLeft;
    if (
      top < bottom &&
      top + layer.offsetHeight > rest.top &&
      left < rest.right &&
      left + layer.offsetWidth > rest.left
    ) {
      // Two slopes lie on one another, so the strip reaches into the corner.
      const slope = Number.parseFloat(
        getComputedStyle(receipt).getPropertyValue("--tan"),
      );
      const corner = phone()
        ? Math.max(0, layer.offsetWidth * (slope || 0) - 5)
        : 0;
      // Never up under the clock: its Undo could not be read or pressed there.
      const clock =
        Number.parseFloat(getComputedStyle(viewport).scrollMarginBlockStart) ||
        0;
      const above = top + corner - rest.height >= clock;
      const foot = layer.querySelector<HTMLElement>(".layer-footer");
      bottom = above
        ? Math.max(rest.height, top + corner - (corner ? 0 : 6))
        : top + (foot ? foot.offsetTop : layer.offsetHeight) - 6;
      viewport.style.setProperty(
        "inset-block-end",
        `${Math.max(0, innerHeight - bottom)}px`,
      );
      viewport.toggleAttribute("data-above", above);
      // What it covers of the layer, the body gives up or scrolls clear of.
      if (!above) reserved = rest.height + 6;
    }
  }
  reserve(layer, reserved);
  const free = !layer && !inKeptStrip(rest);
  if (free && phone()) {
    const page = location.pathname + location.search;
    if (over?.order !== order || over.page !== page)
      over = { order, page, from: scrollY, head: false };
    over.head ||=
      docked() ||
      (over.from === scrollY && clearOfFoot(viewport, rest, bottom) < bottom);
    viewport.style.removeProperty("inset-block-end");
  }
  if (free && phone() && over?.head) {
    give(document.documentElement, 0);
    viewport.setAttribute("data-head", "");
    const head = viewport.getBoundingClientRect();
    ({ bottom } = head);
    rest.height = head.height;
  } else if (free) {
    bottom = clearOfFoot(viewport, rest, bottom);
    const top = bottom - rest.height;
    const { left, right } = rest;
    if (onRowUsed({ left, right, top, bottom })) {
      const clock =
        Number.parseFloat(getComputedStyle(viewport).scrollMarginBlockStart) ||
        0;
      bottom = Math.max(clock, gap) + rest.height;
      viewport.style.insetBlockEnd = `${Math.max(0, innerHeight - bottom)}px`;
    }
  }
  // Snow on snow would be lost.
  const under = document
    .elementsFromPoint(rest.left + rest.width / 2, bottom - rest.height / 2)
    .find((node) => !viewport.contains(node) && node.closest("[data-paint]"));
  receipt.toggleAttribute(
    "data-dark",
    under?.closest("[data-paint]")?.getAttribute("data-paint") === "snow",
  );
}

function ToastRegion() {
  const { toasts } = Toast.useToastManager<Receipt>();
  const [undone, setUndone] = useState(false);
  useSyncExternalStore(
    (listener) => {
      inlineListeners.add(listener);
      return () => inlineListeners.delete(listener);
    },
    () => inlineVersion,
    () => 0,
  );
  const repeated = (item: (typeof toasts)[number]) =>
    item.type === "error" &&
    typeof item.title === "string" &&
    inline.has(item.title);
  // Base UI updates an existing id in its old array slot, so the newest is
  // found by its number. Failures behind it wait until they are resolved or
  // dismissed. What was only said gives way to the next.
  const standing = toasts
    .filter((item) => item.transitionStatus !== "ending" && !repeated(item))
    .sort((a, b) => (b.data?.order ?? 0) - (a.data?.order ?? 0));
  // What is only read out takes the place of an older receipt, but not of a failure.
  const heard = standing[0]?.data?.heard ? standing[0] : undefined;
  const current = heard
    ? standing.find(({ type, data }) => type === "error" && !data?.heard)
    : standing[0];
  const showing = !!current;
  useEffect(() => {
    for (const item of toasts)
      if (
        item.transitionStatus !== "ending" &&
        (repeated(item) ||
          (item !== current && item !== heard && item.type !== "error"))
      )
        toastManager.close(item.id);
  });
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute("data-toast", showing);
    return () => {
      document.documentElement.removeAttribute("data-toast");
    };
  }, [showing]);

  const undo = useCallback(() => {
    if (!current?.data?.undo) return;
    toastManager.close(current.id);
    current.data.undo();
    setUndone(true);
  }, [current]);
  const felt = useRef(0);
  useEffect(() => {
    const order = current?.data?.order ?? 0;
    if (current?.type !== "error" || order <= felt.current) return;
    felt.current = order;
    feel("failure");
  }, [current]);
  useEffect(() => {
    if (current) setUndone(false);
    if (!current?.data?.undo) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.shiftKey ||
        event.altKey ||
        event.key.toLowerCase() !== "z" ||
        event.defaultPrevented ||
        (event.target instanceof Element && event.target.closest(typing))
      )
        return;
      event.preventDefault();
      undo();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [current, undo]);

  // A press anywhere else sends away what was only said. Ahead of the press's own
  // handlers, so that what they say next is a new receipt. A failure waits to be closed,
  // and what offers something to press stands its whole time.
  const said =
    current &&
    current.type !== "error" &&
    !current.data?.undo &&
    !current.data?.action
      ? current.id
      : undefined;
  useEffect(() => {
    if (!said) return;
    const onPress = (event: MouseEvent) => {
      if (
        event.isTrusted &&
        !(event.target as Element).closest?.(".toast-viewport")
      )
        toastManager.close(said);
    };
    document.addEventListener("click", onPress, true);
    return () => document.removeEventListener("click", onPress, true);
  }, [said]);

  const order = current?.data?.order;
  const newest = useRef(order);
  newest.current = order;
  const [arrive] = useState(() => (node: HTMLDivElement | null) => {
    const viewport = node && viewportOf(node);
    if (!node || !viewport) return;
    const order = newest.current;
    const place = () => seat(viewport, order);
    place();
    const out = away(node);
    move(
      node,
      { translate: "0 0" },
      {
        from: { translate: out },
        ms: phone() ? 380 : durations.layerIn,
        spring: "settle",
      },
    );
    const unwatch = watchLayers(() => flip([node], place));
    window.addEventListener("resize", place);
    const unsee = watchPage(viewport, place);
    return () => {
      unwatch();
      unsee();
      window.removeEventListener("resize", place);
      // The one that goes is still in the page here.
      const next = [...viewport.querySelectorAll(".toast")].some(
        (other) => other !== node,
      );
      if (!next) {
        give(undefined);
        reserve(undefined);
      }
      leave(
        [node],
        // The next one takes its place at once.
        () =>
          viewport.querySelector(".toast")
            ? []
            : [move(node, { translate: out }, { ms: 160 })],
        viewport.cloneNode() as HTMLElement,
      );
    };
  });

  const receipt = current && (
    <Toast.Root
      key={`${current.id} ${current.data?.order}`}
      ref={arrive}
      toast={current}
      {...paintProps("snow")}
      className={`toast toast--${current.type ?? "success"}`}
      role={current.type === "error" ? "alert" : "presentation"}
      aria-live={current.type === "error" ? "assertive" : undefined}
      aria-labelledby={undefined}
      onClick={({ target }) => {
        if (target instanceof Element && !target.closest("button"))
          toastManager.close(current.id);
      }}
    >
      <div className="toast-line">
        <span className="toast-sign" aria-hidden>
          {current.data?.sign ??
            (current.type === "error" ? (
              <TriangleAlert />
            ) : current.type === "neutral" ? (
              <Info />
            ) : (
              <Check />
            ))}
        </span>
        <ReceiptTitle />
        {current.data?.undo && (
          <button type="button" className="toast-undo" onClick={undo}>
            Undo
          </button>
        )}
        {current.data?.action && (
          <button
            type="button"
            className="toast-undo"
            onClick={() => {
              toastManager.close(current.id);
              current.data?.action?.run();
            }}
          >
            {current.data.action.label}
          </button>
        )}
        {current.type === "error" && (
          <Toast.Close
            aria-hidden={false}
            render={
              <IconButton label="Dismiss" variant="quiet">
                <X size={20} aria-hidden />
              </IconButton>
            }
          />
        )}
      </div>
    </Toast.Root>
  );
  return (
    <Toast.Portal>
      {/* The status is there before its words are, so they are read out, once. */}
      <Toast.Viewport
        className="toast-viewport"
        aria-label="Notifications"
        aria-live="off"
      >
        {toasts.map(
          (item) =>
            item !== current && (
              // A mounted root completes Base UI's removal when its timer ends.
              <Toast.Root
                key={item.id}
                hidden
                role="presentation"
                toast={item}
              />
            ),
        )}
        {/* A sheet or dialog hides what lies outside it from screen readers, all but
            what names itself a live region. */}
        <div role="status" aria-live="polite">
          {undone && <span className="sr-only">Undone</span>}
          {heard && (
            <span key={heard.data?.order} className="sr-only">
              {heard.title}
            </span>
          )}
          {current?.type !== "error" && receipt}
        </div>
        {current?.type === "error" && receipt}
      </Toast.Viewport>
    </Toast.Portal>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  return (
    <Toast.Provider
      toastManager={toastManager}
      limit={Number.POSITIVE_INFINITY}
    >
      {children}
      <ToastRegion />
    </Toast.Provider>
  );
}
