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
  CalendarPlus,
  Camera,
  History,
  QrCode,
  RefreshCw,
  ScanLine,
  UserPlus,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Action, Button } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { passes, WALK_IN } from "../../../src/copy";
import { clock } from "../../../src/core/game-clock";
import { workEndsAt } from "../../../src/session-state";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import {
  ApiError,
  appHref,
  type EventRoster,
  embedded,
  get,
  openOutside,
  type SharpeningEvents,
  workspaceKey,
} from "../../client";
import { canRetainWork, useEventRoster } from "../../event-reservations";
import { grindPaths, routePaths } from "../../routes";
import { nextRinkDay, useSessionClock } from "../../session-clock";
import type { WorkTarget } from "../../sharpening";
import { News } from "../../tour/news";
import {
  ExternalLink,
  scopedSearch,
  signInUrl,
  useWorkspace,
} from "../../workspace";
import { rememberRun, runKey, storedRun } from "../run";
import { BrokenWheel, inches } from "./bench/art";
import { Glove } from "./bench/pair";
import { SessionTask, Way } from "./bench/sessions";
import { Bare, BenchState, Fault } from "./bench/state";
import { BenchView, keptFor } from "./bench-view";
import { useBench } from "./frame";
import { waitingOf } from "./jobs";
import { CamPicture, FAULTS, Said } from "./scan";
import { parseCode } from "./scan-code";
import { handImage, SCAN_JOB, ScanHost } from "./scan-host";
import { LinkBody } from "./scan-link";
import { CodeTask } from "./scan-tasks";
import { GrindPlans, walkSteps } from "./work-tours";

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

