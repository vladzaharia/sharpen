import {
  Link,
  useLocation,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { ArrowRight, ArrowUpRight, X } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { OPEN_IN_DISCORD, WALK_IN } from "../../../src/copy";
import { clock, gameDateTime } from "../../../src/core/game-clock";
import {
  sessionStatus,
  WORK_GRACE_SECONDS,
  workEndsAt,
  workOpen,
} from "../../../src/session-state";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { DayBlock, SegmentTime } from "../../brand";
import type { Dashboard } from "../../client";
import { ListRow, RowList } from "../../list";
import { grindPaths, routePaths } from "../../routes";
import { RowMenu, RowMenuItem } from "../../row-menu";
import { sessionStamp, sessionZone } from "../../session-clock";
import { zoneLabel } from "../../team/format";
import {
  Button,
  focusAfterDialog,
  IconButton,
  Notice,
  Sheet,
  StatusBadge,
  when,
} from "../../ui";
import { ExternalLink, scopedSearch, useWorkspace } from "../../workspace";
import {
  booked,
  PostIssue,
  pendingPost,
  type Session,
  type SessionChange,
  SessionState,
} from "./session-status";

declare module "@tanstack/react-router" {
  interface HistoryState {
    sessionDetail?: string;
  }
}

type Props = {
  data: Dashboard;
  now: number;
  busy: boolean;
  history: boolean;
  onChange: (change: SessionChange) => void;
  onRepost: (session: Session) => void;
  refused?: { session?: Session; message: string };
};

function sessionDestination(session: Session, now: number) {
  const live = workOpen(session, now);
  return {
    path: live ? routePaths.scan : grindPaths.history,
    label: live ? "Open session" : "View results",
  };
}

function SessionMenu({
  session,
  now,
  onChange,
  busy,
  channels,
  detail,
}: {
  session: Session;
  channels: Dashboard["channels"];
  detail?: boolean;
} & Pick<Props, "busy" | "now" | "onChange">) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const editable = sessionStatus(session, now) === "scheduled";
  if (session.cancelled || (detail && !editable)) return null;
  const target = sessionDestination(session, now);
  return (
    <RowMenu label={`More for ${session.description}`} disabled={busy}>
      {!detail && (
        <RowMenuItem
          render={
            <Link
              to={target.path}
              search={scopedSearch(search, guild, { event: session.id })}
            />
          }
        >
          {target.label}
        </RowMenuItem>
      )}
      {editable && (
        <RowMenuItem onClick={() => onChange({ kind: "edit", session })}>
          Edit session
        </RowMenuItem>
      )}
      {!detail &&
        editable &&
        !session.messageId &&
        channels.some((choice) => choice.id !== session.channelId) && (
          <RowMenuItem onClick={() => onChange({ kind: "channel", session })}>
            Change channel
          </RowMenuItem>
        )}
      {editable && (
        <RowMenuItem
          destructive
          onClick={() => onChange({ kind: "cancel", session })}
        >
          Cancel session
        </RowMenuItem>
      )}
    </RowMenu>
  );
}

