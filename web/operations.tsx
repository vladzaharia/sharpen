import { Link, useSearch } from "@tanstack/react-router";
import {
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Download,
  Plus,
  Settings2,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import { parseRepeat, type RepeatRule } from "../src/recurrence";
import { sessionStatus, workEndsAt } from "../src/session-state";
import { DEFAULT_TIMEZONE } from "../src/zones";
import type { Dashboard } from "./client";
import { DashboardContent, download } from "./dashboard";
import { RepeatFields } from "./repeat";
import { useSessionClock } from "./session-clock";
import {
  Badge,
  Button,
  Empty,
  Field,
  formData,
  HollowSelect,
  HollowValue,
  Modal,
  Notice,
  Options,
  PageHeading,
  Panel,
  Table,
  when,
} from "./ui";
import { useWrite } from "./use-write";
import { ExternalLink, scopedSearch, useWorkspace } from "./workspace";

export function Overview() {
  return (
    <DashboardContent>
      {(data) => <OverviewContent data={data} />}
    </DashboardContent>
  );
}

function OverviewContent({ data }: { data: Dashboard }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const next = data.sessions
    .filter(
      (session) =>
        !session.cancelled && workEndsAt(session) > Date.now() / 1000,
    )
    .at(-1);
  function exportPeople() {
    const rows = [
      ["Person", "Discord ID", "Reservations", "Cancellations", "Completed"],
      ...data.people.map((p) => [
        p.name,
        p.id,
        p.reservations,
        p.cancellations,
        p.completed,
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
      "sharpen-people.csv",
    );
  }
  return (
    <>
      <PageHeading title="Overview">
        <Button onClick={exportPeople}>
          <Download size={17} aria-hidden /> Export CSV
        </Button>
      </PageHeading>
      <div className="metrics">
        {[
          {
            label: "Reservations",
            value: data.stats.reservations,
            to: "/sessions",
          },
          { label: "Completed", value: data.stats.completed, to: "/sessions" },
          {
            label: "Rings running low",
            value: data.stats.lowRings,
            to: "/hollows",
          },
          {
            label: "Hollow requests",
            value: data.requests.length,
            to: "/requests",
          },
        ].map(({ label, value, to }) => (
          <Link
            key={label}
            to={to}
            search={scopedSearch(search, guild)}
            className="metric"
          >
            <span>{label}</span>
            <div>
              <strong>{value}</strong>
              <ChevronRight size={16} aria-hidden />
            </div>
          </Link>
        ))}
      </div>
      <Panel title="Next session">
        {next ? (
          <Link
            to="/events/$eventId"
            params={{ eventId: next.id }}
            search={scopedSearch(search, guild)}
            className="record record--link"
          >
            <CalendarDays size={22} aria-hidden />
            <span className="record-label">
              <strong>{next.description}</strong>
              <span>{when(next.startsAt, data.settings.timeZone)}</span>
            </span>
            <Badge>
              {next.reservations.length}/{next.capacity} booked
            </Badge>
            <ChevronRight size={16} aria-hidden />
          </Link>
        ) : (
          <Empty>No upcoming sessions.</Empty>
        )}
      </Panel>
      <div className="panel-grid">
        <Panel title="Usage by hollow">
          <Table
            label="Usage by hollow"
            headers={["Hollow", "Reserved", "Completed", "Cycles left"]}
            rows={data.hollows
              .filter((h) => h.enabled || h.uses || h.reserved)
              .map((h) => ({
                key: h.id,
                cells: [
                  <HollowValue key="hollow" id={h.id} catalog={data.hollows} />,
                  h.reserved,
                  h.completed,
                  `${Math.max(0, (h.cycle_capacity ?? 0) - (h.cycles_used ?? 0))} / ${h.cycle_capacity ?? 0}`,
                ],
              }))}
          />
        </Panel>
        <Panel title="Reservations by person">
          <Table
            label="Reservations by person"
            headers={["Person", "Reserved", "Cancelled", "Completed"]}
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
        </Panel>
      </div>
    </>
  );
}

type Session = Dashboard["sessions"][number];
type Booking = Session["reservations"][number];
type SessionAction =
  | { kind: "schedule" | "import" }
  | { kind: "cancel"; session: Session }
  | { kind: "complete"; session: Session; booking: Booking; correct?: boolean }
  | { kind: "channel"; session: Session };

export function Sessions() {
  return (
    <DashboardContent>
      {(data) => <SessionsContent data={data} />}
    </DashboardContent>
  );
}

function SessionsContent({ data }: { data: Dashboard }) {
  const search = useSearch({ strict: false });
  const [action, setAction] = useState<SessionAction>();
  const [notice, setNotice] = useState("");
  const [cancelScope, setCancelScope] = useState("one");
  const now = useSessionClock(data.sessions);
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf);
  const show = (next?: SessionAction) => {
    write.reset();
    setAction(next);
    setCancelScope("one");
  };
  const isUpcoming = (session: Session) => workEndsAt(session) > now;
  const upcoming = data.sessions.filter(isUpcoming).reverse();
  const past = data.sessions.filter((session) => !isUpcoming(session));
  const save = async (payload: object, message: string) => {
    try {
      await write.mutateAsync(payload);
      setNotice(message);
      show();
    } catch {}
  };
  const renderSession = (session: Session) => (
    <details
      className="panel session"
      key={session.id}
      open={session.id === search.session || undefined}
    >
      <summary>
        <CalendarDays size={22} aria-hidden />
        <span className="record-label">
          <strong>{session.description}</strong>
          <span>{when(session.startsAt, data.settings.timeZone)}</span>
        </span>
        <Badge>
          {session.reservations.length}/{session.capacity} booked
        </Badge>
        <Badge
          tone={
            session.cancelled
              ? "error"
              : session.messageId
                ? "success"
                : session.deliveryError && !session.deliveryActive
                  ? "error"
                  : session.deliveryAttempts
                    ? "warning"
                    : "neutral"
          }
        >
          {session.cancelled
            ? "Cancelled"
            : sessionStatus(session, now) === "complete"
              ? "Complete"
              : session.messageId
                ? "Posted"
                : session.deliveryError && !session.deliveryActive
                  ? "Post failed"
                  : session.deliveryAttempts
                    ? `Retrying · ${session.deliveryAttempts}`
                    : session.startsAt < Date.now() / 1000
                      ? "Unposted"
                      : `Posts ${when(session.publishAt, data.settings.timeZone)}`}
        </Badge>
        <ChevronRight size={19} className="disclosure-icon" aria-hidden />
      </summary>
      <div className="session-body stack">
        {session.reservations.length === 0 &&
          !session.unreservedWork?.length && <Empty>No reservations.</Empty>}
        {session.reservations.map((booking) => (
          <div className="record" key={booking.slot}>
            <Link
              className="reservation-entry"
              to="/events/$eventId"
              params={{ eventId: session.id }}
              search={scopedSearch(search, guild, {
                reservation: booking.user_id,
              })}
              aria-haspopup="dialog"
            >
              <span className="slot-number">{booking.slot + 1}</span>
              <span className="record-label">
                <strong>{booking.name}</strong>
                <span className="actions">
                  <HollowValue id={booking.hollow_id} catalog={data.hollows} />
                  {booking.completed_at &&
                    booking.outcome !== "not-sharpened" && (
                      <>
                        <span aria-hidden>→</span>
                        <HollowValue
                          id={booking.actual_hollow_id ?? booking.hollow_id}
                          catalog={data.hollows}
                        />
                        <span>{(booking.actual_pairs ?? 1) * 2} skates</span>
                      </>
                    )}
                  {booking.hollow_change && !booking.completed_at ? (
                    <Badge tone="warning">10 passes</Badge>
                  ) : null}
                </span>
              </span>
            </Link>
            {booking.completed_at ? (
              <>
                <Badge
                  tone={
                    booking.outcome === "not-sharpened" ? "neutral" : "success"
                  }
                >
                  {booking.outcome === "not-sharpened"
                    ? "Not sharpened"
                    : "Complete"}
                </Badge>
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
              </>
            ) : (
              !session.cancelled && (
                <Button
                  onClick={() => show({ kind: "complete", session, booking })}
                >
                  Confirm sharpening
                </Button>
              )
            )}
          </div>
        ))}
        {session.unreservedWork?.map((entry) => (
          <div className="record" key={entry.user_id}>
            <strong>{entry.name}</strong>
            <HollowValue id={entry.hollow_id} catalog={data.hollows} />
            <Badge tone="success">Sharpened · 2 skates</Badge>
          </div>
        ))}
        {session.deliveryError && !session.messageId && (
          <Notice tone={session.deliveryActive ? "warning" : "error"}>
            {session.deliveryError}
          </Notice>
        )}
        <div className="actions">
          {sessionStatus(session, now) === "scheduled" &&
            !session.messageId && (
              <>
                <Button onClick={() => show({ kind: "channel", session })}>
                  Change channel
                </Button>
                {session.deliveryError && !session.deliveryActive && (
                  <Button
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
                )}
              </>
            )}
          {!session.cancelled && (
            <Link
              className="button button--secondary"
              to="/events/$eventId"
              params={{ eventId: session.id }}
              search={scopedSearch(search, guild)}
            >
              Event view
            </Link>
          )}
          {session.messageId && (
            <ExternalLink
              className="button button--secondary"
              href={`https://discord.com/channels/${session.guildId}/${session.channelId}/${session.messageId}`}
            >
              View in Discord
            </ExternalLink>
          )}
          {sessionStatus(session, now) === "scheduled" && (
            <Button
              variant="quiet"
              onClick={() => show({ kind: "cancel", session })}
            >
              Cancel session
            </Button>
          )}
        </div>
      </div>
    </details>
  );
  return (
    <>
      <PageHeading title="Sessions">
        <Button onClick={() => show({ kind: "import" })}>Import</Button>
        <Button variant="primary" onClick={() => show({ kind: "schedule" })}>
          <Plus size={18} aria-hidden /> Schedule
        </Button>
      </PageHeading>
      {notice && <Notice tone="success">{notice}</Notice>}
      <div className="session-list">
        {!data.sessions.length && <Empty>No sessions scheduled.</Empty>}
        {upcoming.map(renderSession)}
        {past.length > 0 && <h2>Past sessions</h2>}
        {past.map(renderSession)}
      </div>
      {action?.kind === "cancel" && (
        <Modal
          title="Cancel session"
          onClose={() => show()}
          busy={write.isPending}
        >
          <p>
            {action.session.description} ·{" "}
            {when(action.session.startsAt, data.settings.timeZone)}
          </p>
          {action.session.seriesId && (
            <Field label="Cancel">
              <select
                value={cancelScope}
                onChange={(e) => setCancelScope(e.target.value)}
              >
                <option value="one">This session</option>
                <option value="following">
                  This and all following sessions
                </option>
              </select>
            </Field>
          )}
          {write.error && <Notice tone="error">{write.error.message}</Notice>}
          <Button
            variant="danger"
            disabled={write.isPending}
            onClick={() =>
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
            Confirm cancellation
          </Button>
        </Modal>
      )}
      {action?.kind === "complete" && (
        <Completion
          booking={action.booking}
          session={action.session}
          correct={action.correct}
          data={data}
          onClose={() => show()}
          save={(payload) => save(payload, "Sharpening confirmed.")}
          busy={write.isPending}
          error={write.error}
        />
      )}
      {action?.kind === "channel" && (
        <Modal
          title="Change channel"
          onClose={() => show()}
          busy={write.isPending}
        >
          <form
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
            <Field label="Announcement channel">
              <Options
                name="channelId"
                options={data.channels}
                empty="Choose a channel"
                defaultValue={action.session.channelId}
                required
              />
            </Field>
            {write.error && <Notice tone="error">{write.error.message}</Notice>}
            <Button variant="primary" type="submit" disabled={write.isPending}>
              Change channel
            </Button>
          </form>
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
  const [cycles, setCycles] = useState(
    booking.hollow_change ? 10 : data.settings.cyclesPerBlade,
  );
  const [confirm, setConfirm] = useState<object>();
  const changed = pairs > 0 && hollow !== booking.hollow_id;
  function submit(event: FormEvent<HTMLFormElement>) {
    const values = formData(event);
    const payload = {
      action: "complete",
      correct,
      sessionId: session.id,
      slot: booking.slot,
      equipmentEpoch: data.equipment?.epoch,
      actualHollow: hollow,
      pairs,
      cyclesPerBlade: changed ? Math.max(cycles, 10) : cycles,
      note: values.get("note"),
      hollowChangeConfirmed: changed,
    };
    if (changed) setConfirm(payload);
    else void save(payload);
  }
  return (
    <Modal title="Confirm sharpening" onClose={onClose} busy={busy}>
      <div className="record">
        <strong>{booking.name}</strong>
        <HollowValue id={booking.hollow_id} catalog={data.hollows} />
      </div>
      <form className="stack" onSubmit={submit}>
        <HollowSelect
          label="Actual hollow"
          catalog={data.hollows}
          value={hollow}
          onChange={setHollow}
          disabled={busy}
          required={pairs > 0}
        />
        <div className="form-grid">
          <Field label="Result">
            <select
              name="pairs"
              value={pairs}
              onChange={(e) => setPairs(Number(e.target.value))}
            >
              <option value="1">Sharpened · 2 skates</option>
              <option value="0">Not sharpened</option>
            </select>
          </Field>
          <Field label="Passes per blade">
            <input
              name="cyclesPerBlade"
              type="number"
              min="1"
              max="20"
              value={cycles}
              onChange={(e) => setCycles(Number(e.target.value))}
              required
            />
          </Field>
        </div>
        <Field label="Note">
          <input name="note" maxLength={200} />
        </Field>
        {error && <Notice tone="error">{error.message}</Notice>}
        <Button
          variant="primary"
          type="submit"
          disabled={busy || (pairs > 0 && !hollow)}
        >
          <CheckCircle2 size={17} aria-hidden /> Confirm sharpening
        </Button>
      </form>
      {confirm && (
        <Modal
          title="Hollow changed"
          onClose={() => setConfirm(undefined)}
          busy={busy}
        >
          <Notice tone="warning">Run at least 10 passes per blade.</Notice>
          {error && <Notice tone="error">{error.message}</Notice>}
          <div className="actions">
            <Button onClick={() => setConfirm(undefined)} disabled={busy}>
              Back
            </Button>
            <Button
              variant="primary"
              onClick={() => void save(confirm)}
              disabled={busy}
            >
              Confirm 10 passes
            </Button>
          </div>
        </Modal>
      )}
    </Modal>
  );
}

function Schedule({
  data,
  importing,
  onClose,
  save,
  busy,
  error,
}: {
  data: Dashboard;
  importing: boolean;
  onClose: () => void;
  save: (payload: object) => Promise<void>;
  busy: boolean;
  error: Error | null;
}) {
  const [invalid, setInvalid] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [opening, setOpening] = useState("");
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
            .filter((line) => line.trim())
            .map((line) => {
              const parts = line.split("|").map((part) => part.trim());
              if (parts.length !== 4)
                throw new Error(
                  "Use date | time | session | slots on each line.",
                );
              const [date, time, description, slots] = parts;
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
  return (
    <Modal
      title={importing ? "Import schedule" : "Schedule session"}
      onClose={onClose}
      busy={busy}
      wide
    >
      <form className="stack" onSubmit={submit}>
        {importing ? (
          <Field label="Date | Time | Session | Slots">
            <textarea name="schedule" rows={6} required />
          </Field>
        ) : (
          <>
            <Field label="Session name">
              <input name="description" maxLength={200} required />
            </Field>
            <div className="form-grid">
              <Field label="Date">
                <input
                  name="date"
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  required
                />
              </Field>
              <Field label={`Time (${timeZone})`}>
                <input
                  name="time"
                  type="time"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  required
                />
              </Field>
              <Field label="Slots">
                <input
                  name="slots"
                  type="number"
                  min="1"
                  max={data.settings.maxSlots}
                  defaultValue={Math.min(8, data.settings.maxSlots)}
                  required
                />
              </Field>
            </div>
            <RepeatFields
              rule={repeat}
              date={date}
              time={time}
              timeZone={timeZone}
              opening={opening}
              onChange={setRepeat}
            />
          </>
        )}
        <div className="form-grid">
          <Field label="Announcement channel">
            <Options
              name="channelId"
              options={data.channels}
              empty="Default channel"
              defaultValue={data.settings.announcementChannelId}
            />
          </Field>
          <Field label="Days before posting (0 = now)">
            <input
              name="daysBefore"
              type="number"
              min="0"
              max="60"
              defaultValue={data.settings.announcementDaysBefore}
              required
            />
          </Field>
        </div>
        {!importing && (
          <details>
            <summary>
              <Settings2 size={16} aria-hidden /> Priority booking
            </summary>
            <div className="form-grid disclosure-body">
              <Field label="Priority role">
                <Options
                  name="priorityRoleId"
                  options={data.roles}
                  empty="None"
                  defaultValue={data.settings.priorityRoleId}
                />
              </Field>
              <Field label={`Public opening (${timeZone})`}>
                <input
                  name="publicAt"
                  type="datetime-local"
                  value={opening}
                  onChange={(e) => setOpening(e.target.value)}
                />
              </Field>
            </div>
          </details>
        )}
        {(invalid || error) && (
          <Notice tone="error">{invalid || error?.message}</Notice>
        )}
        <Button variant="primary" type="submit" disabled={busy}>
          {importing ? "Import schedule" : "Schedule sessions"}
        </Button>
      </form>
    </Modal>
  );
}
