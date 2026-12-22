import { useQuery } from "@tanstack/react-query";
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { CalendarPlus, History, RefreshCw, ScanLine } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Action, Button } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { WALK_IN } from "../../../src/copy";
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
import { grindPaths, routePaths } from "../../routes";
import { nextRinkDay, useSessionClock } from "../../session-clock";
import { WorkChoice, type WorkTarget } from "../../sharpening";
import { Form, formData, Notice, PageHeading, when } from "../../ui";
import {
  ExternalLink,
  scopedSearch,
  signInUrl,
  useWorkspace,
} from "../../workspace";
import { rememberRun, runKey, storedRun } from "../run";
import { Glove } from "./bench/pair";
import { SessionTask, Way } from "./bench/sessions";
import { Bare, BenchState, Fault } from "./bench/state";
import { BenchView } from "./bench-view";
import { GrindPage, useBench } from "./frame";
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
  const known =
    !embedded && canRetainWork(events.error) ? events.data : undefined;
  if (!known) {
    if (embedded)
      return (
        <BenchState name={WALK_IN}>
          <Bare lines={["Open in", "browser"]}>
            <ExternalLink
              className={MAIN}
              href={appHref(
                `${pathname}?guild=${encodeURIComponent(guild)}${search.event ? `&event=${encodeURIComponent(search.event)}` : ""}`,
              )}
            >
              Open scanner in browser
            </ExternalLink>
          </Bare>
        </BenchState>
      );
    if (!events.error) return <LoadingBench />;
    return (
      <FailedBench
        error={events.error}
        retry={() => void events.refetch()}
        signIn={signInUrl(`${pathname}${searchStr}`)}
      />
    );
  }
  return (
    <WorkSurface
      walkIn={pathname === grindPaths.walkIn}
      key={[guild, code, pathname, known.operatorId].join(":")}
      data={known}
      error={events.error}
      directCode={code}
      refresh={() => void events.refetch()}
    />
  );
}

const MAIN = buttonClass({ variant: "primary", size: "big", wide: true });

function LoadingBench({ name = "Session" }: { name?: string }) {
  return (
    <BenchState name={name}>
      <span className="sr-only" role="status">
        Loading
      </span>
      <Bare skate="ghost">
        <Button variant="primary" size="big" wide disabled>
          {WALK_IN}
        </Button>
      </Bare>
    </BenchState>
  );
}

function FailedBench({
  name = "Session",
  error,
  retry,
  signIn,
  onSwitch,
}: {
  name?: string;
  error: Error;
  retry: () => void;
  signIn?: string;
  onSwitch?: () => void;
}) {
  const denied = error instanceof ApiError && error.status === 401;
  const said = error instanceof ApiError && error.status < 500 && error.message;
  return (
    <BenchState name={name}>
      {said && <Fault said={said} />}
      <Bare lines={["Not loaded"]}>
        {denied && signIn ? (
          <a className={MAIN} href={signIn}>
            Sign in
          </a>
        ) : (
          <Button variant="primary" size="big" wide onClick={retry}>
            Try again
          </Button>
        )}
        {onSwitch && (
          <Glove>
            <Action sign={<RefreshCw aria-hidden />} onClick={onSwitch}>
              Session
            </Action>
          </Glove>
        )}
      </Bare>
    </BenchState>
  );
}

