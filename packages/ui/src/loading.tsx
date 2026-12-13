import {
  type ReactNode,
  type RefObject,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import { InFlight } from "./feedback.js";

export function Skeleton({
  shape = "text",
  lines = 1,
}: {
  shape?: "text" | "avatar" | "block";
  lines?: number;
}) {
  const count =
    shape === "text" && Number.isFinite(lines)
      ? Math.min(Math.max(1, Math.trunc(lines)), 20)
      : 1;
  return (
    <span className="ui-skeleton" data-shape={shape} aria-hidden>
      {Array.from({ length: count }, (_, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: Placeholder lines have no state or identity beyond their position.
        <span key={index} />
      ))}
    </span>
  );
}

/** The live message sits outside the busy region. Keep controls such as
 * Cancel outside, too. Inert blocks pointer and keyboard access alike. */
export function LoadingOverlay({
  loading,
  label,
  children,
  fallback,
  pendingFocus,
}: {
  loading: boolean;
  label: string;
  children: ReactNode;
  fallback?: ReactNode;
  pendingFocus?: RefObject<HTMLElement | null>;
}) {
  const message = useId();
  const box = useRef<HTMLDivElement>(null);
  const pending = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const active = node.ownerDocument.activeElement;
    if (loading) {
      if (active instanceof HTMLElement && node.contains(active)) {
        previous.current = active;
        // A later sibling can be mounted for this request. Its ref is
        // attached after this effect and before the next microtask.
        queueMicrotask(() => {
          if (!pending.current || previous.current !== active) return;
          const doc = node.ownerDocument;
          if (doc.activeElement !== active && doc.activeElement !== doc.body)
            return;
          pendingFocus?.current?.focus();
          if (doc.activeElement === active || doc.activeElement === doc.body)
            pending.current.focus();
        });
      }
      return;
    }
    const restore = previous.current;
    previous.current = null;
    if (
      restore &&
      node.contains(restore) &&
      (!active ||
        active === node.ownerDocument.body ||
        active === pendingFocus?.current)
    ) {
      restore.focus();
    }
  }, [loading, pendingFocus]);
  return (
    <div className="ui-loading">
      <div
        ref={box}
        className="ui-loading-content"
        aria-busy={loading}
        aria-describedby={loading ? message : undefined}
      >
        <div inert={loading}>{children}</div>
      </div>
      {loading && (
        <>
          {fallback && (
            <div className="ui-loading-placeholder" inert aria-hidden>
              {fallback}
            </div>
          )}
          <div
            className="ui-loading-message"
            ref={pending}
            id={message}
            tabIndex={-1}
          >
            <InFlight>{label}</InFlight>
          </div>
        </>
      )}
    </div>
  );
}
