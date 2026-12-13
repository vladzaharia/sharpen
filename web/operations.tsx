import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { ChevronRight, Download, Pencil, Plus, Upload } from "lucide-react";
import { type FormEvent, Fragment, useState } from "react";
import {
  CYCLES_LEFT,
  counted,
  HOLLOW_CHANGE_PASSES,
  MODULE_NAMES,
  OPEN_IN_DISCORD,
} from "../src/copy";
import { moduleOn } from "../src/core/module-registry";
import { hollowLabel } from "../src/hollows";
import {
  sessionStatus,
  WORK_GRACE_SECONDS,
  workEndsAt,
} from "../src/session-state";
import { packOf } from "../src/stick-puck/packs";
import { DEFAULT_TIMEZONE } from "../src/zones";
import { Schedule } from "./apps/sharpening/schedule";
import { EditSession } from "./apps/sharpening/session-editor";
import { GrindSessions } from "./apps/sharpening/session-list";
import {
  booked,
  PostIssue,
  pendingPost,
  type Session,
  type SessionChange,
  SessionState,
} from "./apps/sharpening/session-status";
import { DayBlock } from "./brand";
import { type Dashboard, dashboardQuery, settingsQuery } from "./client";
import { DashboardContent, download, QueryContent } from "./dashboard";
import { BookingRow, SkateList, WalkInRow } from "./event-reservations";
import { FilterBar, PageActions } from "./list";
import { Metric, OverviewDay, useOverviewGames } from "./overview";
import { grindPaths, isGrindPath } from "./routes";
import { RowMenu, RowMenuItem } from "./row-menu";
import { sessionStamp, useSessionClock } from "./session-clock";
import { ownOf } from "./settings/data";
import {
  HollowConfirmation,
  WorkControls,
  WorkPlayer,
  WorkStyles,
} from "./sharpening";
import { Segmented } from "./team/segmented";
import {
  Button,
  ConfirmDialog,
  Empty,
  Failure,
  Field,
  Form,
  formData,
  HollowValue,
  Modal,
  Notice,
  Options,
  PageHeading,
  Panel,
  Pending,
  Table,
  toast,
  when,
} from "./ui";
import { useWrite } from "./use-write";
import {
  ExternalLink,
  linkSearch,
  scopedSearch,
  TeamControl,
  useTeamOverview,
  useTeamScope,
  useWorkspace,
} from "./workspace";

