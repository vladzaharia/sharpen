import { CSPProvider } from "@base-ui/react/csp-provider";
import { Toast } from "@base-ui/react/toast";
import { AlertCircle, CheckCircle2, Info, RotateCw, X } from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button, IconButton } from "./buttons.js";
import { trackLayerOpener } from "./focus-guards.js";

export type Tone = "neutral" | "warning" | "success" | "error";

/* Toasts: one region for receipts, so nothing is inserted inline. */

type Receipt = { order: number };
const toastManager = Toast.createToastManager<Receipt>();
let receiptOrder = 0;

// The provider's limit only hides older messages. Giving an operation a
// stable id replaces its actual message and timer, even across re-renders.
const queuedFailures = new Map<string, symbol>();
const receiptId = (scope: string) => `receipt:${scope}`;

/** Use the same scope for a refusal, its retry and later changes to that outcome. */
export function toast(
  title: string,
  tone: "success" | "error" | "neutral" = "success",
  scope = "",
) {
  const id = receiptId(scope);
  const order = ++receiptOrder;
  const show = () => {
    toastManager.add({
      id,
      title,
      type: tone,
      data: { order },
      timeout: tone === "error" ? 0 : 5000,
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

function useInlineFailure(message: unknown) {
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

function ToastRegion() {
  const { toasts } = Toast.useToastManager<Receipt>();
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
  // Base UI updates an existing id in its old array slot. A retry can be
  // newer than the first element. Keep one visible receipt and retain the
  // others until their timers expire, they resolve, or the person dismisses them.
  const current = toasts
    .filter((item) => item.transitionStatus !== "ending" && !repeated(item))
    .sort((a, b) => (b.data?.order ?? 0) - (a.data?.order ?? 0))[0];
  const showing = !!current;
  useEffect(() => {
    for (const item of toasts)
      if (item.transitionStatus !== "ending" && repeated(item))
        toastManager.close(item.id);
  });
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute("data-toast", showing);
    return () => {
      document.documentElement.removeAttribute("data-toast");
    };
  }, [showing]);
  return (
    <Toast.Portal>
      <Toast.Viewport className="toast-viewport" aria-label="Notifications">
        {toasts.map((item) =>
          item !== current ? (
            // A mounted root completes Base UI's removal when its timer ends.
            <Toast.Root key={item.id} hidden role="presentation" toast={item} />
          ) : (
            <Toast.Root
              key={item.id}
              toast={item}
              className={`toast toast--${item.type ?? "success"}`}
              role={item.type === "error" ? "alert" : "status"}
            >
              {item.type === "error" ? (
                <AlertCircle size={18} aria-hidden />
              ) : item.type === "neutral" ? (
                <Info size={18} aria-hidden />
              ) : (
                <CheckCircle2 size={18} aria-hidden />
              )}
              <ReceiptTitle key={item.data?.order} />
              <Toast.Close
                aria-hidden={false}
                render={
                  <IconButton label="Dismiss" variant="quiet">
                    <X size={17} aria-hidden />
                  </IconButton>
                }
              />
            </Toast.Root>
          ),
        )}
      </Toast.Viewport>
    </Toast.Portal>
  );
}

/** Keep dialogs, sheets and receipts in the same visible area above an on-screen keyboard. */
function useLayerViewport() {
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement.style;
    const update = () => {
      root.setProperty("--layer-top", `${viewport.offsetTop}px`);
      root.setProperty("--layer-height", `${viewport.height}px`);
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      root.removeProperty("--layer-top");
      root.removeProperty("--layer-height");
    };
  }, []);
}

export function ComponentProvider({ children }: { children: ReactNode }) {
  useLayerViewport();
  useLayoutEffect(trackLayerOpener, []);
  return (
    <CSPProvider disableStyleElements>
      <Toast.Provider
        toastManager={toastManager}
        limit={Number.POSITIVE_INFINITY}
      >
        {children}
        <ToastRegion />
      </Toast.Provider>
    </CSPProvider>
  );
}

export function Notice({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: Tone;
}) {
  useInlineFailure(tone === "error" ? children : null);
  return (
    <p
      className={`notice notice--${tone}`}
      role={tone === "error" ? "alert" : "status"}
    >
      {children}
    </p>
  );
}

/* States */

/** `page` reserves room for a page-level load so the page does not jump when it arrives; inline loads reserve nothing. */
export function Pending({ page }: { page?: boolean }) {
  return (
    <p className={page ? "pending pending--page" : "pending"} role="status">
      <RotateCw size={16} aria-hidden /> Loading…
    </p>
  );
}

/** An in-flight process: it turns while work is under way and holds still for reduced motion. */
export function InFlight({ children }: { children: ReactNode }) {
  return (
    <span className="in-flight" role="status">
      <RotateCw size={14} aria-hidden /> {children}
    </span>
  );
}

export function Failure({
  error,
  retry,
  action,
}: {
  error: Error;
  retry?: () => void;
  action?: ReactNode;
}) {
  useInlineFailure(error.message);
  return (
    <div className="failure" role="alert">
      <p>{error.message}</p>
      {action ??
        (retry && (
          <Button onClick={retry}>
            <RotateCw size={16} aria-hidden /> Retry
          </Button>
        ))}
    </div>
  );
}

export function Empty({
  children,
  action,
  heading,
}: {
  children: ReactNode;
  action?: ReactNode;
  /** Names the content when the fact alone does not. */
  heading?: ReactNode;
}) {
  if (!action && !heading) return <p className="empty">{children}</p>;
  return (
    <div className="empty">
      {heading && <h3>{heading}</h3>}
      <p>{children}</p>
      {action && <div className="actions">{action}</div>}
    </div>
  );
}

export function Badge({
  children,
  tone = "neutral",
  fill,
}: {
  children: ReactNode;
  tone?: Tone;
  /** A solid fill with Rafters text, for an exception that needs to stand out. */
  fill?: "warning" | "danger" | "neutral";
}) {
  return (
    <span
      className={`badge badge--${tone}${fill ? ` badge--fill-${fill}` : ""}`}
    >
      {children}
    </span>
  );
}
