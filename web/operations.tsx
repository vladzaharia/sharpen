import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { Download, Plus, Upload } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";
import { Breakdown } from "../packages/ui/src";
import { CYCLES_LEFT, counted, HOLLOW_CHANGE_PASSES } from "../src/copy";
import { gameDateTime } from "../src/core/game-clock";
import { moduleOn } from "../src/core/module-registry";
import { hollowLabel } from "../src/hollows";
import {
  matchesSessionEdit,
  sessionEditBase,
  sessionStatus,
  WORK_GRACE_SECONDS,
  workEndsAt,
} from "../src/session-state";
import { bookedWork, bookingOutcome } from "../src/sharpening/work";
import { DEFAULT_TIMEZONE } from "../src/zones";
import { bookingsLost } from "./apps/office/takes";
import { useWorkDialog } from "./apps/sharpening/dialog";
import {
  OfficeSession,
  SessionSummary,
} from "./apps/sharpening/office-session";
import { remaining } from "./apps/sharpening/rings";
import { Schedule } from "./apps/sharpening/schedule";
import { EditSession } from "./apps/sharpening/session-editor";
import { SessionList } from "./apps/sharpening/session-list";
import type { Session, SessionChange } from "./apps/sharpening/session-status";
import { ApiError, type Dashboard, dashboardQuery } from "./client";
import { download, QueryContent, QueryFailure } from "./dashboard";
import { FilterBar, PageActions } from "./list";
import { grindPaths, isGrindPath } from "./routes";
import { RowMenuItem } from "./row-menu";
import { sessionStamp, useSessionClock } from "./session-clock";
import {
  HollowConfirmation,
  WorkControls,
  WorkFacts,
  WorkPlayer,
  WorkStyles,
} from "./sharpening";
import { Segmented } from "./team/segmented";
import { useTourPlan } from "./tour/context";
import {
  Button,
  ConfirmDialog,
  Empty,
  Field,
  Form,
  formData,
  HollowValue,
  Modal,
  Notice,
  Options,
  PageHeading,
  Table,
  toast,
  when,
} from "./ui";
import { useCurrentPage } from "./use-current-page";
import { usePageQuery } from "./use-page-search";
import { useWrite } from "./use-write";
import { scopedSearch, useWorkspace } from "./workspace";

export function Reports() {
  const scope = useWorkspace();
  const search = useSearch({ strict: false });
  const office = useLocation({
    select: (location) => location.pathname === "/sessions",
  });
  const allowed = scope.operator && moduleOn(scope, "sharpening");
  const query = useQuery({
    ...dashboardQuery(scope.guild),
    enabled: allowed,
    refetchOnWindowFocus: "always",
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
  if (!allowed) return denied;
  // A failed refresh must not leave a private report available for export.
  if (query.error)
    return (
      <QueryFailure error={query.error} retry={() => void query.refetch()} />
    );
  return (
    <QueryContent query={query}>
      {(data) =>
        data.schedulingOnly || !moduleOn(data, "sharpening") ? (
          denied
        ) : (
          <SharpeningReports data={data} />
        )
      }
    </QueryContent>
  );
}

const percentage = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 1,
});

