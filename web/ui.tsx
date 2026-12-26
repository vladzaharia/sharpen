import { Temporal } from "@js-temporal/polyfill";
import { Link, type LinkComponentProps } from "@tanstack/react-router";
import {
  Component,
  type ComponentProps,
  cloneElement,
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
  SelectField,
  type Tone,
  Failure as UiFailure,
  Pending as UiPending,
} from "../packages/ui/src";
import { media } from "../packages/ui/src/tokens";
import { unseenFor, waitSays } from "../packages/ui/src/wait";
import {
  CANT_ADD,
  NO_THREAD,
  POST_FAILED_LABEL,
  SCENES,
  TRAINING,
} from "../src/copy";
import { APP_NAMES, type AppId } from "../src/core/app-names";
import { awayZone, dayAndTime } from "../src/core/game-clock";
import { entryApp } from "../src/core/sweater";
import { hollowLabel } from "../src/hollows";
import { hostRole, internalPath } from "../src/hosts";
import { type Level, trainingName } from "../src/shell/level";
import { placeBeside, placeName } from "../src/shell/place-names";
import { DEFAULT_TIMEZONE } from "../src/zones";
import { ApiError, type Hollow } from "./client";
import { Onward } from "./onward";
import { ProductIcon } from "./product-icon";
import { FrameContext } from "./shell/frame";
import { onSignalBack, useOnline } from "./shell/online";
import { Scene } from "./shell/scene";
import { useTop } from "./shell/stage";
import { useMedia } from "./shell/standing";

export * from "../packages/ui/src";

/** The linked mark and wordmark in an app shell's menu. */
export function Brand({
  app,
  className,
  ...link
}: LinkComponentProps<"a"> & { app?: AppId }) {
  return (
    <Link className={className ? `brand ${className}` : "brand"} {...link}>
      <ProductIcon app={app} width="30" height="30" alt="" />
      <strong>{app ? APP_NAMES[app] : "Sharpen"}</strong>
    </Link>
  );
}

/** The header turns as the banner comes up, and not for a wait that nobody sees. */
function useFelt(waits: boolean) {
  const [felt, setFelt] = useState(false);
  useLayoutEffect(() => {
    if (!waits) return;
    const left = unseenFor();
    if (!left) setFelt(true);
    const soon = left ? setTimeout(() => setFelt(true), left) : undefined;
    return () => {
      clearTimeout(soon);
      setFelt(false);
    };
  }, [waits]);
  return felt;
}
/** The banner of a page says the place of the address, in the words of the menus. */
export function Pending({ page }: { page?: boolean }) {
  const frame = useContext(FrameContext);
  const level = frame?.level;
  // Three panes wide it starts at the very top, under the header; below that it starts beneath it.
  const under = useMedia(media.three);
  useTop(useFelt(!!page && !!frame && under) ? "accent" : null);
  return page ? <UiPending page name={placeHere(level)} /> : <UiPending />;
}
function here() {
  const url = new URL(location.href);
  const path = internalPath(url) + url.search;
  const role = hostRole(url.hostname);
  const app = entryApp(path) ?? (role === "auth" ? "auth" : "launcher");
  return [app, path] as const;
}
function placeHere(level: Level | undefined) {
  const name = placeName(...here());
  // A wait that began before the team was known keeps the name it began with.
  return name === TRAINING && level && !waitSays()?.endsWith(TRAINING)
    ? trainingName(level)
    : name;
}
/** Whether the address opens a side of Home beside the page. */
export const sideHere = () => placeBeside(...here());

/** A missing record cannot be recovered by retrying the same request. */
export function Failure({
  error,
  retry,
  ...props
}: ComponentProps<typeof UiFailure>) {
  const status = error instanceof ApiError ? error.status : undefined;
  const missing = status === 404;
  // Only a page read that found nothing leads on. A read hands in its retry; a
  // form that retries its save turns this off with `action={false}`.
  const onward = missing && !!retry;
  return (
    <UiFailure
      {...props}
      error={error}
      retry={missing ? undefined : retry}
      // `false` asks for no way on; left as is it would take the retry too.
      action={
        props.action === false
          ? undefined
          : (props.action ?? (onward ? <Onward /> : undefined))
      }
    />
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

/** What a crashed page shows in place of React's or the router's own error screen. A page whose
 * code was lost with the signal did not break: it says so and loads again when the signal returns. */
export function Crashed() {
  const online = useOnline();
  // Kept while the page stands: a new drawing as the signal returns would drop it before its turn.
  useEffect(() => onSignalBack(() => location.reload()), []);
  const shown = online ? "broke" : "offline";
  return (
    <Scene key={shown} scene={shown} words={SCENES[shown]}>
      <button
        type="button"
        className="er__btn"
        onClick={() => location.reload()}
      >
        {SCENES[shown].action}
      </button>
    </Scene>
  );
}

/** The team colour token's value in tokens-old.css; a check keeps the two equal. */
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
  ignored: "Hidden",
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
  if (!hollow)
    return <span>{id ? hollowLabel(id).replace('"', "″") : empty}</span>;
  return (
    <span className="hollow-value">
      <RingImage ring={hollow} />
      <span>{hollow.label.replace('"', "″")}</span>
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

/** "Sat Dec 26, 7:15 PM", with the zone when it is not the reader's. */
export function when(
  seconds: number | null | undefined,
  timeZone = DEFAULT_TIMEZONE,
) {
  if (!seconds) return "—";
  const zone = awayZone(seconds, timeZone, Temporal.Now.timeZoneId());
  return `${dayAndTime(seconds, Date.now() / 1000, timeZone)}${zone ? ` ${zone}` : ""}`;
}