export function Overview() {
  const { guild, operator, serverClock } = useWorkspace();
  const search = useSearch({ strict: false });
  const settings = useQuery(settingsQuery(guild));
  const data = settings.data;
  const teams = data?.scope === "manager" && moduleOn(data, "team");
  const ice = data?.scope === "manager" && moduleOn(data, "stick-puck");
  const sharpening = operator && !!data && moduleOn(data, "sharpening");
  const team = useTeamOverview(guild, teams);
  const scope = useTeamScope();
  const dashboard = useQuery({ ...dashboardQuery(guild), enabled: sharpening });
  const work =
    sharpening && !dashboard.data?.schedulingOnly ? dashboard.data : undefined;
  const gamesAllowed = teams && !!team.data?.manager && team.data.games;
  const games = useOverviewGames(guild, gamesAllowed && scope.ready);
  const schedule = ice && data ? ownOf(data)["ice-times"] : undefined;
  const area = packOf(schedule?.area);
  const selected = team.data?.teams?.find((t) => t.id === scope.team);
  const link = scopedSearch(search, guild);
  const zone = data?.settings.timeZone ?? DEFAULT_TIMEZONE;
  const now = useSessionClock(
    work?.sessions.map((session) => ({
      startsAt: session.startsAt,
      endsAt: workEndsAt(session),
      cancelled: session.cancelled,
    })) ?? [],
    zone,
    serverClock,
    Boolean(gamesAllowed && games.data?.games.length),
  );
  const next = work?.sessions
    .filter((session) => !session.cancelled && workEndsAt(session) > now)
    .sort((a, b) => a.startsAt - b.startsAt)[0];
  if (
    !data ||
    (teams && (team.isLoading || games.isLoading)) ||
    (sharpening && dashboard.isLoading)
  )
    return (
      <div className="app-content">
        {settings.error ? (
          <Failure
            error={settings.error}
            retry={() => void settings.refetch()}
          />
        ) : (
          <Pending page />
        )}
      </div>
    );
  if (!(teams || ice || sharpening))
    return (
      <div className="app-content">
        <PageHeading title="Overview" />
        <Empty
          action={
            <Link className="button" to="/settings" search={link}>
              Open settings
            </Link>
          }
        >
          No modules enabled.
        </Empty>
      </div>
    );
  return (
    <OverviewDay
      data={gamesAllowed && !games.error ? games.data : undefined}
      team={scope.team}
      timeZone={zone}
      now={now}
      link={(to, values) => linkSearch(search, guild, to, scope.team, values)}
      extra={{
        lowRings: work?.stats.lowRings ?? 0,
        requests: work?.requests.length ?? 0,
        likely: teams ? (team.data?.likelySuspensions ?? 0) : 0,
      }}
      control={
        teams &&
        team.data?.manager &&
        team.data.teams.length > 1 && <TeamControl teams={team.data.teams} />
      }
      session={next}
      metrics={
        <dl className="metrics" aria-label="Modules">
          {teams && (
            <Metric
              label={
                <Link to="/teams" search={link}>
                  {MODULE_NAMES.team}
                </Link>
              }
              value={
                selected?.name ??
                (team.data ? team.data.teams.length : "Unavailable")
              }
            />
          )}
          {sharpening && (
            <Metric
              label={
                <Link to="/sessions" search={link}>
                  {MODULE_NAMES.sharpening}
                </Link>
              }
              value={
                work
                  ? counted(work.stats.reservations, "reservation")
                  : "Unavailable"
              }
            />
          )}
          {ice && (
            <Metric
              label={
                <Link
                  to="/settings/$section"
                  params={{ section: "ice-times" }}
                  search={link}
                >
                  {MODULE_NAMES["stick-puck"]}
                </Link>
              }
              value={
                area
                  ? [area.name, schedule?.rinkCount].filter(Boolean).join(" · ")
                  : schedule
                    ? "No area selected"
                    : "Unavailable"
              }
            />
          )}
        </dl>
      }
    >
      {teams && team.error && (
        <Failure error={team.error} retry={() => void team.refetch()} />
      )}
      {gamesAllowed && games.error && (
        <Failure error={games.error} retry={() => void games.refetch()} />
      )}
      {teams && team.data && !gamesAllowed && (
        <Empty
          action={
            <Link className="button" to="/teams" search={link}>
              Manage teams
            </Link>
          }
        >
          No team schedule available.
        </Empty>
      )}
      {sharpening && dashboard.error && (
        <Failure
          error={dashboard.error}
          retry={() => void dashboard.refetch()}
        />
      )}
      {work && !next && (
        <Empty
          action={
            <Link className="button" to="/sessions" search={link}>
              Sessions
            </Link>
          }
        >
          No upcoming sessions.
        </Empty>
      )}
      {work && <SharpeningReports data={work} />}
    </OverviewDay>
  );
}

export function Reports() {
  const scope = useWorkspace();
  const search = useSearch({ strict: false });
  const office = useLocation({
    select: (location) => location.pathname === "/sessions",
  });
  const denied = (
    <Empty
      action={
        office &&
        scope.scheduler && (
          <Link
            className="button"
            to="/sessions"
            search={scopedSearch(search, scope.guild)}
          >
            Sessions
          </Link>
        )
      }
    >
      Sharpening access required.
    </Empty>
  );
  if (!scope.operator || !moduleOn(scope, "sharpening")) return denied;
  return (
    <DashboardContent>
      {(data) =>
        data.schedulingOnly || !moduleOn(data, "sharpening") ? (
          denied
        ) : (
          <SharpeningReports data={data} standalone />
        )
      }
    </DashboardContent>
  );
}

