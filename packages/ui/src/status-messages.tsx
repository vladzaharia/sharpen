import {
  AlertCircle,
  CheckCircle2,
  Info,
  TriangleAlert,
  X,
} from "lucide-react";
import {
  type ReactNode,
  type Ref,
  type RefObject,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import { IconButton } from "./buttons.js";
import { Notice, type Tone } from "./feedback.js";
import { focusInvalidControl } from "./form-focus.js";

type Dismiss =
  | {
      onDismiss: () => void;
      dismissLabel: string;
      returnFocus: RefObject<HTMLElement | null>;
    }
  | {
      onDismiss?: never;
      dismissLabel?: never;
      returnFocus?: never;
    };

/** Keep the live region mounted between messages. Controls stay outside it,
 * so the message alone is spoken, and errors share Notice's toast deduplication. */
export function Announcement({
  children,
  tone = "neutral",
  variant = "banner",
  action,
  onDismiss,
  dismissLabel,
  returnFocus,
}: {
  children: string | null;
  tone?: Tone;
  variant?: "inline" | "banner";
  action?: ReactNode;
} & Dismiss) {
  function close() {
    returnFocus?.current?.focus();
    onDismiss?.();
  }
  return (
    <div
      className={children ? `ui-announcement notice--${tone}` : "sr-only"}
      data-variant={variant}
    >
      <Notice tone={tone}>{children}</Notice>
      {children && action && (
        <div className="ui-announcement-action">{action}</div>
      )}
      {children && onDismiss && (
        <IconButton
          label={dismissLabel}
          variant="quiet"
          onClick={close}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            event.stopPropagation();
            event.preventDefault();
            close();
          }}
        >
          <X size={18} aria-hidden />
        </IconButton>
      )}
    </div>
  );
}

const icons = {
  error: AlertCircle,
  warning: TriangleAlert,
  success: CheckCircle2,
  neutral: Info,
};

export function Result({
  title,
  tone = "neutral",
  children,
  action,
  ref,
}: {
  title: string;
  tone?: Tone;
  children?: ReactNode;
  action?: ReactNode;
  ref?: Ref<HTMLElement>;
}) {
  const titleId = useId();
  const Icon = icons[tone];
  return (
    <section
      className="ui-result"
      data-status-tone={tone}
      aria-labelledby={titleId}
      ref={ref}
      tabIndex={-1}
    >
      <h3 id={titleId}>
        <Icon aria-hidden size={22} />
        {title}
      </h3>
      {children}
      {action && <div className="ui-result-actions">{action}</div>}
    </section>
  );
}

export type FieldIssue = { id: string; label: string; message: string };

/** Link a form-level summary to the same messages passed to Field. Keep focus
 * with the person editing a field as other errors disappear. */
export function ErrorSummary({
  title,
  issues,
  focusOnMount = false,
}: {
  title: string;
  issues: readonly FieldIssue[];
  focusOnMount?: boolean;
}) {
  const summary = useRef<HTMLElement>(null);
  const visible = issues.length > 0;
  useLayoutEffect(() => {
    if (focusOnMount) summary.current?.focus();
  }, [focusOnMount]);
  if (!visible) return null;
  return (
    <Result title={title} tone="error" ref={summary}>
      <ul className="ui-error-links">
        {issues.map(({ id, label, message }) => (
          <li key={id}>
            <a
              href={`#${encodeURIComponent(id)}`}
              onClick={(event) => {
                if (
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey ||
                  event.metaKey
                )
                  return;
                const control =
                  event.currentTarget.ownerDocument.getElementById(id);
                if (control && focusInvalidControl(control))
                  event.preventDefault();
              }}
            >
              <strong>{label}</strong> <span>{message}</span>
            </a>
          </li>
        ))}
      </ul>
    </Result>
  );
}