/** No session to stand at: none today, or the one asked for has closed. */
function NoSession({
  sessions,
  zone,
  gone,
  onChoose,
}: {
  sessions: Sessions;
  zone?: string;
  gone: boolean;
  onChoose: (id: string) => void;
}) {
  const { guild, scheduler } = useWorkspace();
  const search = useSearch({ strict: false });
  const kept = scopedSearch(search, guild);
  return (
    <>
      <GrindPlans
        pair={{
          subject: "unattached",
          steps: [
            ...(sessions.length ? ["grind-upcoming"] : []),
            "grind-walk",
            ...walkSteps,
          ],
          offer: !gone,
        }}
      />
      <BenchState
        name={gone ? "Session" : "Tonight"}
        sessions={sessions}
        zone={zone}
        onChoose={onChoose}
      >
        {gone && <Fault said="This session is no longer available" />}
        <Bare
          lines={gone ? ["Closed"] : ["No sessions"]}
          skate={gone ? "off" : undefined}
        >
          <Link
            className={MAIN}
            data-tour="grind-walk"
            to={grindPaths.walkIn}
            search={kept}
          >
            {WALK_IN}
          </Link>
          <Glove>
            {scheduler && (
              <Way to={grindPaths.schedule} search={kept} sign={CalendarPlus}>
                Schedule
              </Way>
            )}
            <Way to={grindPaths.history} search={kept} sign={History}>
              Past sessions
            </Way>
          </Glove>
        </Bare>
      </BenchState>
    </>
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
  const named = directCode || unavailable ? undefined : event;
  const read = named && roster.data;
  useBench({
    waiting: read ? read.order : undefined,
    tonight: read?.order.length ? `${read.order.length} to go` : undefined,
    ahead: upcoming.filter((item) => item.startsAt > now).length,
    event: named?.id,
    name: named?.description,
    open: sessions,
    choose: chooseSessions,
  });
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
  const chooser = sessions && !unavailable && (
    <SessionTask
      sessions={available}
      current={event?.id}
      walkIn={walkIn}
      zone={data.timeZone}
      onChoose={choose}
      onNone={() => (event ? chooseWalkIn("") : closeSessions())}
      onClose={closeSessions}
    />
  );
  const warning = unavailable && (
    <Notice tone="warning">This session is no longer available.</Notice>
  );
  if (error && !event) return <FailedBench error={error} retry={refresh} />;
  if (!target || unavailable) {
    // With no session to stand at, the bar's Scan is for a Walk-in.
    if (!directCode && !unavailable && !walkIn && search.scan)
      return (
        <Navigate
          to={grindPaths.walkIn}
          search={scopedSearch(search, guild, { scan: search.scan })}
          replace
        />
      );
    if (!directCode)
      return (
        <NoSession
          sessions={available}
          zone={data.timeZone}
          gone={!!unavailable}
          onChoose={choose}
        />
      );
    const valid =
      choice?.kind === "adhoc" ||
      (choice?.kind === "event" && available.some((e) => e.id === choice.id));
    return (
      <GrindPage>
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
      <>
        {roster.error ? (
          <FailedBench
            name={event.description}
            error={roster.error}
            retry={() => void roster.refetch()}
            onSwitch={() => chooseSessions()}
          />
        ) : (
          <LoadingBench name={event.description} />
        )}
        {chooser}
      </>
    );
  // The page of one pair is still the one from before.
  const pairPage = !walkIn && !!search.reservation;
  const again = () => {
    refresh();
    if (event) void roster.refetch();
  };
  return (
    <ScannerExperience
      key={event?.id ?? "walkin"}
      bare={!directCode && !pairPage}
      guild={guild}
      servers={servers}
      target={target}
      directCode={directCode}
      roster={roster.data}
      error={workError}
      retry={again}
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
            {pairPage && event && roster.data ? (
              <BehindScanner value={actions.scanning}>
                <SessionWork
                  event={roster.data}
                  error={workError}
                  retry={again}
                  grind={actions}
                />
              </BehindScanner>
            ) : (
              <BenchView
                event={event && roster.data}
                walkIn={walkIn}
                sessions={available.filter(({ id }) => id !== event?.id)}
                zone={data.timeZone}
                now={now}
                error={workError}
                retry={again}
                actions={{ ...actions, pick }}
                resting={actions.scanning}
                onChoose={choose}
              />
            )}
            {chooser}
          </>
        );
      }}
    </ScannerExperience>
  );
}