function SharpeningReports({
  data,
  standalone,
}: {
  data: Dashboard;
  standalone?: boolean;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const [inOverview, setInOverview] = useState(false);
  const byPerson = standalone ? search.by === "people" : inOverview;
  function setByPerson(people: boolean) {
    if (!standalone) return setInOverview(people);
    void navigate({
      to: ".",
      search: (previous) => ({ ...previous, by: people ? "people" : "hollow" }),
      replace: true,
      resetScroll: false,
    });
  }
  const hollows = data.hollows.filter(
    (h) => h.enabled || h.uses || h.reserved || h.completed,
  );
  const hollowHeaders = ["Hollow", "Reserved", "Sharpened", CYCLES_LEFT];
  function cyclesLeft(h: Dashboard["hollows"][number]) {
    return Math.max(0, (h.cycle_capacity ?? 0) - (h.cycles_used ?? 0));
  }
  function exportReport() {
    const rows = byPerson
      ? [
          [
            "Person",
            "Discord ID",
            "Reservations",
            "Cancellations",
            "Sharpened",
          ],
          ...data.people.map((p) => [
            p.name,
            p.id,
            p.reservations,
            p.cancellations,
            p.completed,
          ]),
        ]
      : [
          [...hollowHeaders, "Cycle capacity"],
          ...hollows.map((h) => [
            h.label,
            h.reserved,
            h.completed,
            cyclesLeft(h),
            h.cycle_capacity ?? 0,
          ]),
        ];
    const cell = (value: string | number) => {
      const raw = String(value);
      const safe = /^\s*[=+\-@\t\r\n]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replaceAll('"', '""')}"`;
    };
    download(
      new Blob([rows.map((row) => row.map(cell).join(",")).join("\r\n")], {
        type: "text/csv;charset=utf-8",
      }),
      byPerson ? "sharpen-people.csv" : "sharpen-hollows.csv",
    );
  }
  const downloadButton = (
    <Button
      onClick={exportReport}
      disabled={!(byPerson ? data.people : hollows).length}
    >
      <Download size={17} aria-hidden /> Export CSV
    </Button>
  );
  const content = (
    <div className="stack">
      <div className="spread report-controls">
        <Segmented label="Group by" hideLabel>
          <Button aria-pressed={!byPerson} onClick={() => setByPerson(false)}>
            By hollow
          </Button>
          <Button aria-pressed={byPerson} onClick={() => setByPerson(true)}>
            By person
          </Button>
        </Segmented>
        {!standalone && downloadButton}
      </div>
      {!byPerson ? (
        <Table
          label="Usage by hollow"
          empty="No hollow usage."
          headers={hollowHeaders}
          numeric={[1, 2, 3]}
          rows={hollows.map((h) => ({
            key: h.id,
            cells: [
              <HollowValue key="hollow" id={h.id} catalog={data.hollows} />,
              h.reserved,
              h.completed,
              `${cyclesLeft(h)} / ${h.cycle_capacity ?? 0}`,
            ],
          }))}
        />
      ) : (
        <Table
          label="Reservations by person"
          empty="No reservations or sharpenings."
          headers={["Person", "Reserved", "Cancelled", "Sharpened"]}
          numeric={[1, 2, 3]}
          rows={data.people.map((p) => ({
            key: p.id,
            cells: [
              <Link
                key="person"
                to="/profile"
                search={scopedSearch(search, guild, { id: p.id })}
              >
                {p.name}
              </Link>,
              p.reservations,
              p.cancellations,
              p.completed,
            ],
          }))}
        />
      )}
    </div>
  );
  if (standalone)
    return (
      <>
        <PageHeading title="Reports">{downloadButton}</PageHeading>
        {content}
      </>
    );
  return (
    <details className="disclosure overview-reports">
      <summary>
        <strong>Sharpening reports</strong>
        <span className="muted report-total">
          {data.stats.completed} sharpened
        </span>
        <ChevronRight className="disclosure-icon" size={17} aria-hidden />
      </summary>
      {content}
    </details>
  );
}

declare module "@tanstack/react-router" {
  interface HistoryState {
    grindChange?: { guild: string; id: string; kind: SessionChange["kind"] };
  }
}
type Booking = Session["reservations"][number];
type SessionAction =
  | { kind: "schedule" | "import" }
  | SessionChange
  | { kind: "complete"; session: Session; booking: Booking; correct?: boolean };

export function Sessions(): React.JSX.Element {
  const reports = useLocation({
    select: (location) =>
      location.pathname === "/sessions" && location.search.view === "reports",
  });
  return reports ? <Reports /> : <SessionDirectory />;
}

function SessionDirectory() {
  const { guild, operator } = useWorkspace();
  const query = useQuery({
    ...dashboardQuery(guild),
    refetchOnWindowFocus: "always",
  });
  return (
    <QueryContent query={query}>
      {(data) => (
        <SessionsContent
          key={`${guild}:${operator && !data.schedulingOnly}`}
          data={data}
        />
      )}
    </QueryContent>
  );
}

const day = (seconds: number, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
  }).format(seconds * 1000);

