import { CircleAlert, RotateCw, WifiOff } from "lucide-react";
import { type ReactNode, useSyncExternalStore } from "react";
import type { Tone } from "./badge.js";
import { Button } from "./buttons.js";
import { useInlineFailure } from "./toast.js";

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

/** Ghosts where the content will be, for the first load only: with content on
 * the screen, keep it. `page` has the shape of a page, so nothing jumps. */
export function Pending({ page }: { page?: boolean }) {
  return (
    <div
      className={page ? "pending pending--page" : "pending"}
      role="status"
      aria-busy="true"
    >
      <span className="sr-only">Loading…</span>
      {page && <span className="pending__title" aria-hidden="true" />}
      {(page ? ["a", "b", "c"] : ["a"]).map((row) => (
        <span className="pending__row" aria-hidden="true" key={row} />
      ))}
    </div>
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

function onSignal(change: () => void) {
  addEventListener("online", change);
  addEventListener("offline", change);
  return () => {
    removeEventListener("online", change);
    removeEventListener("offline", change);
  };
}

/** One line above what is there, never in its place. Without a signal it says
 * that instead of the error. */
export function Failure({
  error,
  retry,
  action,
  since,
}: {
  error: Error;
  retry?: () => void;
  action?: ReactNode;
  /** When what is on the screen was last read, such as "5:20 PM". */
  since?: string;
}) {
  const online = useSyncExternalStore(
    onSignal,
    () => navigator.onLine,
    () => true,
  );
  const message = online ? error.message : "No signal";
  useInlineFailure(error.message);
  const Sign = online ? CircleAlert : WifiOff;
  return (
    <div className="failure" role="alert" data-offline={!online || undefined}>
      <div className="failure__line">
        <Sign size={20} aria-hidden />
        <p>
          {message}
          {since && (
            <span className="failure__since">Last updated {since}</span>
          )}
        </p>
        {action ??
          (retry && (
            <Button onClick={retry}>
              <RotateCw size={16} aria-hidden /> Retry
            </Button>
          ))}
      </div>
    </div>
  );
}

/** One line that states the fact, with what the reader can do about it.
 * `poster` is for a whole page with nothing on it. */
export function Empty({
  children,
  action,
  heading,
  poster,
}: {
  children: ReactNode;
  action?: ReactNode;
  /** Names the content when the fact alone does not. */
  heading?: ReactNode;
  poster?: boolean;
}) {
  const className = poster ? "empty empty--poster" : "empty";
  if (!action && !heading) return <p className={className}>{children}</p>;
  return (
    <div className={className}>
      {heading && <h3>{heading}</h3>}
      <p>{children}</p>
      {action && <div className="actions">{action}</div>}
    </div>
  );
}
