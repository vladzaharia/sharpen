import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";
import {
  CalendarDays,
  ClipboardList,
  Disc3,
  ReceiptText,
  ScanLine,
  SlidersHorizontal,
  UserRoundPlus,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { WALK_IN } from "../../../src/copy";
import { APP_NAMES } from "../../../src/core/app-names";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { DayBlock, SessionHero } from "../../brand";
import {
  ApiError,
  appHref,
  embedded,
  get,
  rememberServer,
  type SharpeningEvents,
  workspaceKey,
} from "../../client";
import { canRetainWork, useEventRoster } from "../../event-reservations";
import { SessionWork } from "../../event-view";
import { ListRow, RowList } from "../../list";
import { PlayerPicker } from "../../player";
import {
  nextRinkDay,
  sessionStamp,
  sessionWhen,
  useSessionClock,
} from "../../session-clock";
import { WorkChoice, WorkStyles, type WorkTarget } from "../../sharpening";
import {
  Button,
  Empty,
  Failure,
  Form,
  formData,
  Notice,
  PageHeading,
  Pending,
  Sheet,
  when,
} from "../../ui";
import {
  ExternalLink,
  scopedSearch,
  signInUrl,
  useWorkspace,
} from "../../workspace";
import { rememberRun, runKey, storedRun } from "../run";
import {
  AppHeader,
  AppNav,
  AppPage,
  AppShell,
  StaffIdentity,
  StaffServer,
} from "../shell";
import { ScannerExperience } from "./scanner";

type Sessions = SharpeningEvents["events"];

function savedTarget(saved: unknown): WorkTarget | undefined {
  const value = saved as { kind?: string; id?: unknown } | undefined;
  if (value?.kind === "adhoc") return { kind: "adhoc" };
  if (value?.kind === "event" && typeof value.id === "string")
    return { kind: "event", id: value.id };
}

function GrindHeader({
  direct,
  onSessions,
  walkIn,
  listing,
}: {
  listing?: boolean;
  direct?: boolean;
  onSessions?: () => void;
  walkIn?: boolean;
}) {
  const { guild, servers = [] } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  return (
    <AppHeader
      app="sharpening"
      context={
        <StaffServer
          servers={direct ? [] : servers}
          onSelect={(id) => {
            rememberServer(id);
            void navigate({
              to: "/apps/sharpening",
              search: scopedSearch(search, id),
            });
          }}
        />
      }
      identity={<StaffIdentity />}
      nav={
        onSessions && (
          <AppNav label={APP_NAMES.sharpening}>
            {listing ? (
              <Link
                to="/apps/sharpening"
                aria-current="page"
                search={scopedSearch(search, guild)}
                onClick={onSessions}
              >
                <ClipboardList aria-hidden />
                <span>Session</span>
              </Link>
            ) : (
              <button
                type="button"
                aria-current={walkIn ? undefined : "page"}
                aria-haspopup="dialog"
                onClick={onSessions}
              >
                <ClipboardList aria-hidden />
                <span>Session</span>
              </button>
            )}
            <Link
              to="/apps/sharpening"
              activeOptions={{ exact: true, includeSearch: true }}
              aria-current={walkIn ? "page" : undefined}
              search={scopedSearch(search, guild, { walkin: "1" })}
            >
              <UserRoundPlus aria-hidden />
              <span>{WALK_IN}</span>
            </Link>
            <Link to="/hollows" search={scopedSearch(search, guild)}>
              <Disc3 aria-hidden />
              <span>Hollows</span>
            </Link>
            <Link
              to="/sessions"
              search={scopedSearch(search, guild, { range: "past" })}
            >
              <ReceiptText aria-hidden />
              <span>History</span>
            </Link>
          </AppNav>
        )
      }
    />
  );
}

function GrindPage({
  header,
  children,
}: {
  header: ReactNode;
  children: ReactNode;
}) {
  return (
    <AppShell
      app="sharpening"
      title={APP_NAMES.sharpening}
      label={APP_NAMES.sharpening}
      header={header}
    >
      <WorkStyles />
      <AppPage>
        <div className="app-content grind-start">{children}</div>
      </AppPage>
    </AppShell>
  );
}

export function Scanner() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const { pathname, searchStr } = useLocation();
  const code = /^\/s\/([0-9A-HJKMNP-TV-Z]{12})$/i.exec(pathname)?.[1];
  const events = useQuery({
    queryKey: [...workspaceKey(guild), "sharpening-events"],
    queryFn: ({ signal }) =>
      get<SharpeningEvents>("/api/sharpening-events", { guild, signal }),
    enabled: !embedded,
    refetchOnMount: "always",
  });
  if (embedded || !events.data || !canRetainWork(events.error))
    return (
      <GrindPage header={<GrindHeader direct={Boolean(code)} />}>
        {embedded ? (
          <ExternalLink
            className="button button--primary"
            href={appHref(
              `/apps/sharpening?guild=${encodeURIComponent(guild)}${search.event ? `&event=${encodeURIComponent(search.event)}` : ""}`,
            )}
          >
            Open scanner in browser
          </ExternalLink>
        ) : events.error ? (
          events.error instanceof ApiError && events.error.status === 401 ? (
            <Failure
              error={events.error}
              action={
                <a
                  className="button button--primary"
                  href={signInUrl(`${pathname}${searchStr}`)}
                >
                  Sign in
                </a>
              }
            />
          ) : (
            <Failure
              error={
                events.error instanceof ApiError && events.error.status >= 500
                  ? new Error("Sharpen is unavailable")
                  : events.error
              }
              retry={() => void events.refetch()}
            />
          )
        ) : (
          <Pending />
        )}
      </GrindPage>
    );
  return (
    <WorkSurface
      key={[guild, code, search.walkin, events.data.operatorId].join(":")}
      data={events.data}
      error={events.error}
      directCode={code}
      refresh={() => void events.refetch()}
    />
  );
}