function SessionsContent({ data }: { data: Dashboard }) {
  const { guild, operator, scheduler, serverClock } = useWorkspace();
  const search = useSearch({ strict: false });
  const { pathname, state } = useLocation();
  const router = useRouter();
  const grind = isGrindPath(pathname);
  const history = pathname === grindPaths.history;
  const scheduling =
    pathname === grindPaths.schedule || pathname === grindPaths.import;
  const change =
    grind && state.grindChange?.guild === guild ? state.grindChange : undefined;
  const [localAction, setAction] = useState<SessionAction>();
  const active = change && data.sessions.find((item) => item.id === change.id);
  const requested: SessionAction | undefined =
    scheduling && scheduler
      ? { kind: pathname === grindPaths.import ? "import" : "schedule" }
      : !grind
        ? localAction
        : change &&
            localAction &&
            "session" in localAction &&
            change.id === localAction.session.id &&
            change.kind === localAction.kind
          ? localAction
          : active
            ? { kind: change.kind, session: active }
            : undefined;
  const [term, setTerm] = useState("");
  const range = history
    ? "past"
    : search.range === "past" || search.range === "upcoming"
      ? search.range
      : "all";
  const navigate = useNavigate();
  const client = useQueryClient();
  const [cancelScope, setCancelScope] = useState("one");
  const now = useSessionClock(
    data.sessions.flatMap((session) => [
      {
        startsAt: session.startsAt,
        endsAt: workEndsAt(session),
        cancelled: session.cancelled,
      },
      {
        startsAt: workEndsAt(session) - WORK_GRACE_SECONDS,
        endsAt: session.publishAt,
        cancelled: session.cancelled,
      },
    ]),
    data.settings.timeZone,
    serverClock,
  );
  const latest =
    requested && "session" in requested
      ? data.sessions.find((item) => item.id === requested.session.id)
      : undefined;
  const changed =
    requested &&
    "session" in requested &&
    requested.kind !== "complete" &&
    (!latest ||
      sessionStatus(latest, now) !== "scheduled" ||
      (requested.kind === "channel" &&
        (latest.messageId ||
          latest.channelId !== requested.session.channelId)) ||
      (requested.kind === "cancel" &&
        (latest.startsAt !== requested.session.startsAt ||
          latest.description !== requested.session.description)));
  const action = changed ? undefined : requested;
  const privateSessions = operator && !data.schedulingOnly;
  const [receipt, setReceipt] = useState<{
    created: number;
    sequence: number;
    imported: boolean;
  }>();
  const write = useWrite(guild, data.csrf);
  const [repost, setRepost] = useState<{ session?: Session; error: unknown }>();
  const zone = data.settings.timeZone ?? DEFAULT_TIMEZONE;
  const show = (next?: SessionAction) => {
    if (
      grind &&
      (next?.kind === "schedule" || next?.kind === "import" || scheduling)
    ) {
      void navigate({
        to:
          next?.kind === "import"
            ? grindPaths.import
            : next?.kind === "schedule"
              ? grindPaths.schedule
              : grindPaths.sessions,
        search: scopedSearch(search, guild),
        replace: scheduling,
      });
      return;
    }
    write.reset();
    setCancelScope("one");
    if (grind && next && "session" in next && next.kind !== "complete") {
      const entry = { guild, id: next.session.id, kind: next.kind };
      setAction(next);
      void navigate({
        to: ".",
        search: true,
        state: (previous) => ({ ...previous, grindChange: entry }),
        resetScroll: false,
      });
    } else if (grind && change) {
      if (router.history.location.state.grindChange?.id === change.id)
        router.history.back();
    } else setAction(next);
  };
  const isUpcoming = (session: Session) => workEndsAt(session) > now;
  const matching = data.sessions.filter((session) =>
    `${session.description} ${when(session.startsAt, zone)} ${sessionStamp(session.startsAt, zone).time}`
      .toLocaleLowerCase()
      .includes(term.trim().toLocaleLowerCase()),
  );
  const upcoming = matching
    .filter((session) => range !== "past" && isUpcoming(session))
    .sort((a, b) => a.startsAt - b.startsAt);
  const past = matching
    .filter((session) => range !== "upcoming" && !isUpcoming(session))
    .sort((a, b) => b.startsAt - a.startsAt);
  const save = async (payload: object, message: string) => {
    try {
      const result = await write.mutateAsync(payload);
      if (grind && result.created !== undefined) {
        await client.invalidateQueries(
          { queryKey: dashboardQuery(guild).queryKey },
          { cancelRefetch: false },
        );
        toast(`${counted(result.created, "session")} scheduled.`);
      } else if (!privateSessions && result.created !== undefined) {
        const created = result.created;
        const imported = action?.kind === "import";
        setReceipt((last) => ({
          created,
          imported,
          sequence: (last?.sequence ?? 0) + (imported ? 0 : 1),
        }));
      } else toast(message);
      show();
    } catch (error) {
      if (
        "action" in payload &&
        (payload.action === "session-edit" ||
          payload.action === "post-channel" ||
          payload.action === "cancel-session")
      ) {
        await client.invalidateQueries({
          queryKey: dashboardQuery(guild).queryKey,
        });
      }
      if (
        "action" in payload &&
        payload.action === "post-repost" &&
        "sessionId" in payload
      ) {
        const { queryKey } = dashboardQuery(guild);
        await client.invalidateQueries({ queryKey });
        // A refusal describes this delivery attempt only. A later authoritative read
        // replaces the row when its delivery state changes.
        const session = client
          .getQueryData(queryKey)
          ?.sessions.find((row) => row.id === payload.sessionId);
        setRepost({ session, error });
      }
    }
  };
  const scheduledReceipt = receipt && (
    <Notice tone="success">
      {counted(receipt.created, "session")} scheduled.
    </Notice>
  );
  const refused =
    write.isError &&
    write.error === repost?.error &&
    "action" in write.variables &&
    write.variables.action === "post-repost" &&
    "sessionId" in write.variables
      ? { session: write.variables.sessionId, message: write.error.message }
      : undefined;
  const renderSession = (session: Session) => {
    const detailsTo = (reservation?: string) => (
      <Link
        to="/events/$eventId"
        params={{ eventId: session.id }}
        search={scopedSearch(search, guild, { reservation })}
        aria-haspopup={reservation ? "dialog" : undefined}
      />
    );
    const stamp = sessionStamp(session.startsAt, zone);
    const scheduled = sessionStatus(session, now) === "scheduled";
    const delivery = pendingPost(session, now);
    const failed = delivery === "failed";
    const channel = data.channels.find(
      (choice) => choice.id === session.channelId,
    )?.name;
    return (
      <details
        className="session"
        key={session.id}
        data-tour={session.id === upcoming[0]?.id ? "session-first" : undefined}
        open={session.id === search.session || undefined}
      >
        <summary className="session-row">
          <DayBlock weekday={stamp.month} date={stamp.date} />
          <span className="session-line">
            <strong>{session.description}</strong>
            <span className="session-meta">
              {[
                stamp.time,
                channel && `#${channel}`,
                pendingPost(session, now) === "waiting" &&
                  `Posts ${day(session.publishAt ?? session.startsAt, zone)}`,
              ]
                .filter(Boolean)
                .map((part, index, parts) => (
                  <Fragment key={String(part)}>
                    <span>
                      {part}
                      {index < parts.length - 1 && " ·"}
                    </span>{" "}
                  </Fragment>
                ))}
            </span>
          </span>
          <span className="session-count">
            {session.cancelled ? "" : booked(session)}
          </span>
          <span className="session-badge">
            <SessionState session={session} now={now} />
          </span>
          <span className="session-last">
            <ChevronRight size={18} className="disclosure-icon" aria-hidden />
          </span>
        </summary>
        <div className="session-body stack">
          {session.reservations.length === 0 &&
            !session.unreservedWork?.length && <Empty>No reservations.</Empty>}
          {(session.reservations.length > 0 ||
            Boolean(session.unreservedWork?.length)) && (
            <SkateList actions>
              {session.reservations.map((booking) => {
                const done = Boolean(booking.completed_at);
                return (
                  <BookingRow
                    key={booking.slot}
                    booking={{
                      ...booking,
                      name: booking.player_name ?? booking.name,
                      number: booking.player_number,
                    }}
                    open={detailsTo(booking.user_id)}
                    time={`Slot ${booking.slot + 1}`}
                    action={
                      done ? (
                        <Button
                          variant="quiet"
                          onClick={() =>
                            show({
                              kind: "complete",
                              session,
                              booking,
                              correct: true,
                            })
                          }
                        >
                          Correct
                        </Button>
                      ) : (
                        !session.cancelled && (
                          <Button
                            onClick={() =>
                              show({ kind: "complete", session, booking })
                            }
                          >
                            Complete
                          </Button>
                        )
                      )
                    }
                  />
                );
              })}
              {session.unreservedWork?.map((entry) => (
                <WalkInRow
                  key={entry.user_id}
                  work={entry}
                  open={detailsTo(entry.user_id)}
                />
              ))}
            </SkateList>
          )}
          <PostIssue
            session={session}
            channel={channel}
            now={now}
            refusal={repost?.session === session ? refused?.message : undefined}
          />
          {!session.cancelled && (
            <div className="actions session-actions">
              {failed && scheduled && !session.messageId ? (
                <Button
                  variant="primary"
                  onClick={() =>
                    void save(
                      { action: "post-repost", sessionId: session.id },
                      "Reposting.",
                    )
                  }
                  disabled={write.isPending}
                >
                  Repost
                </Button>
              ) : (
                scheduled && (
                  <Button
                    variant="primary"
                    onClick={() => show({ kind: "edit", session })}
                  >
                    <Pencil size={16} aria-hidden /> Edit
                  </Button>
                )
              )}
              <RowMenu label={`More for ${session.description}`}>
                {scheduled && failed && !session.messageId && (
                  <RowMenuItem onClick={() => show({ kind: "edit", session })}>
                    Edit
                  </RowMenuItem>
                )}
                {scheduled && !session.messageId && (
                  <RowMenuItem
                    onClick={() => show({ kind: "channel", session })}
                  >
                    Change channel
                  </RowMenuItem>
                )}
                <RowMenuItem render={detailsTo()}>Event view</RowMenuItem>
                {session.messageId && (
                  <RowMenuItem
                    render={
                      <ExternalLink
                        href={`https://discord.com/channels/${session.guildId}/${session.channelId}/${session.messageId}`}
                      >
                        {OPEN_IN_DISCORD}
                      </ExternalLink>
                    }
                  />
                )}
                {scheduled && (
                  <RowMenuItem
                    destructive
                    onClick={() => show({ kind: "cancel", session })}
                  >
                    Cancel session
                  </RowMenuItem>
                )}
              </RowMenu>
            </div>
          )}
        </div>
      </details>
    );
  };
  if (grind && !privateSessions)
    return <Empty>Sharpening access required.</Empty>;
  if (scheduling) {
    if (!scheduler || !privateSessions)
      return <Empty>Scheduling access required.</Empty>;
    return (
      <Schedule
        key={pathname}
        placement="grind"
        data={data}
        importing={pathname === grindPaths.import}
        onClose={() => show()}
        save={(payload) => save(payload, "Sessions scheduled.")}
        busy={write.isPending}
        error={write.error}
      />
    );
  }
  const filters = data.sessions.length > 0 && (
    <FilterBar
      search={{
        value: term,
        onChange: setTerm,
        placeholder: "Search sessions",
      }}
      segment={
        history
          ? undefined
          : {
              label: "Session dates",
              value: range,
              onChange: (value) =>
                void navigate({
                  to: grind ? grindPaths.sessions : "/sessions",
                  search: scopedSearch(search, guild, {
                    range: value === "all" ? undefined : value,
                  }),
                  replace: true,
                  resetScroll: false,
                }),
              options: [
                { value: "all", label: "All" },
                { value: "upcoming", label: "Upcoming" },
                { value: "past", label: "Past" },
              ],
            }
      }
    />
  );
  const empty = (
    <Empty
      action={
        term.trim() ? (
          <Button onClick={() => setTerm("")}>Clear search</Button>
        ) : grind ? (
          <Link
            className="button"
            to={history ? grindPaths.sessions : grindPaths.walkIn}
            search={scopedSearch(search, guild)}
          >
            {history ? "Sessions" : "Walk-in"}
          </Link>
        ) : undefined
      }
    >
      {term.trim()
        ? "No matching sessions."
        : range === "past"
          ? "No past sessions."
          : range === "upcoming"
            ? "No upcoming sessions."
            : "No sessions scheduled."}
    </Empty>
  );
  return (
    <>
      <WorkStyles />
      <PageHeading title={history ? "Past sessions" : "Sessions"}>
        {scheduler && !privateSessions && (
          <Button
            aria-haspopup="dialog"
            disabled={write.isPending}
            onClick={() => show({ kind: "import" })}
          >
            <Upload size={18} aria-hidden /> Import
          </Button>
        )}
        {scheduler && privateSessions && !history && (
          <PageActions
            menuLabel={grind ? "Session tools" : undefined}
            primary={
              <Button
                variant="primary"
                data-tour="sessions-schedule"
                onClick={() => show({ kind: "schedule" })}
              >
                <Plus size={18} aria-hidden /> Schedule
              </Button>
            }
          >
            <RowMenuItem onClick={() => show({ kind: "import" })}>
              {grind ? "Import schedule" : "Import"}
            </RowMenuItem>
            {grind && (
              <RowMenuItem
                render={
                  <Link
                    to={grindPaths.reports}
                    search={scopedSearch(search, guild)}
                  />
                }
              >
                Reports
              </RowMenuItem>
            )}
          </PageActions>
        )}
      </PageHeading>
      {scheduler && !privateSessions && (
        <>
          {receipt?.imported && scheduledReceipt}
          <Schedule
            key={receipt?.sequence ?? 0}
            data={data}
            placement="inline"
            importing={false}
            receipt={!receipt?.imported && scheduledReceipt}
            onClose={() => show()}
            save={(payload) => save(payload, "Sessions scheduled.")}
            busy={write.isPending}
            error={action ? null : write.error}
          />
        </>
      )}
      {privateSessions && (
        <>
          {refused &&
            !data.sessions.some(
              (session) => session.id === refused.session,
            ) && <Notice tone="error">{refused.message}</Notice>}
          {grind ? (
            <GrindSessions
              data={data}
              now={now}
              history={history}
              upcoming={upcoming}
              past={past}
              filters={filters}
              empty={empty}
              onChange={show}
              busy={write.isPending}
              refused={
                refused && {
                  session: repost?.session,
                  message: refused.message,
                }
              }
              onRepost={(session) =>
                void save(
                  { action: "post-repost", sessionId: session.id },
                  "Reposting.",
                )
              }
            />
          ) : (
            <>
              {filters}
              {!upcoming.length && !past.length ? (
                empty
              ) : (
                <Panel className="session-list">
                  {upcoming.map(renderSession)}
                  {past.length > 0 && (
                    <>
                      {upcoming.length > 0 && (
                        <h2 className="session-group">Past</h2>
                      )}
                      {past.map(renderSession)}
                    </>
                  )}
                </Panel>
              )}
            </>
          )}
        </>
      )}
      {changed && !write.isPending && (
        <Modal
          title="Session changed"
          onClose={() => show()}
          footer={<Button onClick={() => show()}>Back</Button>}
        >
          <Notice tone="warning">
            {latest?.messageId && requested?.kind === "channel"
              ? "This announcement is already posted."
              : "Review the latest details."}
          </Notice>
        </Modal>
      )}
      {action?.kind === "cancel" && (
        <ConfirmDialog
          title="Cancel session"
          confirm={
            cancelScope === "following"
              ? "Cancel this and following"
              : "Cancel session"
          }
          cancel="Keep session"
          tone="danger"
          busy={write.isPending}
          error={write.error}
          onClose={() => show()}
          onConfirm={() =>
            void save(
              {
                action: "cancel-session",
                sessionId: action.session.id,
                scope: cancelScope,
              },
              "Session cancelled.",
            )
          }
        >
          <p>
            {action.session.description} · {when(action.session.startsAt, zone)}
          </p>
          {action.session.seriesId && (
            <Field label="Cancel">
              <select
                value={cancelScope}
                onChange={(e) => setCancelScope(e.target.value)}
              >
                <option value="one">This session</option>
                <option value="following">This and all following</option>
              </select>
            </Field>
          )}
        </ConfirmDialog>
      )}
      {action?.kind === "complete" && (
        <Completion
          booking={action.booking}
          session={action.session}
          correct={action.correct}
          data={data}
          onClose={() => show()}
          save={(payload) => save(payload, "Sharpening saved.")}
          busy={write.isPending}
          error={write.error}
        />
      )}
      {action?.kind === "edit" && latest && (
        <EditSession
          latest={latest}
          data={data}
          session={action.session}
          zone={zone}
          onClose={() => show()}
          save={(payload) => save(payload, "Session saved.")}
          busy={write.isPending}
          error={write.error}
        />
      )}
      {action?.kind === "channel" && (
        <Modal
          title="Change channel"
          onClose={() => show()}
          busy={write.isPending}
          footer={
            <Button
              variant="primary"
              type="submit"
              form="channel-form"
              disabled={write.isPending}
            >
              Change channel
            </Button>
          }
        >
          <Form
            id="channel-form"
            className="stack"
            onSubmit={(event) => {
              const fields = formData(event);
              void save(
                {
                  action: "post-channel",
                  sessionId: action.session.id,
                  channelId: String(fields.get("channelId") ?? ""),
                },
                "Channel changed.",
              );
            }}
          >
            <p>
              {action.session.description} ·{" "}
              {when(action.session.startsAt, zone)}
            </p>
            <Field label="Channel">
              <Options
                name="channelId"
                options={data.channels.filter(
                  (channel) => channel.id !== action.session.channelId,
                )}
                empty="Choose a channel"
                defaultValue=""
                required
              />
            </Field>
            {write.error && <Notice tone="error">{write.error.message}</Notice>}
          </Form>
        </Modal>
      )}
      {action && (action.kind === "schedule" || action.kind === "import") && (
        <Schedule
          data={data}
          importing={action.kind === "import"}
          onClose={() => show()}
          save={(payload) =>
            save(
              payload,
              action.kind === "import"
                ? "Schedule imported."
                : "Sessions scheduled.",
            )
          }
          busy={write.isPending}
          error={write.error}
        />
      )}
    </>
  );
}

