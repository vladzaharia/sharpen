import { useQuery } from "@tanstack/react-query";
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import {
  CalendarDays,
  ImageUp,
  Keyboard,
  ScanLine,
  SlidersHorizontal,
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
  type SharpeningEvents,
  workspaceKey,
} from "../../client";
import { canRetainWork, useEventRoster } from "../../event-reservations";
import { SessionWork } from "../../event-view";
import { ListRow, RowList } from "../../list";
import { PlayerPicker } from "../../player";
import { grindPaths, routePaths } from "../../routes";
import {
  nextRinkDay,
  sessionStamp,
  sessionWhen,
  useSessionClock,
} from "../../session-clock";
import { WorkChoice, type WorkTarget } from "../../sharpening";
import {
  Button,
  Empty,
  Failure,
  Form,
  formData,
  IconButton,
  Notice,
  PageHeading,
  Pending,
  SelectField,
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
import { AppPage, AppShell } from "../shell";
import { GrindHeader, GrindPage } from "./frame";
import { ScannerExperience } from "./scanner";
import { BehindScanner, GrindPlans, walkSteps } from "./work-tours";

declare module "@tanstack/react-router" {
  interface HistoryState {
    grindSessions?: string;
    grindScan?: string;
  }
}

type Sessions = SharpeningEvents["events"];

function savedTarget(saved: unknown): WorkTarget | undefined {
  const value = saved as { kind?: string; id?: unknown } | undefined;
  if (value?.kind === "adhoc") return { kind: "adhoc" };
  if (value?.kind === "event" && typeof value.id === "string")
    return { kind: "event", id: value.id };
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
  if (!code && pathname === routePaths.scan && search.walkin === "1")
    return (
      <Navigate
        to={grindPaths.walkIn}
        search={scopedSearch(search, guild, { event: search.event })}
        replace
      />
    );
  if (embedded || !events.data || !canRetainWork(events.error))
    return (
      <GrindPage header={<GrindHeader direct={Boolean(code)} />}>
        {embedded ? (
          <ExternalLink
            className="button button--primary"
            href={appHref(
              `${pathname}?guild=${encodeURIComponent(guild)}${search.event ? `&event=${encodeURIComponent(search.event)}` : ""}`,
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
      walkIn={pathname === grindPaths.walkIn}
      key={[guild, code, pathname, events.data.operatorId].join(":")}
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
  const { guild, scheduler } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <AppShell
      app="sharpening"
      title={APP_NAMES.sharpening}
      label={APP_NAMES.sharpening}
      header={header}
    >
      <AppPage>
        <GrindPlans
          pair={{
            subject: "unattached",
            steps: [
              ...(first ? ["grind-upcoming"] : []),
              "grind-walk",
              ...walkSteps,
            ],
            offer: !warning,
          }}
        />
        {first ? (
          <SessionHero
            title={first.description}
            when={sessionWhen(first, now, zone)}
            actions={
              <Button
                variant="primary"
                className="grind-next"
                data-tour="grind-upcoming"
                onClick={() => onChoose(first.id)}
              >
                Open session
              </Button>
            }
          />
        ) : (
          <SessionHero
            title="Sessions"
            when="No upcoming sessions."
            actions={
              <>
                <Link
                  className="button button--primary"
                  to={grindPaths.walkIn}
                  search={scopedSearch(search, guild)}
                >
                  {WALK_IN}
                </Link>
                {scheduler && (
                  <Link
                    className="button"
                    to={grindPaths.schedule}
                    search={scopedSearch(search, guild)}
                  >
                    Schedule
                  </Link>
                )}
              </>
            }
          />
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
  walkIn,
  refresh,
}: {
  data: SharpeningEvents;
  error: Error | null;
  directCode?: string;
  walkIn: boolean;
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
  const router = useRouter();
  const sessions = useLocation({
    select: (l) => l.state.grindSessions === guild,
  });
  function chooseSessions(replace = false) {
    refresh();
    void navigate({
      to: ".",
      search: true,
      hash: true,
      replace,
      state: (previous) => ({
        ...previous,
        grindSessions: guild,
        grindScan: undefined,
      }),
      resetScroll: false,
      hashScrollIntoView: false,
    });
  }
  const closeSessions = () => router.history.back();
  const [initial, setTarget] = useState<WorkTarget | undefined>(() => {
    if (directCode)
      return storedRun(storeKey, savedTarget, data.timeZone, serverClock);
    if (walkIn) return { kind: "adhoc" };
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
      !walkIn &&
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
    walkIn,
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
  const workError = roster.error || error;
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
      event={unavailable ? undefined : event?.id}
    />
  );
  function chooseWalkIn(id: string) {
    if (id === event?.id) {
      if (sessions) closeSessions();
      return;
    }
    rememberRun(storeKey);
    void navigate({
      to: grindPaths.walkIn,
      replace: sessions,
      search: scopedSearch(search, guild, { event: id || undefined }),
    });
  }
  const attachment = walkIn && (
    <div data-tour="grind-target">
      <SelectField
        label="Session"
        options={[
          { value: "", label: "No session" },
          ...available.map((item) => ({
            value: item.id,
            label: `${item.description} · ${sessionWhen({ startsAt: item.startsAt }, now, data.timeZone)}`,
          })),
        ]}
        value={search.event ?? ""}
        empty="Choose a session"
        onValueChange={chooseWalkIn}
      />
    </div>
  );
  function choose(id: string) {
    if (walkIn) return chooseWalkIn(id);
    if (id === event?.id && sessions) return closeSessions();
    if (id !== event?.id) {
      rememberRun(storeKey);
      void navigate({
        to: "/apps/sharpening",
        replace: sessions,
        search: scopedSearch(search, guild, { event: id }),
      });
    }
  }
  const list = (
    <SessionList events={available} zone={data.timeZone} onChoose={choose} />
  );
  const chooser = sessions && !unavailable && (
    <Sheet title="Sessions" onClose={closeSessions}>
      {walkIn && (
        <Button
          disabled={!event}
          onClick={() => {
            chooseWalkIn("");
          }}
        >
          No session
        </Button>
      )}
      {list}
      {event && !unavailable && (
        <Link
          className="button"
          to={grindPaths.sessions}
          replace
          search={scopedSearch(search, guild, { session: event.id })}
        >
          <CalendarDays size={18} aria-hidden /> Session details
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
  if (walkIn && unavailable)
    return (
      <GrindPage header={header}>
        <GrindPlans />
        <PageHeading title={WALK_IN} />
        {warning}
        {attachment}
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
  return (
    <ScannerExperience
      key={event?.id ?? "walkin"}
      guild={guild}
      servers={servers}
      target={target}
      directCode={directCode}
      roster={roster.data}
      error={workError}
      retry={() => {
        refresh();
        if (event) void roster.refetch();
      }}
      header={header}
      cameraHeader={<GrindHeader direct={Boolean(directCode)} camera />}
      onStart={() => rememberRun(storeKey, target, data.timeZone, serverClock)}
      onChange={() => {
        rememberRun(storeKey);
        if (directCode) {
          setChoice(target);
          setTarget(undefined);
        } else {
          chooseSessions(true);
        }
      }}
      onExit={() => rememberRun(storeKey)}
    >
      {(start, pick, view) => {
        const actions = {
          onScan: () => start("camera"),
          onFind: () => start("people"),
          onImage: () => start("image"),
          onCode: () => start("code"),
          onSwitch: () => chooseSessions(),
          reviewing: view === "review",
          scanning: view !== "work",
        };
        return (
          <>
            {!directCode &&
              view !== "review" &&
              (view !== "work" ? (
                <GrindPlans />
              ) : walkIn ? (
                <GrindPlans
                  pair={
                    workError
                      ? undefined
                      : { subject: event?.id ?? "unattached", steps: walkSteps }
                  }
                />
              ) : null)}
            {!walkIn && event && roster.data ? (
              <BehindScanner value={actions.scanning}>
                <SessionWork
                  event={roster.data}
                  error={workError}
                  retry={() => {
                    if (error) refresh();
                    void roster.refetch();
                  }}
                  grind={actions}
                />
              </BehindScanner>
            ) : (
              <div className="app-content grind-start grind-walk">
                <header className="session-work__heading">
                  <h1>{WALK_IN}</h1>
                  <IconButton
                    variant="quiet"
                    label="Options"
                    aria-haspopup="dialog"
                    onClick={() => start("options")}
                  >
                    <SlidersHorizontal size={18} aria-hidden />
                  </IconButton>
                </header>
                {attachment}
                {workError ? (
                  <Failure
                    error={workError}
                    retry={() => {
                      refresh();
                      if (event) void roster.refetch();
                    }}
                  />
                ) : (
                  <div className="grind-walk__entries">
                    <section
                      data-tour="grind-find"
                      data-tour-control="input[type=search]"
                    >
                      <h2>Find player</h2>
                      <PlayerPicker
                        guild={guild}
                        onPick={pick}
                        title="Find player"
                      />
                    </section>
                    <section
                      data-tour="grind-label-options"
                      data-tour-control=".grind-label-actions button:first-child"
                    >
                      <h2>Skate label</h2>
                      <Button variant="primary" onClick={actions.onScan}>
                        <ScanLine size={18} aria-hidden /> Scan label
                      </Button>
                      <div className="grind-label-actions">
                        <Button
                          onClick={() => start("code")}
                          aria-haspopup="dialog"
                        >
                          <Keyboard size={18} aria-hidden /> Enter code
                        </Button>
                        <Button onClick={() => start("image")}>
                          <ImageUp size={18} aria-hidden /> Scan image
                        </Button>
                      </div>
                    </section>
                  </div>
                )}
              </div>
            )}
            {chooser}
          </>
        );
      }}
    </ScannerExperience>
  );
}