function SessionList({
  events,
  zone,
  onChoose,
}: {
  events: Sessions;
  zone?: string;
  onChoose: (id: string) => void;
}) {
  const listId = useId();
  if (!events.length) return <Empty>No upcoming sessions.</Empty>;
  return (
    <div className="shift-list">
      <RowList label="Upcoming sessions" cells={{ lead: true, last: true }}>
        {events.map((item) => {
          const stamp = sessionStamp(item.startsAt, zone);
          const dateId = `${listId}-${item.id}`;
          return (
            <ListRow
              key={item.id}
              name={item.description}
              lead={
                <span id={dateId}>
                  <DayBlock weekday={stamp.month} date={stamp.date} />
                </span>
              }
              meta={stamp.time}
              open={
                <button
                  type="button"
                  aria-describedby={dateId}
                  onClick={() => onChoose(item.id)}
                />
              }
            />
          );
        })}
      </RowList>
    </div>
  );
}

function UpcomingSessions({
  header,
  events,
  zone = DEFAULT_TIMEZONE,
  now,
  warning,
  onChoose,
}: {
  header: ReactNode;
  events: Sessions;
  zone?: string;
  now: number;
  warning: ReactNode;
  onChoose: (id: string) => void;
}) {
  const [first, ...later] = events;
  return (
    <AppShell
      app="sharpening"
      title={APP_NAMES.sharpening}
      label={APP_NAMES.sharpening}
      header={header}
    >
      <WorkStyles />
      <AppPage>
        {first ? (
          <SessionHero
            title={first.description}
            when={sessionWhen(first, now, zone)}
            actions={
              <Button
                variant="primary"
                className="grind-next"
                onClick={() => onChoose(first.id)}
              >
                Open session
              </Button>
            }
          />
        ) : (
          <SessionHero title="Sessions" when="No upcoming sessions." />
        )}
        {(warning || later.length > 0) && (
          <div className="app-content grind-later">
            {warning}
            {later.length > 0 && (
              <>
                <h2>Later sessions</h2>
                <SessionList events={later} zone={zone} onChoose={onChoose} />
              </>
            )}
          </div>
        )}
      </AppPage>
    </AppShell>
  );
}

