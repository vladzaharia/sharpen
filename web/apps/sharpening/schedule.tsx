import { ChevronRight, Plus } from "lucide-react";
import {
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
  useMemo,
  useState,
} from "react";
import { DateField, localSeconds } from "../../../packages/ui/src";
import { counted } from "../../../src/copy";
import { clock, gameDateTime } from "../../../src/core/game-clock";
import type { RepeatRule } from "../../../src/recurrence";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { DayBlock, SegmentTime } from "../../brand";
import type { Dashboard } from "../../client";
import { RepeatFields } from "../../repeat";
import { serverNowMs } from "../../server-clock";
import {
  sessionStamp,
  sessionZone,
  useSessionClock,
} from "../../session-clock";
import { zoneLabel } from "../../team/format";
import {
  Button,
  Field,
  Form,
  Modal,
  Notice,
  Options,
  PageHeading,
  Panel,
} from "../../ui";
import { useWorkspace } from "../../workspace";
import { dayButtonLabel, weekday } from "../calendar/dates";
import styles from "./schedule.css?url";
import {
  type Preview,
  type ScheduleInput,
  schedulePlan,
} from "./schedule-model";

type Plan = ReturnType<typeof schedulePlan>;

function SchedulePreview({
  dates,
  importing,
  grind,
  timeZone,
  channel,
  now,
}: {
  dates: Preview[];
  grind: boolean;
  importing: boolean;
  timeZone: string;
  channel?: string;
  now: number;
}) {
  const [expanded, setExpanded] = useState(
    () =>
      grind &&
      window.matchMedia("(min-width: 40rem) and (min-height: 40rem)").matches,
  );
  const first = dates[0];
  const dateLabel = (at: number) => {
    const day = gameDateTime(at, timeZone);
    return day.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year:
        day.year !== gameDateTime(now, timeZone).year ? "numeric" : undefined,
    });
  };
  const timeLabel = (at: number) =>
    `${clock(at, timeZone)} ${sessionZone(at, timeZone)}`;
  const stamp = (at: number) => `${dateLabel(at)} · ${timeLabel(at)}`;
  if (!first) return null;
  const list =
    dates.length > 1 || importing ? (
      <ul
        className="grind-dates"
        aria-label={importing ? "Sessions" : "First dates"}
      >
        {(importing ? dates : dates.slice(1)).map((date) => {
          const start = sessionStamp(date.startsAt, timeZone);
          const year = gameDateTime(date.startsAt, timeZone).year;
          return (
            <li key={date.sourceLine ?? date.startsAt}>
              <DayBlock weekday={start.month} date={start.date} />
              <span>
                <strong>{importing ? date.description : start.time}</strong>
                <span className="muted">
                  {importing
                    ? `${year} · ${timeLabel(date.startsAt)} · ${counted(date.slots, "slot")}`
                    : `${year} · ${counted(date.slots, "slot")}`}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    ) : null;
  if (importing)
    return (
      <section
        className="grind-preview wide"
        data-tour={grind ? "grind-preview" : "office-schedule-review"}
      >
        <h2>{counted(dates.length, "session")}</h2>
        {list}
      </section>
    );
  return (
    <details
      className="grind-preview wide"
      data-tour={grind ? "grind-preview" : "office-schedule-review"}
      open={expanded}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary>
        <strong>{grind ? first.description : "Review dates"}</strong>
        <span>
          {!expanded && stamp(first.startsAt)}
          <ChevronRight className="disclosure-icon" size={16} aria-hidden />
        </span>
      </summary>
      <div className="grind-timing">
        <div className="grind-timing__start">
          <strong>
            {dateLabel(first.startsAt)} ·{" "}
            {sessionZone(first.startsAt, timeZone)}
          </strong>
          <SegmentTime
            time={clock(first.startsAt, timeZone)}
            dateTime={new Date(first.startsAt * 1000).toISOString()}
          />
        </div>
        <dl className="grind-preview__facts">
          {first.endsAt !== undefined && (
            <div>
              <dt>Ends</dt>
              <dd>
                {dateLabel(first.endsAt) === dateLabel(first.startsAt)
                  ? timeLabel(first.endsAt)
                  : stamp(first.endsAt)}
              </dd>
            </div>
          )}
          {first.closesAt !== undefined && (
            <div>
              <dt>Bookings close</dt>
              <dd>{stamp(first.closesAt)}</dd>
            </div>
          )}
          <div>
            <dt>Channel</dt>
            <dd>{channel ? `#${channel}` : "Default channel"}</dd>
          </div>
          <div>
            <dt>Posts</dt>
            <dd>{first.publishAt <= now ? "Now" : stamp(first.publishAt)}</dd>
          </div>
          {first.publicAt !== null && (
            <div>
              <dt>Public opening</dt>
              <dd>{stamp(first.publicAt)}</dd>
            </div>
          )}
        </dl>
      </div>
      {list && <h3>Following dates</h3>}
      {list}
    </details>
  );
}

export function Schedule({
  placement = "modal",
  receipt,
  data,
  importing,
  onClose,
  save,
  busy,
  error,
}: {
  placement?: "modal" | "inline" | "grind";
  data: Dashboard;
  receipt?: ReactNode;
  importing: boolean;
  onClose: () => void;
  save: (payload: object) => Promise<void>;
  busy: boolean;
  error: Error | null;
}) {
  const { serverClock } = useWorkspace();
  const { settings } = data;
  const timeZone = settings.timeZone ?? DEFAULT_TIMEZONE;
  const now = Math.floor(useSessionClock([], timeZone, serverClock, true));
  const inline = placement === "inline";
  const grind = placement === "grind";
  const [draft, setDraft] = useState<ScheduleInput>(() => ({
    description: "",
    date: "",
    time: "",
    schedule: "",
    publicAt: "",
    slots: String(Math.min(8, settings.maxSlots)),
    daysBefore: String(settings.announcementDaysBefore),
    channelId: data.channels.some(
      (choice) => choice.id === settings.announcementChannelId,
    )
      ? settings.announcementChannelId
      : "",
    priorityRoleId: data.roles.some(
      (choice) => choice.id === settings.priorityRoleId,
    )
      ? settings.priorityRoleId
      : "",
  }));
  const [repeat, setRepeat] = useState<RepeatRule>();
  const [priority, setPriority] = useState(Boolean(draft.priorityRoleId));
  const [invalid, setInvalid] = useState("");
  const [edited, setEdited] = useState(false);
  const prediction = useMemo(() => {
    if (
      importing
        ? !draft.schedule
        : !draft.date ||
          !draft.time ||
          !draft.description.trim() ||
          localSeconds(draft.date, draft.time, timeZone) === null
    )
      return {};
    try {
      return { plan: schedulePlan(draft, settings, now, importing, repeat) };
    } catch (failure) {
      return {
        error: failure instanceof Error ? failure.message : "Invalid schedule.",
      };
    }
  }, [draft, settings, now, importing, repeat, timeZone]);
  function update(change: Partial<ScheduleInput>) {
    setDraft((old) => ({ ...old, ...change }));
    setInvalid("");
    setEdited(true);
  }
  function control(name: keyof ScheduleInput) {
    return {
      name,
      value: draft[name],
      onChange: (
        event: ChangeEvent<
          HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
        >,
      ) => update({ [name]: event.currentTarget.value }),
    };
  }
  const missingRole =
    draft.priorityRoleId &&
    !data.roles.some((choice) => choice.id === draft.priorityRoleId);
  const missingChannel =
    draft.channelId &&
    !data.channels.some((choice) => choice.id === draft.channelId);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    try {
      if (missingChannel) throw new Error("Choose a Discord channel.");
      if (missingRole) throw new Error("Choose a priority role.");
      const plan = schedulePlan(
        draft,
        settings,
        Math.floor(serverNowMs(serverClock) / 1000),
        importing,
        repeat,
      );
      setEdited(false);
      setInvalid("");
      void save(plan.payload);
    } catch (failure) {
      setInvalid(
        failure instanceof Error ? failure.message : "Invalid schedule.",
      );
      if (
        !importing &&
        Boolean(draft.priorityRoleId) !== Boolean(draft.publicAt)
      )
        setPriority(true);
      if (importing) event.currentTarget.querySelector("textarea")?.focus();
    }
  }

  const problem = invalid || (!edited && error?.message) || prediction.error;
  const lineError = problem?.startsWith("Line ") ? problem : undefined;
  const failure = problem && !lineError && (
    <div className="wide">
      <Notice tone="error">{problem}</Notice>
    </div>
  );
  const formId = importing ? "import-form" : "schedule-form";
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
  const recurrence = (
    <RepeatFields
      rule={repeat}
      date={draft.date}
      compact={grind}
      onChange={(value) => {
        setRepeat(value);
        setInvalid("");
        setEdited(true);
      }}
    />
  );
  const zone = zoneLabel(timeZone, draft.date || undefined);
  const sessionFields = (
    <>
      <Field label="Name players see" className="wide">
        <input {...control("description")} maxLength={200} required />
      </Field>
      <DateField
        label="Date"
        name="date"
        value={draft.date}
        onValueChange={(date) => update({ date })}
        required
        tour={
          grind
            ? undefined
            : inline
              ? "office-inline-date"
              : "office-schedule-date"
        }
      />
      <DateField
        label={`Time (${zone})`}
        name="time"
        value={draft.time}
        onValueChange={(time) => update({ time })}
        type="time"
        date={draft.date}
        timeZone={timeZone}
        required
      />
      <Field label="Slots" suffix={`of ${settings.maxSlots}`}>
        <input
          {...control("slots")}
          data-tour={
            grind
              ? undefined
              : inline
                ? "office-inline-slots"
                : "office-schedule-slots"
          }
          type="number"
          min="1"
          max={settings.maxSlots}
          required
        />
      </Field>
    </>
  );
  const post = (
    <Field
      label="Post"
      suffix={draft.daysBefore === "1" ? "day before" : "days before"}
    >
      <input
        {...control("daysBefore")}
        data-tour={
          grind || importing
            ? undefined
            : inline
              ? "office-inline-post"
              : "office-schedule-post"
        }
        type="number"
        min="0"
        max="60"
        required
      />
    </Field>
  );
  const destination = (
    <Field label="Channel" className={grind || importing ? "" : "wide"}>
      <Options
        {...control("channelId")}
        data-tour={
          grind || importing
            ? undefined
            : inline
              ? "office-inline-channel"
              : "office-schedule-channel"
        }
        options={data.channels}
        empty="Default channel"
      />
    </Field>
  );
  const priorityBooking = !importing && (
    <details
      className="priority wide"
      open={priority}
      onToggle={(event) => setPriority(event.currentTarget.open)}
    >
      <summary>
        <ChevronRight size={16} className="disclosure-icon" aria-hidden />{" "}
        Priority booking
      </summary>
      <div className="sched-grid disclosure-body">
        <Field label="Role">
          <Options
            {...control("priorityRoleId")}
            options={data.roles}
            empty="None"
          />
        </Field>
        <Field label={`Opens to everyone (${zone})`} className="wide-narrow">
          <input {...control("publicAt")} type="datetime-local" />
        </Field>
      </div>
    </details>
  );
  const paste = (
    <Field
      label={`Date | Time (${zone}) | Name players see | Slots`}
      className="wide"
      error={lineError}
    >
      <textarea
        {...control("schedule")}
        rows={6}
        required
        placeholder="2030-01-05 | 18:00 | Open skate | 8"
      />
    </Field>
  );

  const plan: Plan | undefined = prediction.plan;
  const channel = data.channels.find(
    (choice) =>
      choice.id === (draft.channelId || settings.announcementChannelId),
  )?.name;
  const preview = plan && !missingChannel && !missingRole && (
    <SchedulePreview
      dates={plan.dates}
      importing={importing}
      grind={grind}
      timeZone={timeZone}
      channel={channel}
      now={now}
    />
  );

  if (grind) {
    const title = importing ? "Import schedule" : "New session";
    return (
      <>
        <link rel="stylesheet" href={styles} />
        <PageHeading title={title}>
          <Button variant="quiet" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
        </PageHeading>
        <Form
          id={formId}
          className="grind-plan"
          aria-label={title}
          onSubmit={submit}
        >
          <fieldset className="grind-plan__draft" disabled={busy}>
            <div className="sched-grid" data-tour="grind-dates">
              {importing ? (
                paste
              ) : (
                <>
                  {sessionFields}
                  {recurrence}
                </>
              )}
            </div>
            <section
              data-tour="grind-announcement"
              aria-label="Announcement"
              className="grind-plan__posting"
            >
              <h2>Announcement</h2>
              <div className="sched-grid">
                {destination}
                {post}
                {priorityBooking}
              </div>
            </section>
          </fieldset>
          <div className="grind-plan__review">
            {preview}
            {!plan && !problem && (
              <div className="grind-plan__blank">
                <h2>Preview</h2>
                <span className="muted">
                  {importing
                    ? "No sessions entered."
                    : "No session details yet."}
                </span>
              </div>
            )}
            {failure}
            <div className="grind-plan__submit">{submitButton}</div>
          </div>
        </Form>
      </>
    );
  }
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
        data-tour-silent={edited ? "" : undefined}
        aria-label="Schedule session"
        onSubmit={submit}
      >
        <Panel title={range}>
          <div className="schedule-days">
            {days.map((day) => (
              <Button
                key={day.toString()}
                aria-label={dayButtonLabel(day)}
                aria-pressed={draft.date === day.toString()}
                onClick={() => update({ date: day.toString() })}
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
            {priorityBooking}
          </div>
          {preview}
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
      footer={
        <>
          <Button variant="quiet" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          {submitButton}
        </>
      }
    >
      <Form id={formId} className="sched-grid" onSubmit={submit}>
        {importing ? paste : sessionFields}
        {post}
        {!importing && recurrence}
        {destination}
        {priorityBooking}
        {preview}
        {failure}
      </Form>
    </Modal>
  );
}
