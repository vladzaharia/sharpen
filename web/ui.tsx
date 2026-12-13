import { Link, type LinkComponentProps } from "@tanstack/react-router";
import { Compass, RotateCw } from "lucide-react";
import {
  Component,
  type ComponentProps,
  cloneElement,
  createContext,
  type FormEvent,
  type ReactElement,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Badge,
  Button,
  SelectField,
  type Tone,
  Failure as UiFailure,
} from "../packages/ui/src";
import { CANT_ADD, NO_THREAD, POST_FAILED_LABEL, TOUR_COPY } from "../src/copy";
import {
  APP_NAMES,
  type AppId,
  interfaceMarkPath,
} from "../src/core/app-names";
import { DEFAULT_TIMEZONE } from "../src/zones";
import { ApiError, type Hollow } from "./client";
import { useTourHere } from "./tour/context";

export {
  Badge,
  Button,
  ComponentProvider,
  ConfirmDialog,
  clearToasts,
  Empty,
  Field,
  Form,
  IconButton,
  InFlight,
  Modal,
  Notice,
  Options,
  Pagination,
  Panel,
  Pending,
  SelectField,
  type SelectOption,
  Sheet,
  Table,
  type Tone,
  toast,
} from "../packages/ui/src";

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

/** A missing record cannot be recovered by retrying the same request. */
export function Failure({
  error,
  retry,
  ...props
}: ComponentProps<typeof UiFailure>) {
  const missing = error instanceof ApiError && error.status === 404;
  return (
    <UiFailure {...props} error={error} retry={missing ? undefined : retry} />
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