function WorkSurface({
  data,
  error,
  directCode,
  refresh,
}: {
  data: SharpeningEvents;
  error: Error | null;
  directCode?: string;
  refresh: () => void;
}) {
  const { guild, servers = [], serverClock } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const storeKey = runKey("sharpening", data.operatorId, guild);
  const now = useSessionClock(data.events, data.timeZone, serverClock);
  const tomorrow = nextRinkDay(now, data.timeZone);
  const day = useRef(tomorrow);
  const upcoming = data.events
    .filter((item) => item.endsAt > now)
    .sort((a, b) => a.startsAt - b.startsAt);
  const today = upcoming.find((item) => item.startsAt < tomorrow)?.id;
  const [sessions, setSessions] = useState(false);
  const [initial, setTarget] = useState<WorkTarget | undefined>(() => {
    if (directCode)
      return storedRun(storeKey, savedTarget, data.timeZone, serverClock);
    if (search.walkin === "1") return { kind: "adhoc" };
    return today ? { kind: "event", id: today } : undefined;
  });
  // Bind automatic opening to the first eligible shift. Never retarget a selected session or edit.
  useEffect(() => {
    if (day.current !== tomorrow) {
      day.current = tomorrow;
      refresh();
    }
    if (
      !initial &&
      !directCode &&
      !search.event &&
      !search.walkin &&
      today &&
      !sessions
    )
      setTarget({ kind: "event", id: today });
  }, [
    today,
    tomorrow,
    refresh,
    initial,
    directCode,
    search.event,
    search.walkin,
    sessions,
  ]);
  const target: WorkTarget | undefined =
    !directCode && search.event ? { kind: "event", id: search.event } : initial;
  const [choice, setChoice] = useState<WorkTarget | undefined>();
  const event =
    target?.kind === "event"
      ? upcoming.find((item) => item.id === target.id)
      : undefined;
  const roster = useEventRoster(guild, event?.id ?? "", !!event);
  const unavailable =
    target?.kind === "event" &&
    (!event ||
      (roster.error instanceof ApiError &&
        [400, 404].includes(roster.error.status)) ||
      (roster.data &&
        (!roster.data.workOpen || roster.data.status === "cancelled")));
  const available =
    unavailable && target?.kind === "event"
      ? upcoming.filter((item) => item.id !== target.id)
      : upcoming;
  const header = (
    <GrindHeader
      direct={Boolean(directCode)}
      listing={!target || Boolean(unavailable)}
      onSessions={
        directCode
          ? undefined
          : !target || unavailable
            ? refresh
            : () => {
                refresh();
                setSessions(true);
              }
      }
      walkIn={target?.kind === "adhoc"}
    />
  );
  function choose(id: string) {
    setSessions(false);
    if (id !== event?.id) {
      rememberRun(storeKey);
      void navigate({
        to: "/apps/sharpening",
        search: scopedSearch(search, guild, { event: id }),
      });
    }
  }
  const list = (
    <SessionList events={available} zone={data.timeZone} onChoose={choose} />
  );
  const chooser = sessions && (
    <Sheet title="Sessions" onClose={() => setSessions(false)}>
      {list}
      {event && !unavailable && (
        <Link
          className="button"
          to="/events/$eventId"
          params={{ eventId: event.id }}
          search={scopedSearch(search, guild)}
        >
          <CalendarDays size={18} aria-hidden /> Event view
        </Link>
      )}
    </Sheet>
  );
  const warning = unavailable && (
    <Notice tone="warning">This session is no longer available.</Notice>
  );
  if (error && !event)
    return (
      <GrindPage header={header}>
        <Failure error={error} retry={refresh} />
      </GrindPage>
    );
  if (!target || unavailable) {
    if (!directCode)
      return (
        <UpcomingSessions
          header={header}
          events={available}
          zone={data.timeZone}
          now={now}
          warning={warning}
          onChoose={choose}
        />
      );
    const valid =
      choice?.kind === "adhoc" ||
      (choice?.kind === "event" && available.some((e) => e.id === choice.id));
    return (
      <GrindPage header={header}>
        <PageHeading title="Skate label" />
        {warning}
        <Form
          className="stack"
          aria-label="Open label"
          onSubmit={(submit) => {
            formData(submit);
            if (!valid || !choice) return;
            rememberRun(storeKey, choice, data.timeZone, serverClock);
            setTarget(choice);
          }}
        >
          <WorkChoice
            target={choice}
            events={available.map((e) => ({
              id: e.id,
              name: `${e.description} · ${when(e.startsAt, data.timeZone)}`,
            }))}
            onChange={setChoice}
          />
          <Button variant="primary" type="submit" disabled={!valid}>
            <ScanLine size={18} aria-hidden /> Open label
          </Button>
        </Form>
      </GrindPage>
    );
  }
  if (event && (!roster.data || !canRetainWork(roster.error)))
    return (
      <GrindPage header={header}>
        {roster.error ? (
          <Failure error={roster.error} retry={() => void roster.refetch()} />
        ) : (
          <Pending page />
        )}
        {chooser}
      </GrindPage>
    );
  function exit() {
    rememberRun(storeKey);
    if (event) {
      void navigate({
        to: "/events/$eventId",
        params: { eventId: event.id },
        search: scopedSearch(search, guild),
      });
    } else {
      void navigate({
        to: "/apps/sharpening",
        search: scopedSearch(search, guild),
      });
    }
  }
  return (
    <ScannerExperience
      key={event?.id ?? "walkin"}
      guild={guild}
      servers={servers}
      target={target}
      directCode={directCode}
      roster={roster.data}
      header={header}
      cameraHeader={<GrindHeader direct={Boolean(directCode)} />}
      onStart={() => rememberRun(storeKey, target, data.timeZone, serverClock)}
      onChange={() => {
        rememberRun(storeKey);
        if (directCode) {
          setChoice(target);
          setTarget(undefined);
        } else {
          refresh();
          setSessions(true);
        }
      }}
      onExit={exit}
    >
      {(start, pick, view) => {
        const actions = {
          onScan: () => start("camera"),
          onFind: () => start("people"),
          reviewing: view === "review",
          scanning: view !== "work",
        };
        return (
          <>
            {event && roster.data ? (
              <SessionWork
                event={roster.data}
                error={roster.error || error}
                retry={() => {
                  if (error) refresh();
                  void roster.refetch();
                }}
                grind={actions}
              />
            ) : (
              <div className="app-content grind-start">
                <header className="session-work__heading">
                  <h1>{WALK_IN}</h1>
                  <Button variant="quiet" onClick={() => start("options")}>
                    <SlidersHorizontal size={18} aria-hidden /> Options
                  </Button>
                </header>
                <Button variant="primary" onClick={actions.onScan}>
                  <ScanLine size={18} aria-hidden /> Scan label
                </Button>
                <PlayerPicker guild={guild} onPick={pick} title="Find player" />
              </div>
            )}
            {chooser}
          </>
        );
      }}
    </ScannerExperience>
  );
}
