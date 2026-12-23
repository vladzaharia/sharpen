import { useSearch } from "@tanstack/react-router";
import { X } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { clock, gameDateTime } from "../../../src/core/game-clock";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { DayBlock } from "../../brand";
import type { Dashboard } from "../../client";
import { ListRow, RowList } from "../../list";
import { sessionStamp } from "../../session-clock";
import { zoneLabel } from "../../team/format";
import { focusAfterDialog, IconButton, Notice, when } from "../../ui";
import { usePageDetail } from "../../use-page-search";
import { PageSheet } from "../page-actions";
import {
  type Session,
  type SessionChange,
  SessionState,
} from "./session-status";

type Props = {
  data: Dashboard;
  now: number;
  busy: boolean;
  onChange: (change: SessionChange) => void;
  onRepost: (session: Session) => void;
  refused?: { session?: Session; message: string };
};

/** One selected session, as a second column or a sheet at the same address. */
export function SessionList({
  covered,
  officeDetail,
  upcoming,
  past,
  filters,
  term,
  empty,
  ...props
}: Props & {
  covered: boolean;
  upcoming: Session[];
  past: Session[];
  filters: ReactNode;
  term: string;
  empty: ReactNode;
  officeDetail: (session: Session) => ReactNode;
}) {
  const { data, busy, now } = props;
  const search = useSearch({ strict: false });
  const detail = usePageDetail("session");
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLElement>(null);
  const editor = useRef<HTMLElement>(null);
  const focus = useRef(false);
  const opener = useRef<string | undefined>(undefined);
  const [wide, setWide] = useState<boolean>();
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
  const current = selected;
  const zone = data.settings.timeZone ?? DEFAULT_TIMEZONE;
  function close() {
    detail.close();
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
        const start = gameDateTime(session.startsAt, zone);
        const year =
          start.year !== gameDateTime(now, zone).year ? ` · ${start.year}` : "";
        const name = `${session.description}, ${when(session.startsAt, zone)}${year}`;
        const channel = data.channels.find(
          (item) => item.id === session.channelId,
        )?.name;
        const weekday = start.toLocaleString("en-US", { weekday: "short" });
        return (
          <ListRow
            key={session.id}
            className="session-row list-row--wrap"
            name={session.description}
            tour={session.id === upcoming[0]?.id ? "session-first" : undefined}
            lead={<DayBlock weekday={weekday} date={stamp.date} />}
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
                  detail.open(session.id, { q: term || undefined });
                }}
              />
            }
            meta={[
              clock(session.startsAt, zone).replace(":00", ""),
              channel && `#${channel}`,
            ]
              .filter(Boolean)
              .join(" · ")}
            badge={<SessionState session={session} now={now} showBooked />}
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
  const details = current && officeDetail(current);
  return (
    <div
      className="session-directory session-list"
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
        {months(upcoming, false)}
        {months(past, true)}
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
            <PageSheet title={current.description} onClose={close} busy={busy}>
              {details}
            </PageSheet>
          )
        ))}
    </div>
  );
}