function Details({
  session,
  data,
  now,
  onChange,
  onRepost,
  busy,
  refused,
}: Props & { session: Session }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const zone = data.settings.timeZone ?? DEFAULT_TIMEZONE;
  const label = (at: number) => `${clock(at, zone)} ${sessionZone(at, zone)}`;
  const date = gameDateTime(session.startsAt, zone);
  const end = workEndsAt(session) - WORK_GRACE_SECONDS;
  const delivery = pendingPost(session, now);
  const channel = data.channels.find(
    (choice) => choice.id === session.channelId,
  )?.name;
  const target = sessionDestination(session, now);
  const failed = delivery === "failed";
  const alternative = data.channels.some(
    (choice) => choice.id !== session.channelId,
  );
  return (
    <div className="grind-session" data-tour="grind-session">
      <div className="grind-timing">
        <div className="grind-timing__start">
          <strong>
            {date.toLocaleString("en-US", {
              weekday: "short",
              month: "short",
              day: "numeric",
              year:
                date.year !== gameDateTime(now, zone).year
                  ? "numeric"
                  : undefined,
            })}
          </strong>
          <SegmentTime
            time={clock(session.startsAt, zone)}
            dateTime={date.toInstant().toString()}
          />
        </div>
        <dl className="grind-preview__facts">
          <div>
            <dt>{session.cancelled ? "Session" : "Booked"}</dt>
            <dd>
              {session.cancelled ? (
                <StatusBadge status="cancelled" />
              ) : (
                `${session.reservations.length} of ${session.capacity}`
              )}
            </dd>
          </div>
          {session.slotMinutes && (
            <div>
              <dt>{session.slotMinutes} min slots</dt>
              <dd>
                Ends{" "}
                {gameDateTime(end, zone).day === date.day
                  ? label(end)
                  : when(end, zone)}
              </dd>
            </div>
          )}
          {now >= end && workOpen(session, now) && (
            <div>
              <dt>{WALK_IN} until</dt>
              <dd>{label(workEndsAt(session))}</dd>
            </div>
          )}
        </dl>
      </div>
      {!session.cancelled && (delivery || session.messageId) && (
        <section className="grind-post" aria-label="Announcement">
          <header className="grind-section-line">
            <h3>Announcement</h3>
            {channel && delivery !== "failed" && delivery !== "retrying" && (
              <span>#{channel}</span>
            )}
          </header>
          <PostIssue
            session={session}
            channel={channel}
            now={now}
            canChangeChannel={alternative}
            refusal={refused?.session === session ? refused.message : undefined}
          />
          {delivery === "waiting" &&
            session.publishAt &&
            session.publishAt > now && (
              <span>Posts {when(session.publishAt, zone)}</span>
            )}
          {session.messageId ? (
            <ExternalLink
              className="button"
              href={`https://discord.com/channels/${session.guildId}/${session.channelId}/${session.messageId}`}
            >
              {OPEN_IN_DISCORD} <ArrowUpRight size={18} aria-hidden />
            </ExternalLink>
          ) : (
            (failed || alternative) && (
              <div className="grind-post__actions">
                {failed && (
                  <Button
                    variant="primary"
                    disabled={busy}
                    onClick={() => onRepost(session)}
                  >
                    Repost
                  </Button>
                )}
                {alternative && (
                  <Button
                    disabled={busy}
                    variant={failed ? "quiet" : "secondary"}
                    onClick={() => onChange({ kind: "channel", session })}
                  >
                    Change channel
                  </Button>
                )}
              </div>
            )
          )}
        </section>
      )}
      {!session.cancelled && (
        <div className="grind-session__actions">
          <Link
            className={failed ? "button" : "button button--primary"}
            to={target.path}
            search={scopedSearch(search, guild, { event: session.id })}
            disabled={busy}
          >
            {target.label} <ArrowRight size={18} aria-hidden />
          </Link>
          <SessionMenu
            channels={data.channels}
            session={session}
            now={now}
            busy={busy}
            onChange={onChange}
            detail
          />
        </div>
      )}
    </div>
  );
}

