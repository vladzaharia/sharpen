import { RotateCw } from "lucide-react";
import type { ReactNode } from "react";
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