/** Inside Discord there is no camera: a typed label opens in the browser. */
function CodeOutside() {
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState("");
  async function look(value: string) {
    try {
      const code = parseCode(value, location.origin);
      const { guildId } = await get<{ guildId: string }>("/api/label", {
        values: { code },
      });
      await openOutside(
        appHref(`/s/${code}?guild=${encodeURIComponent(guildId)}`),
      );
      setOpen(false);
    } catch (error) {
      setSaid((error as Error).message);
    }
  }
  return (
    <>
      <Button
        variant="secondary"
        size="big"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        Enter code
      </Button>
      {open && (
        <CodeTask
          said={said}
          onSaid={setSaid}
          onChange={() => setSaid("")}
          onCode={look}
          onClose={() => setOpen(false)}
        />
      )}
    </>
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
    if (embedded && (code || search.scan))
      return (
        <BenchState
          name="Scan label"
          sign={<ScanLine aria-hidden />}
          paint="black"
        >
          <div className="grind-scan">
            <CamPicture look="wrong" sign={Camera} />
            <Said lines={FAULTS.discord.lines}>
              <ExternalLink
                className={MAIN}
                href={appHref(
                  `${pathname}?guild=${encodeURIComponent(guild)}${search.event ? `&event=${encodeURIComponent(search.event)}` : ""}`,
                )}
              >
                Open scanner in browser
              </ExternalLink>
              <CodeOutside />
            </Said>
          </div>
        </BenchState>
      );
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

const MAIN = buttonClass(
  { variant: "primary", size: "big", wide: true },
  "grind-bench__done",
);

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
      <Bare lines={["Couldn’t load the bench"]} drawing={<BrokenWheel />}>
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

type End = { name?: string; lines: string[]; lede?: string };
/** Why the session cannot be worked on, in the words of what is known about it. */
function endOf(
  roster: EventRoster | undefined,
  error: Error | null,
  listed: Sessions[number] | undefined,
  zone: string | undefined,
): End {
  const lede = "No longer available";
  if (roster?.status === "cancelled") return { lines: ["Cancelled"], lede };
  if (error instanceof ApiError && [400, 404].includes(error.status))
    return { lines: ["Removed"], lede };
  const ends = roster ? workEndsAt(roster) : listed?.endsAt;
  if (roster || listed)
    return {
      lines: ["Closed"],
      lede: ends ? `Since ${clock(ends, zone ?? DEFAULT_TIMEZONE)}` : undefined,
    };
  return { lines: ["No longer", "available"] };
}

/** What was set on a pair when its session went away. */
function unsaved(guild: string, session?: string, roster?: EventRoster) {
  if (!session || !roster) return [];
  const { drafts } = keptFor(`${guild}:${session}`);
  return [...drafts].flatMap(([player, draft]) => {
    const pair = waitingOf(roster, player);
    if (!pair || !(draft.hollow || draft.passes || draft.note)) return [];
    return [
      [
        pair.name,
        inches(draft.hollow ?? pair.hollow_id),
        draft.passes && passes(Number(draft.passes)),
        draft.note,
      ]
        .filter(Boolean)
        .join(", "),
    ];
  });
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
  gone?: End & { unsaved: string[]; onSwitch: () => void };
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
        name={gone ? (gone.name ?? "Session") : "Tonight"}
        sessions={sessions}
        zone={zone}
        onChoose={onChoose}
      >
        <Bare
          lines={
            gone?.lines ?? [sessions.length ? "Nothing tonight" : "No sessions"]
          }
          lede={gone?.lede}
          strip={
            gone?.unsaved.length ? (
              <div className="grind-bench__unsaved">
                {gone.unsaved.map((said) => (
                  <Fault key={said} said={`Not saved: ${said}`} />
                ))}
              </div>
            ) : undefined
          }
        >
          {gone ? (
            <Button variant="primary" size="big" wide onClick={gone.onSwitch}>
              Switch session
            </Button>
          ) : (
            <Link
              className={MAIN}
              data-tour="grind-walk"
              to={grindPaths.walkIn}
              search={kept}
            >
              {WALK_IN}
            </Link>
          )}
          <Glove>
            {gone && (
              <Way to={grindPaths.walkIn} search={kept} sign={UserPlus}>
                {WALK_IN}
              </Way>
            )}
            {scheduler && (
              <Way to={grindPaths.schedule} search={kept} sign={CalendarPlus}>
                Schedule
              </Way>
            )}
            <Way to={grindPaths.history} search={kept} sign={History}>
              Sessions
            </Way>
          </Glove>
        </Bare>
      </BenchState>
      {!gone && <News app="grind" guild={guild} />}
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
  const picker = useRef<HTMLInputElement>(null);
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
  const event =
    target?.kind === "event"
      ? upcoming.find((item) => item.id === target.id)
      : undefined;
  // Asked also when it has left the list, for why it did.
  const asked = target?.kind === "event" ? target.id : "";
  const roster = useEventRoster(guild, asked, !!asked);
  // The pairs under a label that has no session yet.
  const near = directCode && !target ? (today ?? "") : "";
  const nearby = useEventRoster(guild, near, !!near);
  const workError = roster.error || error;
  // Whose pairs they were, once the session itself is gone.
  const people = useRef<EventRoster>(undefined);
  if (roster.data?.order.length) people.current = roster.data;
  const unavailable =
    target?.kind === "event" &&
    (!event ||
      (roster.error instanceof ApiError &&
        [400, 404].includes(roster.error.status)) ||
      (roster.data &&
        (!roster.data.workOpen || roster.data.status === "cancelled")));
  const listed =
    target?.kind === "event"
      ? data.events.find(({ id }) => id === target.id)
      : undefined;
  const available =
    unavailable && target?.kind === "event"
      ? upcoming.filter((item) => item.id !== target.id)
      : upcoming;
  const lost = unavailable
    ? (roster.data ?? people.current ?? listed)?.description
    : undefined;
  const named = directCode || unavailable ? undefined : event;
  const read = named && roster.data;
  useBench({
    waiting: read ? read.order : undefined,
    tonight: read?.order.length ? `${read.order.length} to go` : undefined,
    ahead: upcoming.filter((item) => item.startsAt > now).length,
    event: named?.id,
    name: named?.description ?? lost,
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
  /** For a label opened by its address, which stays in hand. */
  function workOn(next: WorkTarget) {
    rememberRun(storeKey, next, data.timeZone, serverClock);
    setTarget(next);
  }
  function choose(id: string) {
    if (directCode) {
      workOn(id ? { kind: "event", id } : { kind: "adhoc" });
      if (sessions) closeSessions();
      return;
    }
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
  const chooser = sessions && (
    <SessionTask
      sessions={available}
      current={event?.id}
      walkIn={walkIn}
      zone={data.timeZone}
      onChoose={choose}
      onNone={() =>
        directCode ? choose("") : event ? chooseWalkIn("") : closeSessions()
      }
      onClose={closeSessions}
    />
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
        <>
          <NoSession
            sessions={available}
            zone={data.timeZone}
            gone={
              unavailable
                ? {
                    ...endOf(roster.data, roster.error, listed, data.timeZone),
                    name: lost,
                    unsaved: unsaved(guild, target?.id, people.current),
                    onSwitch: () => chooseSessions(),
                  }
                : undefined
            }
            onChoose={choose}
          />
          {chooser}
        </>
      );
    const body = (
      <LinkBody
        sessions={available}
        zone={data.timeZone}
        gone={!!unavailable}
        onOpen={workOn}
      />
    );
    const sign = <QrCode aria-hidden />;
    const near = !unavailable && nearby.data?.workOpen && nearby.data;
    if (!near)
      return (
        <>
          <div className="grind-scan__bench">
            <BenchState name="Skate label" sign={sign}>
              {body}
            </BenchState>
          </div>
          {chooser}
        </>
      );
    const scan = (entry: string) =>
      void navigate({
        to: "/apps/sharpening",
        search: scopedSearch(search, guild, { event: near.id, scan: entry }),
      });
    return (
      <>
        <BenchView
          event={near}
          walkIn={false}
          sessions={[]}
          zone={data.timeZone}
          now={now}
          error={null}
          retry={refresh}
          actions={{
            onScan: () => scan("1"),
            onImage: () => picker.current?.click(),
            onCode: () => scan("code"),
            onFind: () => scan("find"),
            onSwitch: () => chooseSessions(),
            pick: () => scan("find"),
            reviewing: false,
          }}
          resting
          lead={{ id: "label", paint: "snow", sign, name: "Skate label", body }}
          onChoose={choose}
        />
        <input
          ref={picker}
          type="file"
          accept="image/*"
          className="sr-only"
          tabIndex={-1}
          aria-label="Scan label image"
          onChange={({ target }) => {
            const file = target.files?.[0];
            if (!file) return;
            handImage(file);
            scan("image");
          }}
        />
        {chooser}
      </>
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
  const again = () => {
    refresh();
    if (event) void roster.refetch();
  };
  return (
    <ScanHost
      key={event?.id ?? "walkin"}
      guild={guild}
      servers={servers}
      target={target}
      directCode={directCode}
      roster={roster.data}
      error={workError}
      retry={again}
      onStart={() => rememberRun(storeKey, target, data.timeZone, serverClock)}
      onExit={() => rememberRun(storeKey)}
    >
      {(start, pick, scan) => (
        <>
          <BenchView
            event={event && roster.data}
            walkIn={walkIn}
            sessions={available.filter(({ id }) => id !== event?.id)}
            zone={data.timeZone}
            now={now}
            error={workError}
            retry={again}
            actions={{
              onScan: () => start("camera"),
              onFind: () => start("people"),
              onImage: () => start("image"),
              onCode: () => start("code"),
              onSwitch: () => chooseSessions(),
              reviewing: scan.reviewing,
              pick,
            }}
            resting={scan.on}
            lead={
              scan.body
                ? {
                    id: SCAN_JOB,
                    paint: "black",
                    sign: <ScanLine aria-hidden />,
                    name: "Scan label",
                    body: scan.body,
                  }
                : undefined
            }
            onChoose={choose}
          />
          {chooser}
        </>
      )}
    </ScanHost>
  );
}