function SharpeningReports({ data }: { data: Dashboard }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const byPerson = search.by === "people";
  function setByPerson(people: boolean) {
    if (people === byPerson) return;
    void navigate({
      to: ".",
      search: (previous) => ({ ...previous, by: people ? "people" : "hollow" }),
      resetScroll: false,
    });
  }
  const hollows = data.hollows.filter(
    (h) => h.enabled || h.uses || h.reserved || h.completed,
  );
  const sharpened = hollows
    .filter((ring) => ring.completed > 0)
    .sort((a, b) => b.completed - a.completed);
  const byHollow = sharpened
    .slice(0, sharpened.length > 4 ? 3 : 4)
    .map(({ id, label, completed }) => ({ key: id, label, value: completed }));
  if (sharpened.length > 4)
    byHollow.push({
      key: "other-hollows",
      label: "Other hollows",
      value: sharpened
        .slice(3)
        .reduce((total, ring) => total + ring.completed, 0),
    });
  const total = byHollow.reduce((sum, item) => sum + item.value, 0);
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
  const served = data.people.filter((person) => person.completed > 0).length;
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
        <strong aria-live="polite">
          {byPerson
            ? counted(served, "person served", "people served")
            : counted(data.stats.completed, "sharpening")}
        </strong>
      </div>
      {!byPerson && byHollow.length > 1 && (
        <Breakdown
          label="Sharpenings by hollow"
          items={byHollow}
          formatValue={(count) =>
            count / total < 0.001 ? "<0.1%" : percentage.format(count / total)
          }
        />
      )}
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
  return (
    <>
      <PageHeading title="Reports">{downloadButton}</PageHeading>
      {content}
    </>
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

function changedSession(
  action: SessionAction | undefined,
  latest: Session | undefined,
  {
    channels,
    reviewedZone,
    zone,
    now,
    rejected,
  }: {
    channels: Dashboard["channels"];
    reviewedZone: string;
    zone: string;
    now: number;
    rejected: boolean;
  },
) {
  if (!action || !("session" in action)) return false;
  if (!latest || latest.cancelled) return true;
  if (action.kind === "complete") {
    const { booking } = action;
    const currentBooking = latest.reservations.find(
      (item) => item.slot === booking.slot,
    );
    return (
      rejected ||
      !currentBooking ||
      currentBooking.user_id !== booking.user_id ||
      currentBooking.hollow_id !== booking.hollow_id ||
      currentBooking.hollow_change !== booking.hollow_change ||
      currentBooking.completed_at !== booking.completed_at
    );
  }
  if (sessionStatus(latest, now) !== "scheduled") return true;
  // The editor keeps explicit draft changes available for review.
  if (action.kind === "edit") return false;
  if (
    !matchesSessionEdit(
      sessionEditBase(action.session, reviewedZone),
      latest,
      zone,
    )
  )
    return true;
  return (
    action.kind === "channel" &&
    (Boolean(latest.messageId) ||
      !channels.some((choice) => choice.id !== latest.channelId))
  );
}

export function Sessions(): React.JSX.Element {
  const reports = useLocation({
    select: (location) =>
      location.pathname === "/sessions" && location.search.view === "reports",
  });
  return reports ? <Reports /> : <SessionDirectory />;
}

function SessionDirectory() {
  const { guild, operator, scheduler } = useWorkspace();
  const query = useQuery({
    ...dashboardQuery(guild),
    refetchOnWindowFocus: "always",
  });
  return (
    <QueryContent query={query}>
      {(data) => (
        <SessionsContent
          key={`${guild}:${operator && !data.schedulingOnly}:${scheduler}`}
          data={data}
        />
      )}
    </QueryContent>
  );
}

function SessionsContent({ data }: { data: Dashboard }) {
  const { guild, operator, scheduler, serverClock } = useWorkspace();
  const isCurrent = useCurrentPage();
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
  const office = useWorkDialog<{ action: SessionAction; zone: string }>();
  const zone = data.settings.timeZone ?? DEFAULT_TIMEZONE;
  const write = useWrite(guild, data.csrf);
  const sending = useRef(false);
  const active = change && data.sessions.find((item) => item.id === change.id);
  const requested: SessionAction | undefined =
    scheduling && scheduler
      ? { kind: pathname === grindPaths.import ? "import" : "schedule" }
      : !grind
        ? office.value?.action
        : change &&
            localAction &&
            "session" in localAction &&
            change.id === localAction.session.id &&
            change.kind === localAction.kind
          ? localAction
          : active
            ? { kind: change.kind, session: active }
            : undefined;
  const { text: term, change: setTerm } = usePageQuery();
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
  const rejected =
    write.error instanceof ApiError &&
    [
      "equipmentEpoch",
      "ringGeneration",
      "expectedBookedHollow",
      "expectedCompletedAt",
    ].includes(write.error.field ?? "");
  const changed = changedSession(requested, latest, {
    channels: data.channels,
    reviewedZone: office.value?.zone ?? zone,
    zone,
    now,
    rejected,
  });
  const action = changed ? undefined : requested;
  const lost =
    action?.kind === "cancel"
      ? bookingsLost(data.sessions, action.session, cancelScope === "following")
      : 0;
  const privateSessions = operator && !data.schedulingOnly;
  const [receipt, setReceipt] = useState<{
    created: number;
    sequence: number;
    imported: boolean;
  }>();
  const [repost, setRepost] = useState<{ session?: Session; error: unknown }>();
  // For a scheduler without the private list, sessions-schedule submits
  // the inline form. Never guide an activation of that button.
  useTourPlan(
    "officeSessions",
    grind
      ? undefined
      : !scheduler || changed
        ? { steps: [] }
        : {
            subject: `${zone}:${privateSessions}:${receipt?.sequence ?? 0}`,
            steps: privateSessions
              ? [
                  "sessions-schedule",
                  "office-schedule-date",
                  "office-schedule-slots",
                  "office-schedule-post",
                  ...(data.channels.length ? ["office-schedule-channel"] : []),
                ]
              : [
                  "office-inline-date",
                  "office-inline-slots",
                  "office-inline-post",
                  ...(data.channels.length ? ["office-inline-channel"] : []),
                ],
          },
  );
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
    if (!grind) {
      office.show(next && { action: next, zone });
      return;
    }
    if (next && "session" in next && next.kind !== "complete") {
      const entry = { guild, id: next.session.id, kind: next.kind };
      setAction(next);
      void navigate({
        to: ".",
        search: true,
        state: (previous) => ({ ...previous, grindChange: entry }),
        resetScroll: false,
      });
    } else if (change) {
      if (router.history.location.state.grindChange?.id === change.id)
        router.history.back();
    } else setAction(next);
  };
  const isUpcoming = (session: Session) => workEndsAt(session) > now;
  const needle = term.trim().toLocaleLowerCase();
  const matching = needle
    ? data.sessions.filter((session) => {
        const fields = [
          session.description,
          when(session.startsAt, zone),
          sessionStamp(session.startsAt, zone).time,
          gameDateTime(session.startsAt, zone).year,
        ];
        const channel = data.channels.find(
          (item) => item.id === session.channelId,
        );
        if (channel) fields.push(`#${channel.name}`);
        return fields.join(" ").toLocaleLowerCase().includes(needle);
      })
    : data.sessions;
  const upcoming = matching
    .filter((session) => range !== "past" && isUpcoming(session))
    .sort((a, b) => a.startsAt - b.startsAt);
  const past = matching
    .filter((session) => range !== "upcoming" && !isUpcoming(session))
    .sort((a, b) => b.startsAt - a.startsAt);
  const save = async (payload: object, message: string) => {
    if (sending.current) return;
    sending.current = true;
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
      if (!grind || isCurrent()) show();
    } catch (error) {
      if (
        "action" in payload &&
        (payload.action === "session-edit" ||
          payload.action === "post-channel" ||
          payload.action === "cancel-session" ||
          payload.action === "complete")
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
    } finally {
      sending.current = false;
    }
  };
  const repostSession = (session: Session) =>
    void save(
      {
        action: "post-repost",
        sessionId: session.id,
        expectedSession: sessionEditBase(session, zone),
      },
      "Reposting.",
    );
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
  // Scheduling access returns only the form fields, without module settings.
  if (
    (!data.schedulingOnly && !moduleOn(data, "sharpening")) ||
    (grind && !privateSessions)
  )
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
                    q: term || undefined,
                  }),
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
        {scheduler && (!privateSessions || !grind) && (
          <Button
            aria-haspopup="dialog"
            disabled={write.isPending}
            onClick={() => show({ kind: "import" })}
          >
            {!privateSessions && <Upload size={18} aria-hidden />} Import
          </Button>
        )}
        {scheduler && privateSessions && !history && (
          <PageActions
            menuLabel="Session tools"
            primary={
              <Button
                variant="primary"
                data-tour="sessions-schedule"
                aria-haspopup={grind ? undefined : "dialog"}
                disabled={write.isPending}
                onClick={() => show({ kind: "schedule" })}
              >
                <Plus size={18} aria-hidden /> Schedule
              </Button>
            }
          >
            {grind && (
              <RowMenuItem
                disabled={write.isPending}
                onClick={() => show({ kind: "import" })}
              >
                Import schedule
              </RowMenuItem>
            )}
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
          <SessionList
            covered={!!requested}
            data={data}
            now={now}
            term={term}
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
            onRepost={repostSession}
            officeDetail={
              grind
                ? undefined
                : (session) => (
                    <OfficeSession
                      session={session}
                      channels={data.channels}
                      now={now}
                      zone={zone}
                      busy={write.isPending}
                      refusal={
                        repost?.session === session
                          ? refused?.message
                          : undefined
                      }
                      onRepost={() => repostSession(session)}
                      onChange={show}
                      onComplete={(booking) =>
                        show({
                          kind: "complete",
                          session,
                          booking,
                          correct: booking.completed_at ? true : undefined,
                        })
                      }
                    />
                  )
            }
          />
        </>
      )}
      {changed && !write.isPending && (
        <Modal
          title={
            requested?.kind === "complete"
              ? "Reservation changed"
              : "Session changed"
          }
          onClose={() => show()}
          footer={<Button onClick={() => show()}>Back</Button>}
        >
          <Notice tone="warning">
            {rejected && write.error
              ? write.error.message
              : latest?.messageId && requested?.kind === "channel"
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
                expectedSession: sessionEditBase(action.session, zone),
              },
              "Session cancelled.",
            )
          }
        >
          <SessionSummary session={action.session} zone={zone} named />
          {lost > 0 && (
            <p>
              {counted(lost, "booking is", "bookings are")} cancelled with it.
            </p>
          )}
          {action.session.seriesId && (
            <Field label="Cancel">
              <select
                disabled={write.isPending}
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
          save={(payload) =>
            save(
              payload,
              action.correct
                ? "Correction saved."
                : payload.pairs
                  ? "Sharpening saved."
                  : "Result saved.",
            )
          }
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
                  expectedSession: sessionEditBase(action.session, zone),
                  channelId: String(fields.get("channelId") ?? ""),
                },
                "Channel changed.",
              );
            }}
          >
            <SessionSummary session={action.session} zone={zone} named />
            <Field label="Channel">
              <Options
                name="channelId"
                disabled={write.isPending}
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
  save: (payload: { pairs: number }) => Promise<void>;
  busy: boolean;
  error: Error | null;
}) {
  const [hollow, setHollow] = useState(booking.hollow_id || "");
  const [pairs, setPairs] = useState(
    correct && bookingOutcome(booking) === "sharpened" ? 0 : 1,
  );
  const [confirm, setConfirm] = useState<{
    pairs: number;
    actualHollow: string;
    cyclesPerBlade: number;
  }>();
  const [reviewed, setReviewed] = useState(data);
  const recorded = bookedWork(booking);
  const equipmentEpoch = reviewed.equipment.epoch;
  const ring = reviewed.hollows.find((item) => item.id === hollow);
  const current = data.hollows.find((item) => item.id === hollow);
  const replaced =
    pairs > 0 &&
    (equipmentEpoch !== data.equipment.epoch ||
      ring?.generation !== current?.generation);
  const name = booking.player_name || booking.name;
  const changed = pairs > 0 && hollow !== booking.hollow_id;
  const minimum = changed || booking.hollow_change ? HOLLOW_CHANGE_PASSES : 1;
  const [draft, setDraft] = useState<string>();
  const passes =
    draft ?? String(Math.max(data.settings.cyclesPerBlade, minimum));
  function submit(event: FormEvent<HTMLFormElement>) {
    const values = formData(event);
    if (busy || replaced || confirm) return;
    const payload = {
      action: "complete",
      correct,
      sessionId: session.id,
      slot: booking.slot,
      profileId: booking.user_id,
      expectedBookedHollow: booking.hollow_id ?? null,
      expectedCompletedAt: booking.completed_at ?? null,
      ringGeneration: pairs ? ring?.generation : undefined,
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
          disabled={busy || replaced || (pairs > 0 && !hollow)}
        >
          {correct ? "Save" : "Complete"}
        </Button>
      }
    >
      <WorkPlayer
        name={name}
        number={booking.player_number}
        detail={[
          `Slot ${booking.slot + 1}`,
          booking.hollow_id && `${hollowLabel(booking.hollow_id)} booked`,
        ]
          .filter(Boolean)
          .join(" · ")}
      />
      <Form id="completion-form" className="work-form stack" onSubmit={submit}>
        {correct && !pairs && (
          <WorkFacts
            actual={booking.actual_hollow_id}
            passes={recorded.passes}
            pairs={recorded.pairs}
            usage={recorded.cycles}
          />
        )}
        {correct ? (
          <dl className="work-facts">
            <div>
              <dt>Recorded</dt>
              <dd>{pairs ? "Not sharpened" : "Sharpened"}</dd>
            </div>
            <div>
              <dt>After correction</dt>
              <dd>{pairs ? "Sharpened" : "Not sharpened"}</dd>
            </div>
          </dl>
        ) : (
          <Field label="Result">
            <select
              name="pairs"
              value={pairs}
              onChange={(e) => setPairs(Number(e.target.value))}
              disabled={busy}
            >
              <option value="1">Sharpened</option>
              <option value="0">Not sharpened</option>
            </select>
          </Field>
        )}
        {pairs > 0 && (
          <WorkControls
            catalog={data.hollows}
            identify="compact"
            ring={
              !replaced && current
                ? { remaining: remaining(current) }
                : undefined
            }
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
        {replaced && (
          <Notice tone="warning">
            The equipment changed.
            <Button
              disabled={busy}
              onClick={() => {
                setConfirm(undefined);
                setReviewed(data);
              }}
            >
              Use current ring
            </Button>
          </Notice>
        )}
        <Field label="Note for sharpeners">
          <input name="note" maxLength={200} disabled={busy} />
        </Field>
        {error && !confirm && <Notice tone="error">{error.message}</Notice>}
      </Form>
      {confirm && !replaced && (
        <HollowConfirmation
          name={name}
          number={booking.player_number}
          booked={booking.hollow_id}
          detail={`Slot ${booking.slot + 1} · ${session.description}`}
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
