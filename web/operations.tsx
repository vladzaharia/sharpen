import { Temporal } from "@js-temporal/polyfill";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";
import { ChevronRight, Download, Pencil, Plus, Upload } from "lucide-react";
import { type FormEvent, Fragment, type ReactNode, useState } from "react";
import {
  CYCLES_LEFT,
  counted,
  HOLLOW_CHANGE_PASSES,
  MODULE_NAMES,
  OPEN_IN_DISCORD,
  postRetryingIn,
  sessionPostFailed,
} from "../src/copy";
import { gameDateTime } from "../src/core/game-clock";
import { moduleOn } from "../src/core/module-registry";
import { postDelivery } from "../src/core/post-state";
import { hollowLabel } from "../src/hollows";
import { parseRepeat, type RepeatRule } from "../src/recurrence";
import { sessionStatus, workEndsAt } from "../src/session-state";
import { packOf } from "../src/stick-puck/packs";
import { DEFAULT_TIMEZONE } from "../src/zones";
import { dayButtonLabel, weekday } from "./apps/calendar/dates";
import { DayBlock } from "./brand";
import { type Dashboard, dashboardQuery, settingsQuery } from "./client";
import { DashboardContent, download } from "./dashboard";
import { BookingRow, SkateList, WalkInRow } from "./event-reservations";
import { FilterBar, PageActions } from "./list";
import { Metric, OverviewDay, useOverviewGames } from "./overview";
import { RepeatFields } from "./repeat";
import { grindPaths, isGrindPath, routePaths } from "./routes";
import { RowMenu, RowMenuItem } from "./row-menu";
import { sessionStamp, sessionZone, useSessionClock } from "./session-clock";
import { ownOf } from "./settings/data";
import {
  HollowConfirmation,
  WorkControls,
  WorkPlayer,
  WorkStyles,
} from "./sharpening";
import { zoneLabel as scheduleZone } from "./team/format";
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
  StatusBadge,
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
  return (
    <DashboardContent>
      {(data) =>
        data.schedulingOnly ? (
          <Empty>Sharpening access required.</Empty>
        ) : (
          <>
            <PageHeading title="Reports" />
            <SharpeningReports data={data} standalone />
          </>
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
  const [byPerson, setByPerson] = useState(false);
  const hollows = data.hollows.filter((h) => h.enabled || h.uses || h.reserved);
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
      const safe = /^[=+\-@\t\r\n]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replaceAll('"', '""')}"`;
    };
    download(
      new Blob([rows.map((row) => row.map(cell).join(",")).join("\r\n")], {
        type: "text/csv;charset=utf-8",
      }),
      byPerson ? "sharpen-people.csv" : "sharpen-hollows.csv",
    );
  }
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
        <Button
          onClick={exportReport}
          disabled={!(byPerson ? data.people : hollows).length}
        >
          <Download size={17} aria-hidden /> Export CSV
        </Button>
      </div>
      {!byPerson ? (
        <Table
          label="Usage by hollow"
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
  if (standalone) return content;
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

type Session = Dashboard["sessions"][number];
type Booking = Session["reservations"][number];
type SessionAction =
  | { kind: "schedule" | "import" }
  | { kind: "cancel"; session: Session }
  | { kind: "edit"; session: Session }
  | { kind: "complete"; session: Session; booking: Booking; correct?: boolean }
  | { kind: "channel"; session: Session };

export function Sessions() {
  const { guild, operator } = useWorkspace();
  return (
    <DashboardContent>
      {(data) => (
        <SessionsContent
          key={`${guild}:${operator && !data.schedulingOnly}`}
          data={data}
        />
      )}
    </DashboardContent>
  );
}

const day = (seconds: number, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
  }).format(seconds * 1000);

const booked = (session: Pick<Session, "reservations" | "capacity">) =>
  `${session.reservations.length} of ${session.capacity} booked`;
const isFull = (session: Pick<Session, "reservations" | "capacity">) =>
  session.capacity > 0 && session.reservations.length >= session.capacity;

/** A session's post that has not gone out yet: still waiting for its date, retrying or failed. */
function pendingPost(session: Session, now: number) {
  if (session.cancelled) return undefined;
  if (sessionStatus(session, now) === "complete" || session.messageId)
    return undefined;
  return (
    postDelivery({
      error: session.deliveryError,
      active: session.deliveryActive,
      attempts: session.deliveryAttempts,
    }) ?? "waiting"
  );
}

/** Badges only for exceptions: Cancelled, Post failed, Retrying, Full. */
function SessionState({ session, now }: { session: Session; now: number }) {
  if (session.cancelled) return <StatusBadge status="cancelled" />;
  const delivery = pendingPost(session, now);
  if (delivery === "failed") return <StatusBadge status="post-failed" />;
  if (delivery === "retrying") return <StatusBadge status="retrying" />;
  return isFull(session) ? <StatusBadge status="full" /> : null;
}

function SessionsContent({ data }: { data: Dashboard }) {
  const { guild, operator, scheduler, serverClock } = useWorkspace();
  const search = useSearch({ strict: false });
  const { pathname } = useLocation();
  const grind = isGrindPath(pathname);
  const history = pathname === grindPaths.history;
  const scheduling =
    pathname === grindPaths.schedule || pathname === grindPaths.import;
  const [localAction, setAction] = useState<SessionAction>();
  const action: SessionAction | undefined =
    scheduling && scheduler
      ? { kind: pathname === grindPaths.import ? "import" : "schedule" }
      : localAction;
  const [term, setTerm] = useState("");
  const range = history
    ? "past"
    : grind
      ? "upcoming"
      : search.range === "past" || search.range === "upcoming"
        ? search.range
        : "all";
  const navigate = useNavigate();
  const client = useQueryClient();
  const [cancelScope, setCancelScope] = useState("one");
  const now = useSessionClock(
    data.sessions.map((session) => ({
      startsAt: session.startsAt,
      endsAt: workEndsAt(session),
      cancelled: session.cancelled,
    })),
    data.settings.timeZone,
    serverClock,
  );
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
    setAction(next);
    setCancelScope("one");
  };
  const isUpcoming = (session: Session) => workEndsAt(session) > now;
  const matching = data.sessions.filter((session) =>
    session.description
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
      if (!privateSessions && result.created !== undefined) {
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
    const detailsTo = (reservation?: string) =>
      grind ? (
        <Link
          to={
            history || session.cancelled ? grindPaths.history : routePaths.scan
          }
          search={scopedSearch(search, guild, {
            event: session.id,
            reservation,
          })}
        />
      ) : (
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
          {refused &&
          repost?.session === session &&
          (failed || delivery === "retrying") ? (
            <Notice tone={failed ? "error" : "warning"}>
              {refused.message}
            </Notice>
          ) : (
            (delivery === "failed" || delivery === "retrying") && (
              <Notice tone={delivery === "retrying" ? "warning" : "error"}>
                {delivery === "retrying"
                  ? postRetryingIn(channel ? `#${channel}` : "the channel")
                  : sessionPostFailed(channel)}
              </Notice>
            )
          )}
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
                <RowMenuItem render={detailsTo()}>
                  {grind && !history && !session.cancelled
                    ? "Open bench"
                    : "Event view"}
                </RowMenuItem>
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
              Import
            </RowMenuItem>
          </PageActions>
        )}
      </PageHeading>
      {scheduler && !privateSessions && (
        <>
          {receipt?.imported && scheduledReceipt}
          <Schedule
            key={receipt?.sequence ?? 0}
            data={data}
            now={now}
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
          {data.sessions.length > 0 && (
            <FilterBar
              search={{
                value: term,
                onChange: setTerm,
                placeholder: "Search sessions",
              }}
              segment={
                grind
                  ? undefined
                  : {
                      label: "Session dates",
                      value: range,
                      onChange: (value) =>
                        void navigate({
                          to: "/sessions",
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
          )}
          {refused &&
            !data.sessions.some(
              (session) => session.id === refused.session,
            ) && <Notice tone="error">{refused.message}</Notice>}
          {!upcoming.length && !past.length ? (
            <Empty>
              {term.trim()
                ? "No matching sessions."
                : range === "past"
                  ? "No past sessions."
                  : range === "upcoming"
                    ? "No upcoming sessions."
                    : "No sessions scheduled."}
            </Empty>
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
      {action?.kind === "cancel" && (
        <ConfirmDialog
          title="Cancel session"
          confirm="Cancel session"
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
      {action?.kind === "edit" && (
        <EditSession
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
            <Field label="Channel">
              <Options
                name="channelId"
                options={data.channels}
                empty="Choose a channel"
                defaultValue={action.session.channelId}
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

function EditSession({
  data,
  session,
  zone,
  onClose,
  save,
  busy,
  error,
}: {
  data: Dashboard;
  session: Session;
  zone: string;
  onClose: () => void;
  save: (payload: object) => Promise<void>;
  busy: boolean;
  error: Error | null;
}) {
  const start = Temporal.Instant.fromEpochMilliseconds(
    session.startsAt * 1000,
  ).toZonedDateTimeISO(zone);
  const hidden = !data.channels.some(({ id }) => id === session.channelId);
  return (
    <Modal
      title="Edit session"
      onClose={onClose}
      busy={busy}
      wide
      footer={
        <Button
          variant="primary"
          type="submit"
          form="edit-session-form"
          disabled={busy}
        >
          Save
        </Button>
      }
    >
      <Form
        id="edit-session-form"
        className="sched-grid"
        onSubmit={(event) => {
          const fields = formData(event);
          const read = (key: string) => String(fields.get(key) ?? "");
          void save({
            action: "session-edit",
            sessionId: session.id,
            description: read("description"),
            date: read("date"),
            time: read("time"),
            slots: Number(read("slots")),
            ...(!session.messageId &&
              read("channelId") &&
              read("channelId") !== session.channelId && {
                channelId: read("channelId"),
              }),
          });
        }}
      >
        <Field label="Name" className="wide">
          <input
            name="description"
            maxLength={200}
            defaultValue={session.description}
            required
          />
        </Field>
        <Field label="Date">
          <input
            name="date"
            type="date"
            defaultValue={start.toPlainDate().toString()}
            required
          />
        </Field>
        <Field label={`Time (${sessionZone(session.startsAt, zone)})`}>
          <input
            name="time"
            type="time"
            defaultValue={start.toPlainTime().toString({
              smallestUnit: "minute",
            })}
            required
          />
        </Field>
        <Field label="Slots">
          <input
            name="slots"
            type="number"
            min="1"
            max={data.settings.maxSlots}
            defaultValue={session.capacity}
            required
          />
        </Field>
        <Field label="Channel">
          <Options
            name="channelId"
            options={data.channels}
            defaultValue={hidden ? "" : session.channelId}
            empty={hidden ? "" : undefined}
            disabled={Boolean(session.messageId)}
            required={!hidden}
          />
        </Field>
        {error && (
          <div className="wide">
            <Notice tone="error">{error.message}</Notice>
          </div>
        )}
      </Form>
    </Modal>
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

function Schedule({
  now,
  receipt,
  data,
  importing,
  onClose,
  save,
  busy,
  error,
}: {
  data: Dashboard;
  now?: number;
  receipt?: ReactNode;
  importing: boolean;
  onClose: () => void;
  save: (payload: object) => Promise<void>;
  busy: boolean;
  error: Error | null;
}) {
  const [invalid, setInvalid] = useState("");
  const [date, setDate] = useState("");
  const timeZone = data.settings.timeZone ?? DEFAULT_TIMEZONE;
  const [repeat, setRepeat] = useState<RepeatRule>();
  function submit(event: FormEvent<HTMLFormElement>) {
    const fields = formData(event);
    setInvalid("");
    const read = (key: string) => String(fields.get(key) ?? "");
    try {
      const sessions = importing
        ? read("schedule")
            .split("\n")
            .map((line, index) => ({ line: line.trim(), index }))
            .filter(({ line }) => line)
            .map(({ line, index }) => {
              const parts = line.split("|").map((part) => part.trim());
              if (parts.length !== 4)
                throw new Error(
                  `Line ${index + 1}: use date | time | session | slots.`,
                );
              const [date, time, description, slots] = parts;
              if (!Number.isInteger(Number(slots)) || !slots)
                throw new Error(`Line ${index + 1}: slots must be a number.`);
              return { date, time, description, slots: Number(slots) };
            })
        : [
            {
              date: read("date"),
              time: read("time"),
              description: read("description"),
              slots: Number(read("slots")),
              priorityRoleId: read("priorityRoleId"),
              publicAt: read("publicAt").replace("T", " "),
            },
          ];
      if (repeat) parseRepeat(repeat, date);
      void save({
        action: "schedule",
        repeat: importing ? undefined : repeat,
        channelId: read("channelId"),
        daysBefore: Number(read("daysBefore")),
        sessions,
      });
    } catch (failure) {
      setInvalid(
        failure instanceof Error ? failure.message : "Invalid schedule.",
      );
    }
  }
  const lineError = invalid.startsWith("Line ") ? invalid : undefined;
  const formError = lineError ? undefined : invalid || error?.message;
  const formId = importing ? "import-form" : "schedule-form";
  const inline = now !== undefined;
  const submitButton = (
    <Button
      variant="primary"
      type="submit"
      form={formId}
      disabled={busy}
      data-tour={inline ? "sessions-schedule" : undefined}
    >
      {inline && <Plus size={18} aria-hidden />}
      {importing ? "Import" : "Schedule"}
    </Button>
  );
  const sessionFields = (
    <>
      <Field label="Name" className="wide">
        <input name="description" maxLength={200} required />
      </Field>
      <Field label="Date">
        <input
          name="date"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          required
        />
      </Field>
      <Field label={`Time (${scheduleZone(timeZone, date)})`}>
        <input name="time" type="time" required />
      </Field>
      <Field
        label="Slots"
        suffix={inline ? `of ${data.settings.maxSlots}` : undefined}
      >
        <input
          name="slots"
          type="number"
          min="1"
          max={data.settings.maxSlots}
          defaultValue={Math.min(8, data.settings.maxSlots)}
          required
        />
      </Field>
    </>
  );
  const post = (
    <Field label="Post" suffix="days before">
      <input
        name="daysBefore"
        type="number"
        min="0"
        max="60"
        defaultValue={data.settings.announcementDaysBefore}
        required
      />
    </Field>
  );
  const recurrence = (
    <RepeatFields rule={repeat} date={date} onChange={setRepeat} />
  );
  const destination = (
    <>
      <Field label="Channel" className={importing ? "" : "wide"}>
        <Options
          name="channelId"
          options={data.channels}
          empty="Default channel"
          defaultValue={data.settings.announcementChannelId}
        />
      </Field>
      {!importing && (
        <details className="priority wide">
          <summary>
            <ChevronRight size={16} className="disclosure-icon" aria-hidden />{" "}
            Priority booking
          </summary>
          <div className="sched-grid disclosure-body">
            <Field label="Role">
              <Options
                name="priorityRoleId"
                options={data.roles}
                empty="None"
                defaultValue={data.settings.priorityRoleId}
              />
            </Field>
            <Field
              label={`Opens (${scheduleZone(timeZone)})`}
              className="wide-narrow"
            >
              <input name="publicAt" type="datetime-local" />
            </Field>
          </div>
        </details>
      )}
    </>
  );
  const failure = formError && (
    <div className="wide">
      <Notice tone="error">{formError}</Notice>
    </div>
  );
  if (inline) {
    const today = gameDateTime(now, timeZone).toPlainDate();
    const days = Array.from({ length: 7 }, (_, index) =>
      today.add({ days: index }),
    );
    const range = new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      timeZone,
    }).formatRange(
      today.toZonedDateTime(timeZone).epochMilliseconds,
      today.add({ days: 6 }).toZonedDateTime(timeZone).epochMilliseconds,
    );
    return (
      <Form
        id={formId}
        className="schedule-start"
        aria-label="Schedule session"
        onSubmit={submit}
      >
        <Panel title={range}>
          <div className="schedule-days">
            {days.map((day) => (
              <Button
                key={day.toString()}
                aria-label={dayButtonLabel(day)}
                aria-pressed={date === day.toString()}
                onClick={() => setDate(day.toString())}
              >
                <DayBlock
                  weekday={weekday(day)}
                  date={day.day}
                  today={day.equals(today)}
                />
              </Button>
            ))}
          </div>
          <div className="sched-grid">
            {sessionFields}
            {recurrence}
          </div>
        </Panel>
        <section className="schedule-posting stack" aria-label="Booking post">
          <h2>Booking post</h2>
          <div className="schedule-options stack">
            {post}
            {destination}
          </div>
          {failure ?? receipt}
          {submitButton}
        </section>
      </Form>
    );
  }
  return (
    <Modal
      title={importing ? "Import schedule" : "Schedule session"}
      onClose={onClose}
      busy={busy}
      wide
      footer={submitButton}
    >
      <Form id={formId} className="sched-grid" onSubmit={submit}>
        {importing ? (
          <Field label="Sessions" className="wide" error={lineError}>
            <textarea
              name="schedule"
              rows={6}
              required
              placeholder="2030-01-05 | 18:00 | Friday game | 8"
            />
          </Field>
        ) : (
          sessionFields
        )}
        {post}
        {!importing && recurrence}
        {destination}
        {failure}
      </Form>
    </Modal>
  );
}
