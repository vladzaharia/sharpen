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
};

/** Says what was just done, in the past tense: "Published". */
export function toast(
  title: string,
  tone: "success" | "error" | "neutral" = "success",
  options: ToastOptions | string = {},
) {
  const {
    scope = "",
    undo,
    sign,
    action,
  } = typeof options === "string" ? { scope: options } : options;
  const id = receiptId(scope);
  const order = ++receiptOrder;
  const show = () => {
    toastManager.add({
      id,
      title,
      type: tone,
      data: { order, undo, sign, action },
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
  const text = typeof message === "string" ? message : null;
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
  const rise = Number.parseFloat(
    getComputedStyle(node).getPropertyValue("--tan"),
  );
  return rise ? `-104% ${1.04 * node.offsetWidth * rise}px` : "0 160%";
}

function room(height: number) {
  const root = document.documentElement.style;
  if (height) root.setProperty("--toast", `${height}px`);
  else root.removeProperty("--toast");
}

let reservedIn: HTMLElement | undefined;
/** Only the layer under the receipt gives it room. */
function reserve(layer?: HTMLElement, height = 0) {
  if (reservedIn !== layer || !height)
    reservedIn?.style.removeProperty("--receipt");
  reservedIn = height ? layer : undefined;
  if (height) layer?.style.setProperty("--receipt", `${height}px`);
}

const MAIN = "main .button--primary";

/** Lifts the receipt until no main button is under it. */
function clearOfMain(viewport: HTMLElement, rest: DOMRect, from: number) {
  let bottom = from;
  const buttons = [...document.querySelectorAll(MAIN)]
    .map((button) => button.getBoundingClientRect())
    .filter(
      (box) => box.height && box.left < rest.right && box.right > rest.left,
    )
    .sort((a, b) => b.bottom - a.bottom);
  for (const box of buttons)
    if (box.top < bottom && box.bottom > bottom - rest.height) bottom = box.top;
  if (bottom === from || bottom < rest.height) return;
  viewport.style.insetBlockEnd = `${Math.max(0, innerHeight - bottom)}px`;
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

/** One place for every receipt. With a sheet or dialog in that place it stands
 * right on top of it, or above its buttons where there is no room. */
function seat(viewport: HTMLElement) {
  const receipt = viewport.querySelector<HTMLElement>(".toast");
  if (!receipt) return;
  viewport.style.removeProperty("inset-block-end");
  viewport.removeAttribute("data-above");
  let reserved = 0;
  // The viewport stands still while the receipt in it moves.
  const rest = viewport.getBoundingClientRect();
  if (!rest.height) return;
  let { bottom } = rest;
  const layer = topLayer();
  // On a phone the strip lies over the page, which gets that much more room
  // at its end so anything under it can be scrolled clear.
  room(layer || !phone() ? 0 : rest.height);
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
      const above = top + corner - rest.height >= 0;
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
  // A page's own actions stay reachable: the receipt stands on top of them.
  const dock = document.querySelector(".app-dock")?.getBoundingClientRect();
  if (
    !viewport.style.insetBlockEnd &&
    dock?.height &&
    dock.top < rest.bottom &&
    dock.bottom > rest.top &&
    dock.left < rest.right &&
    dock.right > rest.left
  ) {
    bottom = dock.top;
    viewport.style.insetBlockEnd = `${Math.max(0, innerHeight - bottom)}px`;
  }
  // Nor does it lie over the page's main button: it stands above that one too.
  if (!layer) clearOfMain(viewport, rest, bottom);
  // Snow on snow would be lost.
  const under = document
    .elementsFromPoint(rest.left + rest.width / 2, bottom - rest.height / 2)
    .find((node) => !viewport.contains(node) && node.closest("[data-paint]"));
  receipt.toggleAttribute(
    "data-dark",
    under?.closest("[data-paint]")?.getAttribute("data-paint") === "snow",
  );
}

const typing =
  "input, textarea, select, [contenteditable]:not([contenteditable=false])";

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
  const current = toasts
    .filter((item) => item.transitionStatus !== "ending" && !repeated(item))
    .sort((a, b) => (b.data?.order ?? 0) - (a.data?.order ?? 0))[0];
  const showing = !!current;
  useEffect(() => {
    for (const item of toasts)
      if (
        item.transitionStatus !== "ending" &&
        (repeated(item) || (item !== current && item.type !== "error"))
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

  const [arrive] = useState(() => (node: HTMLDivElement | null) => {
    const viewport = node && viewportOf(node);
    if (!node || !viewport) return;
    const place = () => seat(viewport);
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
      if (!viewport.querySelector(".toast")) {
        room(0);
        reserve();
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
        <div role="status">
          {undone && <span className="sr-only">Undone</span>}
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