/** One selected session, as a second column or a sheet at the same address. */
export function SessionList({
  covered,
  officeDetail,
  upcoming,
  past,
  filters,
  empty,
  ...props
}: Props & {
  covered: boolean;
  upcoming: Session[];
  past: Session[];
  filters: ReactNode;
  empty: ReactNode;
  officeDetail?: (session: Session) => ReactNode;
}) {
  const { data, history, busy, now, onChange } = props;
  const { guild } = useWorkspace();
  const route = officeDetail
    ? "/sessions"
    : history
      ? grindPaths.history
      : grindPaths.sessions;
  const search = useSearch({ strict: false });
  const own = useLocation({
    select: (location) => location.state.sessionDetail === guild,
  });
  const navigate = useNavigate();
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLElement>(null);
  const editor = useRef<HTMLElement>(null);
  const focus = useRef(false);
  const opener = useRef<string | undefined>(undefined);
  const [wide, setWide] = useState<boolean>();
  const [dismissed, setDismissed] = useState(false);
  useLayoutEffect(() => {
    // A nested edit or confirmation owns focus. Swapping the underlying
    // details column for a newly mounted sheet would cover the active draft.
    // Re-measure as soon as the action closes.
    const node = root.current;
    if (covered || !node) return;
    const measure = () =>
      setWide(
        getComputedStyle(node).getPropertyValue("--sessions-inline").trim() ===
          "1",
      );
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, [covered]);
  const selected = [...upcoming, ...past].find(
    (entry) => entry.id === search.session,
  );
  const missing =
    search.session &&
    !data.sessions.some((entry) => entry.id === search.session);
  const current =
    selected ??
    (!officeDetail && wide && !search.session && !dismissed
      ? (upcoming[0] ?? past[0])
      : undefined);
  const zone = data.settings.timeZone ?? DEFAULT_TIMEZONE;
  function close() {
    setDismissed(true);
    if (own) router.history.back();
    else
      void navigate({
        to: route,
        search: scopedSearch(search, guild, { range: search.range }),
        replace: true,
        resetScroll: false,
      });
  }
  useLayoutEffect(() => {
    // Back, Escape and a closed desktop column all return to the chosen row.
    if (selected) opener.current = selected.id;
    else if (opener.current && !search.session) {
      const id = opener.current;
      opener.current = undefined;
      if (document.activeElement === document.body)
        return focusAfterDialog(
          () =>
            list.current?.querySelector<HTMLElement>(
              `[data-session="${CSS.escape(id)}"]`,
            ) ??
            list.current?.querySelector<HTMLInputElement>("input") ??
            null,
        );
    }
  }, [selected, search.session]);
  useLayoutEffect(() => {
    if (focus.current && selected) {
      focus.current = false;
      if (wide) editor.current?.focus();
    }
    if (missing)
      list.current?.querySelector<HTMLInputElement>("input")?.focus();
  }, [wide, selected, missing]);
  const group = (sessions: Session[], label: string) => (
    <RowList label={label} cells={{ lead: true, badge: true, last: true }}>
      {sessions.map((session) => {
        const stamp = sessionStamp(session.startsAt, zone);
        const waiting =
          pendingPost(session, now) === "waiting" &&
          session.publishAt &&
          session.publishAt > now;
        const start = gameDateTime(session.startsAt, zone);
        const year =
          start.year !== gameDateTime(now, zone).year ? ` · ${start.year}` : "";
        const name = `${session.description}, ${when(session.startsAt, zone)}${year}`;
        const channel =
          officeDetail &&
          data.channels.find((item) => item.id === session.channelId)?.name;
        const weekday = start.toLocaleString("en-US", { weekday: "short" });
        return (
          <ListRow
            key={session.id}
            className={officeDetail ? "session-row list-row--wrap" : undefined}
            name={session.description}
            tour={session.id === upcoming[0]?.id ? "session-first" : undefined}
            lead={
              <DayBlock
                weekday={officeDetail ? weekday : stamp.month}
                date={stamp.date}
              />
            }
            open={
              <button
                type="button"
                aria-label={name}
                data-session={session.id}
                aria-haspopup={wide ? undefined : "dialog"}
                aria-current={session === current || undefined}
                onClick={() => {
                  if (wide && selected === session) {
                    editor.current?.focus();
                    return;
                  }
                  focus.current = true;
                  void navigate({
                    to: route,
                    search: scopedSearch(search, guild, {
                      range: search.range,
                      session: session.id,
                    }),
                    state: (prev) => ({ ...prev, sessionDetail: guild }),
                    replace: own,
                    resetScroll: false,
                  });
                }}
              />
            }
            meta={
              officeDetail
                ? [
                    clock(session.startsAt, zone).replace(":00", ""),
                    channel && `#${channel}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : [
                    `${stamp.time}${year}`,
                    waiting
                      ? `Posts ${when(session.publishAt, zone)}`
                      : !session.cancelled && booked(session),
                  ]
                    .filter(Boolean)
                    .join(" · ")
            }
            badge={
              <SessionState
                session={session}
                now={now}
                showBooked={!!officeDetail}
              />
            }
            menu={
              officeDetail || session.cancelled ? undefined : (
                <SessionMenu
                  channels={data.channels}
                  session={session}
                  onChange={onChange}
                  busy={busy}
                  now={now}
                />
              )
            }
          />
        );
      })}
    </RowList>
  );
  function months(rows: Session[], past: boolean) {
    const groups = new Map<string, Session[]>();
    for (const session of rows) {
      const month = gameDateTime(session.startsAt, zone).toLocaleString(
        "en-US",
        { month: "long", year: "numeric" },
      );
      const key = past && upcoming.length ? `Past · ${month}` : month;
      const entries = groups.get(key) ?? [];
      entries.push(session);
      groups.set(key, entries);
    }
    return [...groups].map(([label, entries]) => (
      <section key={label} className="session-month">
        <h2>
          {label} <span>{zoneLabel(zone)}</span>
        </h2>
        {group(entries, label)}
      </section>
    ));
  }
  const details =
    current &&
    (officeDetail ? (
      officeDetail(current)
    ) : (
      <Details {...props} session={current} />
    ));
  return (
    <div
      className={
        officeDetail ? "session-directory session-list" : "session-directory"
      }
      ref={root}
      data-detail={current ? true : undefined}
    >
      <section
        className="session-directory__rows"
        aria-label="Session list"
        ref={list}
      >
        {filters}
        {missing && (
          <Notice tone="warning">This session is no longer available.</Notice>
        )}
        {officeDetail ? (
          <>
            {months(upcoming, false)}
            {months(past, true)}
          </>
        ) : (
          <>
            {upcoming.length > 0 && group(upcoming, "Upcoming sessions")}
            {past.length > 0 && (
              <>
                {upcoming.length > 0 && <h2>Past</h2>}
                {group(past, "Past sessions")}
              </>
            )}
          </>
        )}
        {!upcoming.length && !past.length && empty}
      </section>
      {current &&
        (wide ? (
          <section
            className="session-directory__detail"
            aria-label={current.description}
            ref={editor}
            tabIndex={-1}
          >
            <header className="session-directory__title">
              <h2>{current.description}</h2>
              <IconButton
                label="Close session details"
                onClick={close}
                variant="quiet"
                disabled={busy}
              >
                <X size={18} aria-hidden />
              </IconButton>
            </header>
            {details}
          </section>
        ) : (
          wide === false && (
            <Sheet title={current.description} onClose={close} busy={busy}>
              {details}
            </Sheet>
          )
        ))}
    </div>
  );
}