function Completion({
  booking,
  session,
  correct,
  data,
  onClose,
  save,
  busy,
  error,
}: {
  booking: Booking;
  session: Session;
  correct?: boolean;
  data: Dashboard;
  onClose: () => void;
  save: (payload: object) => Promise<void>;
  busy: boolean;
  error: Error | null;
}) {
  const [hollow, setHollow] = useState(booking.hollow_id || "");
  const [pairs, setPairs] = useState(
    correct && booking.outcome === "sharpened" ? 0 : 1,
  );
  const [confirm, setConfirm] = useState<{
    actualHollow: string;
    cyclesPerBlade: number;
  }>();
  const [equipmentEpoch] = useState(data.equipment?.epoch);
  const name = booking.player_name || booking.name;
  const changed = pairs > 0 && hollow !== booking.hollow_id;
  const minimum = changed || booking.hollow_change ? HOLLOW_CHANGE_PASSES : 1;
  const [draft, setDraft] = useState<string>();
  const passes =
    draft ?? String(Math.max(data.settings.cyclesPerBlade, minimum));
  function submit(event: FormEvent<HTMLFormElement>) {
    const values = formData(event);
    const payload = {
      action: "complete",
      correct,
      sessionId: session.id,
      slot: booking.slot,
      profileId: booking.user_id,
      equipmentEpoch,
      actualHollow: hollow,
      pairs,
      cyclesPerBlade: pairs
        ? Math.max(Number(values.get("cyclesPerBlade")), minimum)
        : 0,
      note: values.get("note"),
      hollowChangeConfirmed: changed,
    };
    if (changed) setConfirm(payload);
    else void save(payload);
  }
  return (
    <Modal
      title={correct ? "Correct sharpening" : "Complete sharpening"}
      onClose={onClose}
      busy={busy}
      footer={
        <Button
          variant="primary"
          type="submit"
          form="completion-form"
          disabled={busy || (pairs > 0 && !hollow)}
        >
          {correct ? "Save" : "Complete"}
        </Button>
      }
    >
      <WorkPlayer
        name={name}
        number={booking.player_number}
        detail={booking.hollow_id && `${hollowLabel(booking.hollow_id)} booked`}
      />
      <Form id="completion-form" className="stack" onSubmit={submit}>
        <Field label="Result">
          <select
            name="pairs"
            value={pairs}
            onChange={(e) => setPairs(Number(e.target.value))}
            disabled={busy || correct}
          >
            <option value="1">Sharpened</option>
            <option value="0">Not sharpened</option>
          </select>
        </Field>
        {pairs > 0 && (
          <WorkControls
            catalog={data.hollows}
            hollow={hollow}
            busy={busy}
            onHollow={(value) => {
              setHollow(value);
              if (
                value !== booking.hollow_id &&
                Number(passes) > 0 &&
                Number(passes) < HOLLOW_CHANGE_PASSES
              )
                setDraft(String(HOLLOW_CHANGE_PASSES));
            }}
            minimum={minimum}
            confirmMinimum={changed}
            value={passes}
            onPasses={setDraft}
          />
        )}
        <Field label="Note">
          <input name="note" maxLength={200} />
        </Field>
        {error && !confirm && <Notice tone="error">{error.message}</Notice>}
      </Form>
      {confirm && (
        <HollowConfirmation
          name={name}
          number={booking.player_number}
          booked={booking.hollow_id}
          actual={confirm.actualHollow}
          passes={confirm.cyclesPerBlade}
          busy={busy}
          error={error}
          onClose={() => setConfirm(undefined)}
          onConfirm={() => void save(confirm)}
        />
      )}
    </Modal>
  );
}
