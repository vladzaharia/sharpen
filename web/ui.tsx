import { CSPProvider } from "@base-ui/react/csp-provider";
import { Dialog } from "@base-ui/react/dialog";
import { Drawer } from "@base-ui/react/drawer";
import { Select as BaseSelect } from "@base-ui/react/select";
import { Toast } from "@base-ui/react/toast";
import { Link, type LinkComponentProps } from "@tanstack/react-router";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Compass,
  Info,
  RotateCw,
  X,
} from "lucide-react";
import {
  Component,
  type ComponentProps,
  cloneElement,
  createContext,
  type FormEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { CANT_ADD, NO_THREAD, POST_FAILED_LABEL, TOUR_COPY } from "../src/copy";
import {
  APP_NAMES,
  type AppId,
  interfaceMarkPath,
} from "../src/core/app-names";
import { entryApp } from "../src/core/sweater";
import { internalPath } from "../src/hosts";
import { DEFAULT_TIMEZONE } from "../src/zones";
import { ApiError, appHref, type Choice, type Hollow } from "./client";
import { HockeySweater } from "./entry-sweater";
import { useProductTheme } from "./theme";
import { useTourHere } from "./tour/context";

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

/* Controls */

export function Button({
  variant = "secondary",
  className = "",
  type = "button",
  ...props
}: ComponentProps<"button"> & {
  variant?: "primary" | "secondary" | "quiet" | "danger" | "ink";
}) {
  return (
    <button
      {...props}
      type={type}
      className={`button button--${variant} ${className}`}
    />
  );
}

export function IconButton({
  label,
  className = "",
  ...props
}: ComponentProps<typeof Button> & { label: string }) {
  return (
    <Button
      {...props}
      className={`icon-button ${className}`}
      aria-label={label}
      title={label}
    />
  );
}

/** Set by `PageHeading`: a page menu that carries the Tour item calls it, and the heading drops its own Tour button. */
export const PageMenuTour = createContext<(carried: boolean) => void>(() => {});

export function usePageMenuTour(carried: boolean) {
  const claim = useContext(PageMenuTour);
  useLayoutEffect(() => {
    claim(carried);
    return () => claim(false);
  }, [claim, carried]);
}

export function PageHeading({
  title,
  leading,
  children,
}: {
  title: string;
  /** A logo or picture that names the page's subject. */
  leading?: ReactNode;
  children?: ReactNode;
}) {
  const tour = useTourHere();
  const [inMenu, setInMenu] = useState(false);
  return (
    <header className="page-heading">
      <h1 className={leading ? "logo-name" : undefined}>
        {leading}
        {title}
      </h1>
      {(children || tour) && (
        <div className="actions">
          {tour && !inMenu && (
            <Button
              variant="quiet"
              disabled={tour.running}
              onClick={tour.start}
            >
              <Compass size={16} aria-hidden /> {TOUR_COPY.button}
            </Button>
          )}
          <PageMenuTour.Provider value={setInMenu}>
            {children}
          </PageMenuTour.Provider>
        </div>
      )}
    </header>
  );
}

export function Panel({
  title,
  actions,
  children,
  className = "",
  ...anchor
}: {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  /** A tour step's anchor. */
  "data-tour"?: string;
}) {
  return (
    <section className={`panel ${className}`} {...anchor}>
      {title && (
        <header className="panel-heading">
          <h2>{title}</h2>
          {actions}
        </header>
      )}
      {children}
    </section>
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

/** The linked mark and wordmark in an app shell's menu. */
export function Brand({
  app,
  className,
  ...link
}: LinkComponentProps<"a"> & { app?: AppId }) {
  return (
    <Link className={className ? `brand ${className}` : "brand"} {...link}>
      <img src={interfaceMarkPath(app, "snow")} width="30" height="30" alt="" />
      <strong>{app ? APP_NAMES[app] : "Sharpen"}</strong>
    </Link>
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
  const missing = error instanceof ApiError && error.status === 404;
  useInlineFailure(error.message);
  return (
    <div className="failure" role="alert">
      <p>{error.message}</p>
      {action ??
        (!missing && retry && (
          <Button onClick={retry}>
            <RotateCw size={16} aria-hidden /> Retry
          </Button>
        ))}
    </div>
  );
}

/** Catches a render crash anywhere below it and shows the shared Failure, never React's error screen. */
export class ErrorBoundary extends Component<
  { children: ReactNode },
  { error?: Error }
> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return <Crashed />;
  }
}

/** What a crashed page shows in place of React's or the router's own error screen. */
export function Crashed() {
  return (
    <div className="app-page">
      <Failure
        error={new Error("Something went wrong.")}
        action={
          <Button onClick={() => location.reload()}>
            <RotateCw size={16} aria-hidden /> Try again
          </Button>
        }
      />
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

/** The team colour token's value in styles.css; a test keeps the two equal. */
export const TEAM_COLOR_FALLBACK = "#c9fa3d";

/* One tone map and one status vocabulary */

/** Every state a badge can show, with its words. Add a state here and in BADGE_TONE; nothing else maps a state to a colour. */
const STATUS_LABEL = {
  "in-progress": "In progress",
  sharpened: "Sharpened",
  "not-sharpened": "Not sharpened",
  low: "Low",
  empty: "Empty",
  full: "Full",
  cancelled: "Cancelled",
  postponed: "Postponed",
  "post-failed": POST_FAILED_LABEL,
  retrying: "Retrying",
  held: "Held",
  "no-channel": "No channel",
  conflict: "Conflict",
  "not-linked": "Not linked",
  "not-on-team": "Not on team",
  "not-in-season": "Not in season",
  "likely-suspension": "Likely suspension",
  suspended: "Suspended",
  "not-on-league": "Not on league",
  ignored: "Ignored",
  revoked: "Revoked",
  "update-failed": "Update failed",
  stale: "Stale",
  "no-roles": "No roles",
  "cant-post": "Can't post",
  unregistered: "Unregistered",
  paused: "Paused",
  "module-broken": "Module broken",
  public: "Public",
  "no-access": "No access",
  "pin-failed": "Pin failed",
  failed: "Failed",
  missing: "Missing",
  "sheet-differs": "Sheet totals differ",
  "no-thread": NO_THREAD,
  "cant-add": CANT_ADD,
  "no-link": "No link",
  "no-image": "No image",
  "upload-only": "League has no logo",
  "not-in-discord": "Not in Discord",
} as const;

/** A state a badge can show. */
export type BadgeState = keyof typeof STATUS_LABEL;

/** Amber: the reader must act (Empty included: it is not a failure). Red: something failed. In progress and Retrying are neutral. Neutral: a fact or an outcome. Green: completed work only. */
const BADGE_TONE: Record<BadgeState, Tone> = {
  "in-progress": "neutral",
  sharpened: "success",
  "not-sharpened": "neutral",
  low: "warning",
  empty: "warning",
  full: "neutral",
  cancelled: "neutral",
  postponed: "neutral",
  "post-failed": "error",
  retrying: "neutral",
  held: "neutral",
  "no-channel": "warning",
  conflict: "warning",
  "not-linked": "warning",
  "not-on-team": "warning",
  "not-in-season": "warning",
  "likely-suspension": "warning",
  suspended: "neutral",
  "not-on-league": "neutral",
  ignored: "neutral",
  revoked: "neutral",
  "update-failed": "error",
  stale: "warning",
  "no-roles": "warning",
  "cant-post": "error",
  unregistered: "neutral",
  paused: "neutral",
  "module-broken": "error",
  public: "warning",
  "no-access": "error",
  "pin-failed": "error",
  failed: "error",
  missing: "warning",
  "sheet-differs": "warning",
  "no-thread": "warning",
  "cant-add": "warning",
  "no-link": "neutral",
  "no-image": "neutral",
  "upload-only": "neutral",
  "not-in-discord": "warning",
};

/** The one function that maps a state to a badge tone (list standard rule 4). A quantity ("2 overlaps", "10 passes") is a neutral badge or plain text, never a state. */
export function badgeTone(state: BadgeState): Tone {
  return BADGE_TONE[state];
}

/** The states in one list, for tests and pickers. */
export const BADGE_STATES = Object.keys(BADGE_TONE) as BadgeState[];

export const STATUS = Object.fromEntries(
  BADGE_STATES.map((state) => [
    state,
    { label: STATUS_LABEL[state], tone: BADGE_TONE[state] },
  ]),
) as { [K in BadgeState]: { label: string; tone: Tone } };

export type Status = BadgeState;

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

export function StatusBadge({
  status,
  children,
}: {
  status: Status;
  children?: ReactNode;
}) {
  return (
    <Badge tone={STATUS[status].tone}>{children ?? STATUS[status].label}</Badge>
  );
}

export function ReservationRow({
  slot,
  name,
  meta,
  hollow,
  status,
  render,
  onClick,
}: {
  slot?: ReactNode;
  name: ReactNode;
  meta?: ReactNode;
  hollow?: ReactNode;
  status?: Status | ReactNode;
  render?: ReactElement<{ className?: string; children?: ReactNode }>;
  onClick?: () => void;
}) {
  const content = (
    <>
      <span className="slot-number">{slot}</span>
      <span className="reservation-row-label">
        <strong>{name}</strong>
        {meta && <span>{meta}</span>}
      </span>
      {hollow ?? <span />}
      {typeof status === "string" && status in STATUS ? (
        <StatusBadge status={status as Status} />
      ) : (
        (status ?? <span />)
      )}
    </>
  );
  if (render)
    return cloneElement(render, {
      className: `reservation-row ${render.props.className ?? ""}`,
      children: content,
    });
  if (onClick)
    return (
      <button type="button" className="reservation-row" onClick={onClick}>
        {content}
      </button>
    );
  return <div className="reservation-row">{content}</div>;
}

export function Avatar({
  name,
  src,
  size = 30,
}: {
  name: string;
  src?: string | null;
  size?: number;
}) {
  const [failed, setFailed] = useState<string>();
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
  return src && src !== failed ? (
    <img
      className="avatar"
      src={src}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      onError={() => setFailed(src)}
    />
  ) : (
    <span
      className="avatar"
      aria-hidden
      style={{ width: size, height: size, fontSize: size * 0.43 }}
    >
      {initials || "–"}
    </span>
  );
}

/* Forms */

type FieldChild = ReactElement<{
  id?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}>;

function validityMessage(control: HTMLInputElement) {
  const { validity } = control;
  const custom = control.dataset.invalid;
  if (custom && !validity.valueMissing) return custom;
  if (validity.valueMissing) return "Required.";
  if (validity.rangeUnderflow) return `Minimum ${control.min}.`;
  if (validity.rangeOverflow) return `Maximum ${control.max}.`;
  if (validity.tooShort) return `At least ${control.minLength} characters.`;
  if (validity.tooLong) return `At most ${control.maxLength} characters.`;
  if (validity.stepMismatch || validity.badInput) return "Invalid value.";
  if (validity.typeMismatch || validity.patternMismatch)
    return "Invalid format.";
  return control.validationMessage;
}

/** A labelled control with an optional unit suffix and an inline error. */
export function Field({
  label,
  children,
  className = "",
  error,
  suffix,
}: {
  label: string;
  children: FieldChild;
  className?: string;
  error?: string | null;
  suffix?: ReactNode;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [invalid, setInvalid] = useState("");
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    function report(event: Event) {
      const control = event.target as HTMLInputElement;
      if (control.id !== id) return;
      event.preventDefault();
      setInvalid(validityMessage(control));
    }
    function clear(event: Event) {
      const control = event.target as HTMLInputElement;
      if (control.id === id && control.validity.valid) setInvalid("");
    }
    node.addEventListener("invalid", report, true);
    node.addEventListener("input", clear);
    node.addEventListener("change", clear);
    return () => {
      node.removeEventListener("invalid", report, true);
      node.removeEventListener("input", clear);
      node.removeEventListener("change", clear);
    };
  }, [id]);
  const message = error || invalid;
  const describedBy =
    [
      children.props["aria-describedby"],
      suffix ? `${id}-suffix` : "",
      message ? `${id}-error` : "",
    ]
      .filter(Boolean)
      .join(" ") || undefined;
  const control = cloneElement(children, {
    id,
    "aria-invalid": message ? true : children.props["aria-invalid"],
    "aria-describedby": describedBy,
  });
  return (
    <div className={`field ${className}`} ref={root}>
      <label htmlFor={id}>{label}</label>
      {suffix ? (
        <div className="field-control">
          {control}
          <span className="field-suffix" id={`${id}-suffix`}>
            {suffix}
          </span>
        </div>
      ) : (
        control
      )}
      {message && (
        <p className="field-error" id={`${id}-error`}>
          {message}
        </p>
      )}
    </div>
  );
}

/**
 * A form with native bubbles off. Invalid controls report inline through
 * Field, and the first one takes focus.
 */
export function Form({
  onSubmit,
  noValidate = true,
  ...props
}: ComponentProps<"form">) {
  return (
    <form
      {...props}
      noValidate={noValidate}
      onSubmit={(event) => {
        const form = event.currentTarget;
        if (!form.checkValidity()) {
          event.preventDefault();
          const first = form.querySelector<HTMLElement>(
            ":is(input, select, textarea):invalid",
          );
          first?.focus();
          return;
        }
        onSubmit?.(event);
      }}
    />
  );
}

export function Options({
  options,
  empty,
  ...props
}: ComponentProps<"select"> & { options: Choice[]; empty?: string }) {
  return (
    <select {...props}>
      {empty !== undefined && <option value="">{empty}</option>}
      {options.map(({ id, name }) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </select>
  );
}

export type SelectOption = {
  value: string;
  label: string;
  content?: ReactNode;
};

/**
 * One custom select: a real label, a trigger the height of every control,
 * and a list that opens below the trigger, aligned to its start.
 */
export function SelectField({
  label,
  hideLabel = false,
  options,
  value,
  onValueChange,
  renderValue,
  name,
  required,
  disabled,
  empty,
  className = "",
}: {
  label: string;
  hideLabel?: boolean;
  options: SelectOption[];
  value: string;
  onValueChange: (value: string) => void;
  renderValue?: (value: string) => ReactNode;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  empty?: string;
  className?: string;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value);
  return (
    <div className={`field ${className}`}>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: keyboard users reach the trigger directly; the label only forwards pointer clicks. */}
      <label
        id={`${id}-label`}
        htmlFor={id}
        className={hideLabel ? "sr-only" : undefined}
        onClick={(event) => {
          event.preventDefault();
          if (disabled) return;
          trigger.current?.focus();
          setOpen(true);
        }}
      >
        {label}
      </label>
      <BaseSelect.Root
        value={value}
        onValueChange={(next) => onValueChange(next ?? "")}
        open={open}
        onOpenChange={setOpen}
        name={name}
        required={required}
        disabled={disabled}
      >
        <BaseSelect.Trigger
          ref={trigger}
          id={id}
          className="select-trigger"
          aria-labelledby={`${id}-label`}
          aria-required={required}
        >
          {renderValue ? (
            renderValue(value)
          ) : (
            <span>
              {selected?.content ?? selected?.label ?? empty ?? label}
            </span>
          )}
          <BaseSelect.Icon>
            <ChevronDown size={16} aria-hidden />
          </BaseSelect.Icon>
        </BaseSelect.Trigger>
        <BaseSelect.Portal>
          <BaseSelect.Positioner
            className="select-positioner"
            side="bottom"
            align="start"
            alignItemWithTrigger={false}
            sideOffset={4}
          >
            <BaseSelect.Popup className="select-popup">
              <BaseSelect.List>
                {!required && empty !== undefined && (
                  <BaseSelect.Item
                    value=""
                    label={empty}
                    className="select-item"
                  >
                    <BaseSelect.ItemText>{empty}</BaseSelect.ItemText>
                  </BaseSelect.Item>
                )}
                {options.map((option) => (
                  <BaseSelect.Item
                    key={option.value}
                    value={option.value}
                    label={option.label}
                    className="select-item"
                  >
                    <BaseSelect.ItemText>
                      {option.content ?? option.label}
                    </BaseSelect.ItemText>
                    <BaseSelect.ItemIndicator>
                      <Check size={15} aria-hidden />
                    </BaseSelect.ItemIndicator>
                  </BaseSelect.Item>
                ))}
              </BaseSelect.List>
            </BaseSelect.Popup>
          </BaseSelect.Positioner>
        </BaseSelect.Portal>
      </BaseSelect.Root>
    </div>
  );
}

export function RingImage({
  ring,
  size = 28,
}: {
  ring: Hollow;
  size?: number;
}) {
  return (
    <img
      src={`/ring-icons/${ring.id}.webp`}
      alt=""
      width={size}
      height={size}
    />
  );
}

export function HollowValue({
  id,
  catalog,
  empty = "—",
}: {
  id?: string | null;
  catalog: Hollow[];
  empty?: string;
}) {
  const hollow = catalog.find((entry) => entry.id === id);
  if (!hollow) return <span>{id || empty}</span>;
  return (
    <span className="hollow-value">
      <RingImage ring={hollow} />
      <span>{hollow.label}</span>
    </span>
  );
}

export function HollowSelect({
  label,
  catalog,
  value,
  onChange,
  name,
  required,
  disabled,
  empty = "Choose hollow",
  renderValue,
}: {
  label: string;
  catalog: Hollow[];
  value: string;
  onChange: (value: string) => void;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  empty?: string;
  renderValue?: (id: string) => ReactNode;
}) {
  return (
    <SelectField
      label={label}
      options={catalog.map((hollow) => ({
        value: hollow.id,
        label: hollow.label,
        content: <HollowValue id={hollow.id} catalog={catalog} />,
      }))}
      value={value}
      onValueChange={onChange}
      renderValue={
        renderValue ??
        ((id) => <HollowValue id={id} catalog={catalog} empty={empty} />)
      }
      name={name}
      required={required}
      disabled={disabled}
      empty={empty}
    />
  );
}

/* Layers */

const FIELD =
  "input:not([type='hidden'], [type='checkbox'], [type='radio'], :disabled), select:not(:disabled), textarea:not(:disabled), [role='combobox']:not([data-disabled])";
const PRIMARY = ".button--primary:not(:disabled), .button--ink:not(:disabled)";

/** The first field, else the primary action; on touch, never a text field. */
function firstTarget(
  body: HTMLElement | null,
  type: string,
): HTMLElement | true {
  if (!body) return true;
  const layer = body.parentElement ?? body;
  const field = body.querySelector<HTMLElement>(FIELD);
  const typing =
    field instanceof HTMLTextAreaElement ||
    (field instanceof HTMLInputElement &&
      !["date", "time", "datetime-local", "number"].includes(field.type));
  if (field && !(type === "touch" && typing)) return field;
  return (
    layer.querySelector<HTMLElement>(PRIMARY) ??
    body.querySelector<HTMLElement>(
      "[role='radio']:not([data-disabled]), input[type='radio']:not(:disabled)",
    ) ??
    true
  );
}

type LayerProps = {
  title: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
  wide?: boolean;
  titleContent?: ReactNode;
  footer?: ReactNode;
  initialFocus?: RefObject<HTMLElement | null>;
  className?: string;
};

function CloseButton({
  busy,
  ...props
}: ComponentProps<"button"> & { busy: boolean }) {
  return (
    <IconButton {...props} label="Close" variant="quiet" disabled={busy}>
      <X size={19} aria-hidden />
    </IconButton>
  );
}

/** Scroll only the active layer. Sticky controls may wrap, or stop sticking on short screens. */
function revealLayerFailure(layer: HTMLElement, alert: HTMLElement) {
  const bounds = layer.getBoundingClientRect();
  const sticky = (selector: string) => {
    const node = layer.querySelector<HTMLElement>(selector);
    return node && getComputedStyle(node).position === "sticky"
      ? node.getBoundingClientRect()
      : undefined;
  };
  const top = sticky(".layer-heading")?.bottom ?? bounds.top;
  const bottom =
    sticky(".layer-footer")?.top ??
    bounds.bottom - Number.parseFloat(getComputedStyle(layer).paddingBottom);
  const box = alert.getBoundingClientRect();
  const room = bottom - top - box.height;
  const gap = Math.max(0, Math.min(8, room / 2));
  if (room < 0 || box.top < top + gap) layer.scrollTop += box.top - top - gap;
  else if (box.bottom > bottom - gap)
    layer.scrollTop += box.bottom - bottom + gap;
  alert.tabIndex = -1;
  alert.focus({ preventScroll: true });
}

/** Only a new error from the current submission may take focus. Background reads leave it alone. */
function useLayerSubmission(busy: boolean) {
  const pending = useRef<(() => void) | null>(null);
  function capture(event: SyntheticEvent<HTMLElement>) {
    const layer = event.currentTarget;
    const source = event.target;
    // Portal events also bubble to any layers beneath the submitted one.
    if (busy || !(source instanceof Element) || !layer.contains(source)) return;
    // A confirm action has no form. Other buttons inside the body (pickers,
    // expandable details) must not arm the next background refresh.
    if (
      event.type === "click" &&
      !source.closest('.layer-footer button[type="button"]')
    )
      return;
    const errors = () =>
      layer.querySelectorAll<HTMLElement>(".notice--error, .failure");
    const before = new Map(
      Array.from(errors(), (node) => [node, node.textContent]),
    );
    const focused = document.activeElement;
    pending.current = () => {
      if (!layer.isConnected || layer.closest('[inert], [aria-hidden="true"]'))
        return;
      const active = document.activeElement;
      if (active !== document.body && active !== focused && active !== layer)
        return;
      for (const error of errors()) {
        if (
          before.get(error) === error.textContent ||
          !error.getClientRects().length
        )
          continue;
        revealLayerFailure(layer, error);
        break;
      }
    };
  }
  // Read the committed result, including immediate form validation without a busy phase.
  useLayoutEffect(() => {
    if (busy || !pending.current) return;
    const reveal = pending.current;
    pending.current = null;
    reveal();
  });
  return { onClickCapture: capture, onSubmitCapture: capture };
}

export function Modal({
  title,
  titleContent,
  children,
  onClose,
  busy = false,
  wide,
  footer,
  initialFocus,
  className = "",
}: LayerProps) {
  const body = useRef<HTMLDivElement>(null);
  const submission = useLayerSubmission(busy);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop forceRender className="scrim" />
        <Dialog.Viewport className="modal-viewport">
          <Dialog.Popup
            {...submission}
            className={`modal ${wide ? "modal--wide" : ""} ${className}`}
            initialFocus={
              initialFocus ?? ((type) => firstTarget(body.current, type))
            }
          >
            <header className="layer-heading">
              <Dialog.Title className={titleContent ? "sr-only" : undefined}>
                {title}
              </Dialog.Title>
              {titleContent}
              <Dialog.Close render={<CloseButton busy={busy} />} />
            </header>
            <div className="layer-body stack" ref={body}>
              {children}
            </div>
            {footer && <footer className="layer-footer">{footer}</footer>}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * A confirm step with Cancel. Danger confirms focus Cancel first, so the
 * safe action is the default.
 */
export function ConfirmDialog({
  title,
  children,
  confirm,
  cancel = "Cancel",
  tone = "primary",
  onConfirm,
  onClose,
  busy = false,
  disabled = false,
  error,
}: {
  title: string;
  children?: ReactNode;
  confirm: string;
  cancel?: string;
  tone?: "primary" | "danger";
  onConfirm: () => void;
  onClose: () => void;
  busy?: boolean;
  /** The action cannot run yet; it keeps its label. */
  disabled?: boolean;
  error?: Error | null;
}) {
  const cancelButton = useRef<HTMLButtonElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  return (
    <Modal
      title={title}
      onClose={onClose}
      busy={busy}
      className="modal--confirm"
      initialFocus={
        tone === "danger" || disabled ? cancelButton : confirmButton
      }
      footer={
        <>
          <Button ref={cancelButton} onClick={onClose} disabled={busy}>
            {cancel}
          </Button>
          <Button
            ref={confirmButton}
            variant={tone}
            onClick={onConfirm}
            disabled={busy || disabled}
          >
            {confirm}
          </Button>
        </>
      }
    >
      {children}
      {error && <Notice tone="error">{error.message}</Notice>}
    </Modal>
  );
}

export function Sheet({
  title,
  children,
  onClose,
  busy = false,
  titleContent,
  footer,
  initialFocus,
  className = "",
}: LayerProps) {
  const body = useRef<HTMLDivElement>(null);
  const submission = useLayerSubmission(busy);
  return (
    <Drawer.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <Drawer.Portal>
        <Drawer.Backdrop forceRender className="scrim" />
        <Drawer.Viewport className="sheet-viewport">
          <Drawer.Popup
            {...submission}
            className={`sheet ${className}`}
            initialFocus={
              initialFocus ?? ((type) => firstTarget(body.current, type))
            }
          >
            <header className="layer-heading">
              <Drawer.Title className={titleContent ? "sr-only" : undefined}>
                {title}
              </Drawer.Title>
              {titleContent}
              <Drawer.Close render={<CloseButton busy={busy} />} />
            </header>
            <Drawer.Content className="layer-body stack" ref={body}>
              {children}
            </Drawer.Content>
            {footer && <footer className="layer-footer">{footer}</footer>}
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

/* Access and recovery share the sign-in layout and the requested app’s crest. */

/** WebKit can leave the underlying page inert until the dismissed dialog leaves the top layer. */
export function focusAfterDialog(current: () => HTMLElement | null) {
  const target = current();
  if (!target) return;
  target.focus();
  if (document.activeElement !== document.body) return;
  const frame = requestAnimationFrame(() => {
    if (
      document.activeElement === document.body &&
      target.isConnected &&
      target === current() &&
      target.checkVisibility({
        visibilityProperty: true,
        opacityProperty: true,
      })
    )
      target.focus();
  });
  return () => cancelAnimationFrame(frame);
}

/** Focus recovery only when the page lost the previous focus target. */
export function useRecoveryFocus(enabled = true) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!enabled || document.activeElement !== document.body) return;
    return focusAfterDialog(
      () =>
        root.current?.querySelector<HTMLElement>("a[href], button:enabled") ??
        root.current,
    );
  }, [enabled]);
  return root;
}

export function AccessCard({
  title,
  children,
  onSignOut,
  signingOut = false,
}: {
  title: string;
  children?: ReactNode;
  onSignOut?: () => void;
  signingOut?: boolean;
}) {
  const actions = useRecoveryFocus();
  const address = new URL(location.pathname + location.search, location.origin);
  const app = entryApp(internalPath(address) + address.search);
  useProductTheme(app ?? "launcher");
  return (
    <div className="access-surface">
      <div className="wardrobe">
        <header className="site-top">
          <span className="site-lockup">
            <img
              src={interfaceMarkPath("launcher", "snow")}
              width={30}
              height={30}
              alt=""
            />
            Sharpen
          </span>
        </header>
        <HockeySweater app={app} />
      </div>
      <div className="entry-content">
        <main id="main" className="entry-body">
          <h1 className={title === "Sharpen" ? "sr-only" : undefined}>
            {title}
          </h1>
          <div className="access-actions" ref={actions}>
            {children}
            {onSignOut && (
              <Button onClick={onSignOut} disabled={signingOut} variant="quiet">
                Sign out
              </Button>
            )}
          </div>
        </main>
        <footer className="entry-footer">
          <nav aria-label="Legal">
            <a href={appHref("/privacy")}>Privacy</a>
            <a href={appHref("/terms")}>Terms</a>
          </nav>
        </footer>
      </div>
    </div>
  );
}

/* Tables: scroll when wide, stack in narrow containers. */

export function Table({
  label,
  headers,
  rows,
  empty = "None yet.",
  numeric = [],
  wide = false,
  widths,
}: {
  wide?: boolean;
  /** Fixed column widths, one per header, so tables stacked on a page line up; also keeps the columns down to tablet width. */
  widths?: string[];
  label: string;
  headers: string[];
  rows: { key: string | number; cells: ReactNode[]; className?: string }[];
  empty?: ReactNode;
  numeric?: number[];
}) {
  if (!rows.length) return <Empty>{empty}</Empty>;
  const align = (index: number) =>
    numeric.includes(index) ? "num" : undefined;
  return (
    <section
      className={`table-scroll ${wide ? "table-scroll--wide" : ""} ${
        widths ? "table-scroll--fixed table-scroll--roomy" : ""
      }`}
      aria-label={label}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the scroll region is keyboard scrollable.
      tabIndex={0}
    >
      <table>
        {widths && (
          <colgroup>
            {widths.map((width, index) => (
              <col key={headers[index]} style={{ inlineSize: width }} />
            ))}
          </colgroup>
        )}
        <thead>
          <tr>
            {headers.map((header, index) => (
              <th key={header} scope="col" className={align(index)}>
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, cells, className }) => (
            <tr key={key} className={className}>
              {cells.map((cell, index) =>
                index === 0 ? (
                  <th key={headers[index]} scope="row">
                    {cell}
                  </th>
                ) : (
                  <td
                    key={headers[index]}
                    className={align(index)}
                    data-label={
                      headers[index] === "Actions" ? "" : headers[index]
                    }
                  >
                    {cell}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function formData(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return new FormData(event.currentTarget);
}

const formats = new Map<string, Intl.DateTimeFormat>();
export function when(
  seconds: number | null | undefined,
  timeZone = DEFAULT_TIMEZONE,
) {
  let format = formats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    });
    formats.set(timeZone, format);
  }
  return seconds ? format.format(seconds * 1000) : "—";
}
