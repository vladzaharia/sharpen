import { Toast } from "@base-ui/react/toast";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { IconButton } from "./buttons.js";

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
