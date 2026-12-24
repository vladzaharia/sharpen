import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  useBlocker,
  useLocation,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";
import {
  CalendarPlus,
  CalendarX,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock3,
  FileUp,
  Megaphone,
  TriangleAlert,
  Upload,
  Users,
} from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ConfirmDialog, DateField, Empty } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { feel } from "../../../packages/ui/src/feel";
import { Slab } from "../../../packages/ui/src/slab";
import { counted } from "../../../src/copy";
import {
  clock,
  clockOfDay,
  today as clubToday,
  dateLabel,
  dayLabel,
  dayOfDate,
  gameDateTime,
  monthDay,
  monthOf,
} from "../../../src/core/game-clock";
import { moduleOn } from "../../../src/core/module-registry";
import { publicUrl } from "../../../src/hosts";
import { sessionStatus } from "../../../src/session-state";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { type Dashboard, dashboardQuery } from "../../client";
import { accessRefused } from "../../query-client";
import { grindPaths } from "../../routes";
import { serverNowMs } from "../../server-clock";
import { useSessionClock } from "../../session-clock";
import { Place } from "../../shell/place";
import { useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import { zoneLabel } from "../../team/format";
import { useTourPlan } from "../../tour/context";
import {
  Button,
  Field,
  Form,
  IconButton,
  Options,
  Pending,
  toast,
} from "../../ui";
import { useCurrentPage } from "../../use-current-page";
import { useWrite } from "../../use-write";
import { scopedSearch, useWorkspace } from "../../workspace";
import css from "./plan.css?url";
import {
  dayNames,
  fileLines,
  isDay,
  litDays,
  localDay,
  moved,
  movedDays,
  type PlanField,
  type RepeatForm,
  readLines,
  readPlan,
  readPost,
  rhythm,
  ruleOf,
  weekday,
  weeks,
  whole,
  withoutLine,
} from "./plan-model";
import rings from "./rings-page.css?url";
import {
  type Preview,
  type ScheduleInput,
  schedulePlan,
} from "./schedule-model";
import { split12 } from "./session-panes";
import sessions from "./sessions.css?url";
import { Count, StockPlace, Unread } from "./stock-parts";

const WEEKS = 5;
const FREQUENCIES = [
  { value: "once", label: "Once" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
] as const;
const UNITS = {
  once: "time",
  daily: "day",
  weekly: "week",
  monthly: "month",
  yearly: "year",
};

const day = (at: number, zone: string, now: number, name = true) =>
  (name ? dayLabel : monthDay)(at, now, zone);

const Sheets = () => (
  <>
    <Styles href={rings} />
    <Styles href={sessions} />
    <Styles href={css} />
  </>
);

/**
 * Schedule and Import: one form, for whoever may schedule. `quiet` is Front Office's frame:
 * a plain head, its own address and the calendar beside the fields.
 */
export function Plan({ quiet = false }: { quiet?: boolean }) {
  const { pathname } = useLocation();
  const { guild, scheduler } = useWorkspace();
  const search = useSearch({ strict: false });
  // Nothing private is read for somebody who may not schedule.
  const query = useQuery({ ...dashboardQuery(guild), enabled: scheduler });
  const [saved, setSaved] = useState({ count: 0, turn: 0 });
  const importing = quiet
    ? search.view === "import"
    : pathname === grindPaths.import;
  const home = quiet ? "/sessions" : grindPaths.sessions;
  const title = importing ? "Import schedule" : "Schedule";
  const { data } = query;
  const refused = accessRefused(query.error);
  const allowed =
    data && !refused && (data.schedulingOnly || moduleOn(data, "sharpening"));
  if (data && allowed && scheduler)
    return (
      <PlanForm
        key={`${guild}:${pathname}:${importing}:${saved.turn}`}
        quiet={quiet}
        data={data}
        importing={importing}
        receipt={saved.count}
        onStay={(count) => setSaved((old) => ({ count, turn: old.turn + 1 }))}
      />
    );
  const settled = !scheduler || data || refused;
  // Nothing says yet what the page is, so nothing of it is promised.
  if (!settled && !query.isFetched)
    return (
      <>
        <Sheets />
        <Pending page />
      </>
    );
  return (
    <StockPlace
      id={title}
      title={title}
      sign={importing ? <Upload /> : <CalendarPlus />}
    >
      <Sheets />
      {settled ? (
        <Empty
          poster
          action={
            !scheduler || allowed ? (
              <Link
                className={buttonClass({ variant: "secondary" })}
                to={home}
                search={scopedSearch(search, guild, { view: undefined })}
              >
                Sessions
              </Link>
            ) : (
              <a
                className={buttonClass({ variant: "secondary" })}
                href={publicUrl("/apps", window.location.origin)}
              >
                My apps
              </a>
            )
          }
        >
          {!scheduler || allowed
            ? "Scheduling access required"
            : "Sharpening access required"}
        </Empty>
      ) : (
        <Unread
          said="Couldn’t load the schedule"
          retry={() => void query.refetch()}
        />
      )}
    </StockPlace>
  );
}

function PlanForm({
  data,
  importing,
  receipt,
  onStay,
  quiet,
}: {
  quiet: boolean;
  data: Dashboard;
  importing: boolean;
  receipt: number;
  onStay: (count: number) => void;
}) {
  const { guild, serverClock } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const client = useQueryClient();
  const isCurrent = useCurrentPage();
  const write = useWrite(guild, data.csrf, false, "always");
  const sending = useRef(false);
  const { settings, channels, roles } = data;
  const zone = settings.timeZone ?? DEFAULT_TIMEZONE;
  const now = useSessionClock([], zone, serverClock, true);
  const [input, setInput] = useState<ScheduleInput>(() => ({
    description: "",
    date: "",
    time: "",
    slots: String(Math.min(8, settings.maxSlots)),
    channelId:
      channels.find((item) => item.id === settings.announcementChannelId)?.id ??
      "",
    daysBefore: String(settings.announcementDaysBefore),
    priorityRoleId:
      roles.find((item) => item.id === settings.priorityRoleId)?.id ?? "",
    publicAt: "",
    schedule: "",
  }));
  const [repeat, setRepeat] = useState<RepeatForm>({
    frequency: "once",
    interval: "1",
    weekdays: [],
    monthly: "date",
    end: "never",
    until: "",
    count: "4",
  });
  const [begun] = useState(() => JSON.stringify([input, repeat]));
  const scheduled = useRef(false);
  const unsaved = JSON.stringify([input, repeat]) !== begun;
  // Leaving with something set is asked about; not while it is being saved, nor on the way out after.
  const question = useBlocker({
    withResolver: true,
    enableBeforeUnload: () => unsaved && !scheduled.current,
    shouldBlockFn: ({ current, next }) => {
      const to = next.search as { guild?: string; view?: string };
      const from = current.search as { guild?: string; view?: string };
      return (
        unsaved &&
        !write.isPending &&
        !scheduled.current &&
        (current.pathname !== next.pathname ||
          from.view !== to.view ||
          from.guild !== to.guild)
      );
    },
  });
  const [sent, setSent] = useState(0);
  const [refusal, setRefusal] = useState("");
  const form = useRef<HTMLDivElement>(null);
  const paste = useRef<HTMLTextAreaElement>(null);
  const read = useMemo(
    () =>
      importing
        ? undefined
        : readPlan(input, repeat, settings, now, channels, roles),
    [importing, input, repeat, settings, now, channels, roles],
  );
  const lines = useMemo(
    () => (importing ? readLines(input, settings, now) : undefined),
    [importing, input, settings, now],
  );
  const found = read?.problems ?? readPost(input, channels);
  const shown = sent ? found : {};
  const problem = (field: PlanField) => shown[field];
  const errors = Object.values(shown);
  const busy = write.isPending;
  const booking = Boolean(input.priorityRoleId || input.publicAt);
  const [priority, setPriority] = useState(booking);

  // A refused press goes to the first field that has to be put right.
  useLayoutEffect(() => {
    if (!sent) return;
    form.current
      ?.querySelector<HTMLElement>(
        ':is(input, select, textarea, button)[aria-invalid="true"]',
      )
      ?.focus();
  }, [sent]);

  function update(next: Partial<ScheduleInput>) {
    setInput((old) => ({ ...old, ...next }));
    setRefusal("");
  }
  function pick(date: string) {
    // A weekly session moves with the day it is put on.
    if (isDay(date))
      setRepeat((old) => {
        if (old.frequency !== "weekly") return old;
        const was = isDay(input.date) ? weekday(input.date) : 0;
        const weekdays = movedDays(old.weekdays, was, weekday(date));
        return { ...old, weekdays };
      });
    update({ date });
  }
  /** Puts the caret on the line that has to be put right. */
  function fix(line: number) {
    const field = paste.current;
    if (!field) return;
    const before = input.schedule.split("\n").slice(0, line - 1);
    const from = before.reduce((sum, text) => sum + text.length + 1, 0);
    const text = input.schedule.split("\n")[line - 1] ?? "";
    field.focus();
    field.setSelectionRange(from, from + text.length);
  }
  const back = scopedSearch(search, guild, { view: undefined });
  const other = quiet
    ? {
        to: "/sessions" as const,
        search: scopedSearch(search, guild, {
          view: importing ? "schedule" : "import",
        }),
      }
    : {
        to: importing ? grindPaths.schedule : grindPaths.import,
        search: scopedSearch(search, guild),
      };
  const leave = () =>
    void navigate({
      to: quiet ? "/sessions" : grindPaths.sessions,
      search: back,
      replace: true,
    });

  async function submit() {
    if (busy || sending.current) return;
    // Read again at the press: the clock may have passed the deadline.
    const at = Math.floor(serverNowMs(serverClock) / 1000);
    let payload: object;
    if (importing) {
      if (lines?.bad.length || !lines?.good.length) return;
      if (Object.keys(found).length) return setSent((old) => old + 1);
      try {
        payload = schedulePlan(input, settings, at, true).payload;
      } catch (error) {
        return setRefusal(error instanceof Error ? error.message : "");
      }
    } else {
      const latest = readPlan(input, repeat, settings, at, channels, roles);
      if (!latest.plan) {
        if (latest.problems.priorityRoleId || latest.problems.publicAt)
          setPriority(true);
        return setSent((old) => old + 1);
      }
      payload = latest.plan.payload;
    }
    sending.current = true;
    setRefusal("");
    try {
      const { created = 0 } = await write.mutateAsync(payload);
      await client.invalidateQueries(
        { queryKey: dashboardQuery(guild).queryKey },
        { cancelRefetch: false },
      );
      scheduled.current = true;
      if (data.schedulingOnly) {
        // Nothing else is open to this person: the page says it and starts over.
        if (isCurrent()) onStay(created);
      } else {
        toast(`${counted(created, "session")} scheduled.`);
        if (isCurrent()) leave();
      }
    } catch (error) {
      setRefusal(
        error instanceof Error ? error.message : "Couldn’t schedule it.",
      );
    } finally {
      sending.current = false;
    }
  }

  useTop(quiet ? null : "accent");
  // A scheduler without the list starts on the form; the others come through its button.
  const steps = [
    ...(data.schedulingOnly ? [] : ["sessions-schedule"]),
    "office-schedule-date",
    "office-schedule-slots",
    "office-schedule-post",
    ...(channels.length ? ["office-schedule-channel"] : []),
  ];
  useTourPlan(
    "officeSessions",
    quiet && !importing
      ? { subject: `${zone}:${!data.schedulingOnly}:${receipt}`, steps }
      : undefined,
  );
  const start = read?.plan?.dates[0]?.startsAt;
  const timed = input.time ? split12(clockOf(input.time)) : undefined;
  const dated = isDay(input.date);
  const total = read?.plan && whole(input, repeat, zone);
  const count = Number(input.slots);
  const slots =
    count >= 1 && count <= settings.maxSlots ? count : settings.maxSlots;
  const minutes = settings.slotMinutes;

  const big: [string, string] = importing
    ? [
        lines?.good.length ? counted(lines.good.length, "session") : "Paste it",
        "",
      ]
    : dated || timed
      ? [
          `${dated ? dayNames[weekday(input.date) - 1]?.slice(0, 3) : "Day?"}${timed ? ` ${timed.hour12}` : ""}`,
          timed?.period ?? "",
        ]
      : ["When?", ""];
  const fact = dated && dateLabel(input.date, clubToday());
  const summary = importing
    ? ""
    : total?.last && start
      ? `${counted(total.count, "session")}, ${day(start, zone, now)} to ${day(total.last, zone, now)}`
      : start
        ? repeat.frequency === "once"
          ? `${day(start, zone, now)}, ${clock(start, zone)}`
          : `${rhythm(repeat)} from ${day(start, zone, now, false)}`
        : "";
  const wrong =
    refusal ||
    (importing && lines?.bad.length
      ? `${counted(lines.bad.length, "line")} to fix`
      : errors.length > 1
        ? `${errors.length} things to fix`
        : errors[0]);

  return (
    <>
      <Sheets />
      {question.status === "blocked" && (
        <ConfirmDialog
          title="Discard changes?"
          tone="danger"
          confirm="Discard"
          onConfirm={question.proceed}
          onClose={question.reset}
        />
      )}
      <Place
        id={importing ? "Import schedule" : "Schedule"}
        title={importing ? "Import schedule" : "Schedule"}
        paint={quiet ? "snow" : "accent"}
        low={quiet}
        sign={importing ? <Upload /> : <CalendarPlus />}
        fact={(!quiet && fact) || undefined}
        wide
        action={
          quiet && (
            <Link className={buttonClass({ variant: "secondary" })} {...other}>
              {importing ? (
                <CalendarPlus size={18} aria-hidden />
              ) : (
                <Upload size={18} aria-hidden />
              )}
              {importing ? "Schedule" : "Import"}
            </Link>
          )
        }
        poster={
          quiet ? undefined : (
            <div className="grind-plan__face">
              <p
                key={big.join()}
                className="grind-plan__big"
                style={{ "--em": breadth(...big) } as CSSProperties}
              >
                {big[0]}
                {big[1] && <small>{big[1]}</small>}
              </p>
              {!importing && (
                <Rack
                  places={slots}
                  start={start}
                  minutes={minutes}
                  zone={zone}
                />
              )}
            </div>
          )
        }
      >
        {receipt > 0 && (
          <p className="grind-plan__receipt" role="status">
            <Check size={20} aria-hidden />
            {counted(receipt, "session")} scheduled
          </p>
        )}
        <div className="grind-plan" ref={form}>
          <Form
            className="grind-plan__form"
            data-import={importing || undefined}
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            {importing && lines ? (
              <>
                <div className="grind-plan__paste">
                  <Field label="One session a line: date, time, name, slots">
                    <textarea
                      ref={paste}
                      name="schedule"
                      rows={7}
                      value={input.schedule}
                      spellCheck={false}
                      placeholder="2027-01-05 | 18:00 | Winter skills | 8"
                      aria-invalid={lines.bad.length > 0 || undefined}
                      onChange={(event) =>
                        update({ schedule: event.currentTarget.value })
                      }
                      disabled={busy}
                    />
                  </Field>
                  <FileChoice
                    disabled={busy}
                    onText={(schedule) => update({ schedule })}
                    onRefuse={setRefusal}
                  />
                </div>
                <div className="grind-plan__rest">
                  <Post
                    tour={quiet}
                    input={input}
                    update={update}
                    channels={channels}
                    problem={problem}
                    busy={busy}
                  />
                </div>
                <div className="grind-plan__dates" data-tour="grind-preview">
                  <Lines
                    good={lines.good}
                    bad={lines.bad}
                    zone={zone}
                    onFix={(line) => fix(line)}
                    onRemove={(line) =>
                      update({ schedule: withoutLine(input.schedule, line) })
                    }
                    busy={busy}
                  />
                </div>
              </>
            ) : (
              <>
                <Field
                  label="Name players see"
                  className="grind-plan__name"
                  error={problem("description")}
                >
                  <input
                    name="description"
                    maxLength={200}
                    value={input.description}
                    autoComplete="off"
                    aria-required
                    disabled={busy}
                    onChange={(event) =>
                      update({ description: event.currentTarget.value })
                    }
                  />
                </Field>
                <Calendar
                  zone={zone}
                  now={now}
                  value={dated ? input.date : ""}
                  lit={(to) => litDays(input, repeat, zone, to)}
                  sessions={data.sessions}
                  onPick={pick}
                />
                <div className="grind-plan__rest" data-tour="grind-dates">
                  <div
                    className="grind-plan__two"
                    data-tour={quiet ? "office-schedule-date" : undefined}
                  >
                    <DateField
                      label="Day"
                      name="date"
                      value={input.date}
                      onValueChange={pick}
                      error={problem("date")}
                      disabled={busy}
                    />
                    <DateField
                      label={`Time ${zoneLabel(zone, dated ? input.date : undefined)}`}
                      name="time"
                      type="time"
                      value={input.time}
                      onValueChange={(time) => update({ time })}
                      date={input.date}
                      timeZone={zone}
                      error={problem("time")}
                      disabled={busy}
                    />
                  </div>
                  <div data-tour={quiet ? "office-schedule-slots" : undefined}>
                    <Count
                      label="Slots"
                      name="slots"
                      value={input.slots}
                      onChange={(value) => update({ slots: value })}
                      min={1}
                      max={settings.maxSlots}
                      after={
                        read?.plan?.dates[0]?.endsAt &&
                        `Ends ${clock(read.plan.dates[0].endsAt, zone)}`
                      }
                      disabled={busy}
                      error={problem("slots")}
                    />
                  </div>
                  <Rhythm
                    titled={quiet}
                    form={repeat}
                    date={dated ? input.date : ""}
                    onChange={(next) => {
                      setRepeat((old) => ({ ...old, ...next }));
                      setRefusal("");
                    }}
                    problem={problem}
                    busy={busy}
                  />
                  <h2>Post</h2>
                  <Post
                    tour={quiet}
                    input={input}
                    update={update}
                    channels={channels}
                    problem={problem}
                    busy={busy}
                  />
                  <details
                    className="grind-plan__fold"
                    open={priority}
                    onToggle={(event) => setPriority(event.currentTarget.open)}
                  >
                    <summary>
                      <ChevronRight size={20} aria-hidden />
                      Priority booking
                    </summary>
                    <div className="grind-plan__two">
                      <Field
                        label="Books first"
                        error={problem("priorityRoleId")}
                      >
                        <Options
                          name="priorityRoleId"
                          value={input.priorityRoleId}
                          onChange={(event) =>
                            update({
                              priorityRoleId: event.currentTarget.value,
                            })
                          }
                          options={[{ id: "", name: "Nobody" }, ...roles]}
                          disabled={busy}
                        />
                      </Field>
                      <Field
                        label={`Opens to everyone ${zoneLabel(zone, isDay(input.publicAt.slice(0, 10)) ? input.publicAt.slice(0, 10) : undefined)}`}
                        error={problem("publicAt")}
                      >
                        <input
                          type="datetime-local"
                          name="publicAt"
                          value={input.publicAt}
                          onChange={(event) =>
                            update({ publicAt: event.currentTarget.value })
                          }
                          disabled={busy}
                        />
                      </Field>
                    </div>
                  </details>
                </div>
                <div className="grind-plan__dates" data-tour="grind-preview">
                  {read?.plan && (
                    <Dates
                      dates={read.plan.dates}
                      form={repeat}
                      total={total}
                      zone={zone}
                      now={now}
                      close={settings.bookingCloseMinutes}
                      sessions={data.sessions}
                      rack={
                        quiet && (
                          <Rack
                            places={slots}
                            start={start}
                            minutes={minutes}
                            zone={zone}
                          />
                        )
                      }
                    />
                  )}
                </div>
              </>
            )}
            <div className="grind-plan__foot" data-wrong={!!wrong || undefined}>
              {wrong ? (
                <p role="alert">
                  <CircleAlert size={18} aria-hidden />
                  {wrong}
                </p>
              ) : (
                <p>{summary}</p>
              )}
              <div>
                {quiet && !data.schedulingOnly ? (
                  <Link
                    className={buttonClass({ variant: "secondary" })}
                    to="/sessions"
                    search={back}
                  >
                    Cancel
                  </Link>
                ) : !quiet && data.schedulingOnly ? (
                  <Link
                    className={buttonClass({ variant: "secondary" })}
                    {...other}
                  >
                    {importing ? "Schedule" : "Import"}
                  </Link>
                ) : null}
                <Button
                  variant="primary"
                  type="submit"
                  disabled={
                    busy ||
                    (importing && (!lines?.good.length || lines.bad.length > 0))
                  }
                >
                  {importing ? "Import" : "Schedule"}
                </Button>
              </div>
            </div>
          </Form>
        </div>
      </Place>
    </>
  );
}

/** The session's slots on their shelf, at their times once it has a start. */
function Rack({
  places,
  start,
  minutes,
  zone,
}: {
  places: number;
  start?: number;
  minutes?: number;
  zone: string;
}) {
  return (
    <ol
      className="grind-sessions__rack grind-plan__rack"
      aria-hidden="true"
      style={{ "--places": places } as CSSProperties}
    >
      {Array.from({ length: places }, (_, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a slot is its number
        <li key={index} data-open>
          <i />
          <time>
            {start && minutes
              ? split12(clock(start + index * minutes * 60, zone)).hour12
              : index + 1}
          </time>
        </li>
      ))}
    </ol>
  );
}

/** "18:00" as "6:00 PM". */
const clockOf = (time: string) => {
  const [hour = 0, minute = 0] = time.split(":").map(Number);
  return clockOfDay(hour * 60 + minute);
};
/** The days of a week, Sunday first, by the numbers a repeat knows them by. */
const WEEK = [7, 1, 2, 3, 4, 5, 6];
/** How wide the big words are in the display face, in ems. */
const breadth = (text: string, small: string) =>
  [...text].reduce(
    (sum, letter) =>
      sum +
      (/[1:.,\sIil]/.test(letter) ? 0.25 : /[MWmw]/.test(letter) ? 0.66 : 0.46),
    small ? 0.36 : 0,
  );

type Update = (next: Partial<ScheduleInput>) => void;
type Problem = (field: PlanField) => string | undefined;

function Post({
  tour,
  input,
  update,
  channels,
  problem,
  busy,
}: {
  tour: boolean;
  input: ScheduleInput;
  update: Update;
  channels: Dashboard["channels"];
  problem: Problem;
  busy: boolean;
}) {
  return (
    <div className="grind-plan__post" data-tour="grind-announcement">
      <div data-tour={tour ? "office-schedule-channel" : undefined}>
        <Field label="Channel" error={problem("channelId")}>
          <Options
            name="channelId"
            value={input.channelId}
            onChange={(event) =>
              update({ channelId: event.currentTarget.value })
            }
            options={[
              ...(input.channelId
                ? []
                : [{ id: "", name: "Choose a channel" }]),
              ...channels.map((item) => ({ ...item, name: `#${item.name}` })),
            ]}
            disabled={busy}
          />
        </Field>
      </div>
      <div data-tour={tour ? "office-schedule-post" : undefined}>
        <Field
          label="Post"
          suffix="days before"
          className="grind-plan__before"
          error={problem("daysBefore")}
        >
          <input
            name="daysBefore"
            inputMode="numeric"
            autoComplete="off"
            value={input.daysBefore}
            onChange={(event) =>
              update({
                daysBefore: event.currentTarget.value
                  .replace(/\D/g, "")
                  .slice(0, 3),
              })
            }
            disabled={busy}
          />
        </Field>
      </div>
    </div>
  );
}

function Rhythm({
  titled,
  form,
  date,
  onChange,
  problem,
  busy,
}: {
  titled: boolean;
  form: RepeatForm;
  date: string;
  onChange: (next: Partial<RepeatForm>) => void;
  problem: Problem;
  busy: boolean;
}) {
  const unit = UNITS[form.frequency];
  return (
    <div className="grind-plan__repeat">
      {titled && (
        <b className="grind-plan__titled" aria-hidden="true">
          Repeat
        </b>
      )}
      <Slab
        label="Repeat"
        options={FREQUENCIES}
        value={form.frequency}
        onChange={(frequency) =>
          onChange({
            frequency,
            ...(frequency === "weekly" &&
              !form.weekdays.length &&
              date && { weekdays: [weekday(date)] }),
            ...(!form.until && date && { until: moved(date, 28) }),
          })
        }
        disabled={busy}
      />
      {form.frequency !== "once" && (
        <div className="grind-plan__rule">
          <div className="grind-plan__two">
            <Field
              label="Every"
              className="grind-plan__before"
              suffix={form.interval === "1" ? unit : `${unit}s`}
              error={problem("interval")}
            >
              <input
                name="interval"
                inputMode="numeric"
                autoComplete="off"
                value={form.interval}
                onChange={(event) =>
                  onChange({
                    interval: event.currentTarget.value
                      .replace(/\D/g, "")
                      .slice(0, 2),
                  })
                }
                disabled={busy}
              />
            </Field>
            <Field label="Ends">
              <Options
                name="end"
                value={form.end}
                onChange={(event) =>
                  onChange({
                    end: event.currentTarget.value as RepeatForm["end"],
                  })
                }
                options={[
                  { id: "never", name: "Never" },
                  { id: "date", name: "On a date" },
                  { id: "count", name: "After a number" },
                ]}
                disabled={busy}
              />
            </Field>
          </div>
          {form.frequency === "weekly" && (
            <fieldset disabled={busy}>
              <legend>On</legend>
              <div className="grind-plan__days">
                {WEEK.map((own) => {
                  const name = dayNames[own - 1] as string;
                  const on = form.weekdays.includes(own);
                  return (
                    <button
                      key={name}
                      type="button"
                      aria-label={name}
                      aria-pressed={on}
                      aria-invalid={!!problem("weekdays") || undefined}
                      onClick={() => {
                        feel("tick");
                        onChange({
                          weekdays: on
                            ? form.weekdays.filter((item) => item !== own)
                            : [...form.weekdays, own],
                        });
                      }}
                    >
                      {name.slice(0, 3)}
                    </button>
                  );
                })}
              </div>
              {problem("weekdays") && (
                <p className="field-error">
                  <CircleAlert size={15} aria-hidden />
                  {problem("weekdays")}
                </p>
              )}
            </fieldset>
          )}
          {form.frequency === "monthly" && (
            <Field label="On">
              <Options
                name="monthly"
                value={form.monthly}
                onChange={(event) =>
                  onChange({
                    monthly: event.currentTarget.value as RepeatForm["monthly"],
                  })
                }
                options={[
                  { id: "date", name: "Same day of the month" },
                  { id: "weekday", name: "Same weekday of the month" },
                ]}
                disabled={busy}
              />
            </Field>
          )}
          {form.end === "date" && (
            <DateField
              label="Last day"
              name="until"
              value={form.until}
              min={date || undefined}
              onValueChange={(until) => onChange({ until })}
              error={problem("until")}
              disabled={busy}
            />
          )}
          {form.end === "count" && (
            <Field
              label="How many"
              className="grind-plan__before"
              suffix={form.count === "1" ? "session" : "sessions"}
              error={problem("count")}
            >
              <input
                name="count"
                inputMode="numeric"
                autoComplete="off"
                value={form.count}
                onChange={(event) =>
                  onChange({
                    count: event.currentTarget.value
                      .replace(/\D/g, "")
                      .slice(0, 4),
                  })
                }
                disabled={busy}
              />
            </Field>
          )}
        </div>
      )}
    </div>
  );
}

function Calendar({
  zone,
  now,
  value,
  lit,
  sessions,
  onPick,
}: {
  zone: string;
  now: number;
  value: string;
  lit: (to: string) => Set<string>;
  sessions: Dashboard["sessions"];
  onPick: (date: string) => void;
}) {
  const today = localDay(now, zone);
  const [from, setFrom] = useState(today);
  const [seen, setSeen] = useState(value);
  const [at, setAt] = useState("");
  const grid = useRef<HTMLDivElement>(null);
  const days = weeks(from, WEEKS);
  const first = days[0] ?? today;
  const last = days.at(-1) ?? today;
  // A day that is typed brings its weeks.
  if (value !== seen) {
    setSeen(value);
    if (value && (value < first || value > last) && value >= today)
      setFrom(value);
  }
  const on = lit(last);
  const held = new Map<string, number>();
  for (const session of sessions) {
    if (sessionStatus(session, now) === "cancelled") continue;
    const date = localDay(session.startsAt, zone);
    held.set(date, (held.get(date) ?? 0) + 1);
  }
  const year =
    last.slice(0, 4) === today.slice(0, 4) ? "" : ` ${last.slice(0, 4)}`;
  const inside = (date: string) => date >= first && date <= last;
  const stop =
    at && inside(at)
      ? at
      : value && inside(value)
        ? value
        : first > today
          ? first
          : today;
  const page = (weeksOn: number) => {
    const to = moved(first, weeksOn * 7);
    // biome-ignore lint/complexity/useMathMinMax: these are days, not numbers
    setFrom(to < today ? today : to);
    setAt("");
  };
  function move(event: KeyboardEvent<HTMLButtonElement>, date: string) {
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[
      event.key
    ];
    if (!by) return;
    event.preventDefault();
    const to = moved(date, by);
    if (to < today) return;
    if (!inside(to)) setFrom(by < 0 ? moved(first, -28) : moved(first, 28));
    setAt(to);
    requestAnimationFrame(() =>
      grid.current?.querySelector<HTMLElement>(`[data-day="${to}"]`)?.focus(),
    );
  }
  return (
    <div className="grind-plan__cal">
      <div className="grind-plan__month">
        <b aria-live="polite">
          {first.slice(0, 7) === last.slice(0, 7)
            ? `${monthOf(first, true)}${year}`
            : `${monthOf(first)} to ${monthOf(last)}${year}`}
        </b>
        <IconButton
          label="Earlier"
          disabled={first <= today}
          onClick={() => page(-4)}
        >
          <ChevronLeft size={20} aria-hidden />
        </IconButton>
        <IconButton label="Later" onClick={() => page(4)}>
          <ChevronRight size={20} aria-hidden />
        </IconButton>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would be a field of the form */}
      <div
        className="grind-plan__grid"
        role="group"
        aria-label="Days"
        ref={grid}
      >
        {WEEK.map((day) => (
          <span key={day} aria-hidden="true">
            {dayNames[day - 1]?.slice(0, 3)}
          </span>
        ))}
        {days.map((date, index) => {
          const count = held.get(date) ?? 0;
          const here = on.has(date);
          const label = dayOfDate(date, clubToday());
          return (
            <button
              key={date}
              type="button"
              data-day={date}
              data-on={here || undefined}
              data-today={date === today || undefined}
              disabled={date < today}
              tabIndex={date === stop ? 0 : -1}
              aria-pressed={here}
              aria-label={[
                label,
                count && `${counted(count, "session")} already`,
              ]
                .filter(Boolean)
                .join(", ")}
              onClick={() => {
                feel("tick");
                setAt(date);
                onPick(date);
              }}
              onKeyDown={(event) => move(event, date)}
            >
              {Number(date.slice(8))}
              {(index === 0 || date.endsWith("-01")) && (
                <small>{monthOf(date)}</small>
              )}
              {count > 0 && (
                <span aria-hidden="true">
                  {Array.from({ length: Math.min(3, count) }, (_, bar) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: a bar is one session
                    <i key={bar} />
                  ))}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function Dated({
  at,
  zone,
  children,
}: {
  at: number;
  zone: string;
  children: ReactNode;
}) {
  const date = gameDateTime(at, zone);
  return (
    <li>
      <time dateTime={new Date(at * 1000).toISOString()}>
        <b>{date.day}</b>
        {monthOf(date)}
      </time>
      <div>{children}</div>
    </li>
  );
}

function Dates({
  dates,
  form,
  total,
  zone,
  now,
  close,
  sessions,
  rack,
}: {
  rack?: ReactNode;
  dates: Preview[];
  form: RepeatForm;
  total?: { count: number; last?: number };
  zone: string;
  now: number;
  close?: number;
  sessions: Dashboard["sessions"];
}) {
  const [first] = dates;
  if (!first) return null;
  const posts = (date: Preview) =>
    date.publishAt <= now + 60
      ? "Posts now"
      : `Posts ${day(date.publishAt, zone, now, false)}, ${clock(date.publishAt, zone)}`;
  // What else is on that day, so that nobody plans the same evening twice.
  const same = (at: number) =>
    sessions.find(
      (item) =>
        sessionStatus(item, now) !== "cancelled" &&
        localDay(item.startsAt, zone) === localDay(at, zone),
    );
  const others = same(first.startsAt);
  const more = total ? total.count - dates.length : 0;
  const repeats = form.frequency !== "once" && ruleOf(form);
  return (
    <>
      <h2>
        {repeats ? "Dates" : day(first.startsAt, zone, now)}
        {repeats && <em>{rhythm(form)}</em>}
      </h2>
      {rack}
      <ul className="grind-plan__facts">
        <li>
          <Clock3 size={18} aria-hidden />
          {clock(first.startsAt, zone)}
          {first.endsAt && ` to ${clock(first.endsAt, zone)}`}
        </li>
        {first.closesAt !== undefined && !!close && (
          <li>
            <CalendarX size={18} aria-hidden />
            Bookings close {clock(first.closesAt, zone)}
          </li>
        )}
        {!repeats && (
          <li>
            <Megaphone size={18} aria-hidden />
            {posts(first)}
          </li>
        )}
        {first.publicAt !== null && (
          <li>
            <Users size={18} aria-hidden />
            Everyone from {day(first.publicAt, zone, now, false)},{" "}
            {clock(first.publicAt, zone)}
          </li>
        )}
        {!repeats && others && (
          <li data-warn>
            <TriangleAlert size={18} aria-hidden />
            {others.description}, {clock(others.startsAt, zone)} the same day
          </li>
        )}
      </ul>
      {repeats && (
        <>
          <ul className="grind-plan__list">
            {dates.map((date) => {
              const also = same(date.startsAt);
              return (
                <Dated key={date.startsAt} at={date.startsAt} zone={zone}>
                  <strong>{day(date.startsAt, zone, now)}</strong>
                  {posts(date)}
                  {also && (
                    <span data-warn>
                      Also {also.description}, {clock(also.startsAt, zone)}
                    </span>
                  )}
                </Dated>
              );
            })}
          </ul>
          {form.end === "never" ? (
            <p className="grind-plan__more">And on, until you stop it</p>
          ) : (
            more > 0 && (
              <p className="grind-plan__more">
                And {more} more
                {total?.last && `, the last ${day(total.last, zone, now)}`}
              </p>
            )
          )}
        </>
      )}
    </>
  );
}

function Lines({
  good,
  bad,
  zone,
  onFix,
  onRemove,
  busy,
}: {
  good: Preview[];
  bad: { line: number; text: string; error: string }[];
  zone: string;
  onFix: (line: number) => void;
  onRemove: (line: number) => void;
  busy: boolean;
}) {
  return (
    <>
      {bad.length > 0 && (
        <section>
          <h2>
            To fix <small>{bad.length}</small>
          </h2>
          <ul className="grind-plan__bad">
            {bad.map((item) => (
              <li key={item.line}>
                <b>
                  <span className="sr-only">Line </span>
                  {item.line}
                </b>
                <div>
                  <strong>{item.error}</strong>
                  <q>{item.text}</q>
                </div>
                <Button
                  onClick={() => onFix(item.line)}
                  disabled={busy}
                  aria-label={`Fix line ${item.line}`}
                >
                  Fix
                </Button>
                <Button
                  onClick={() => onRemove(item.line)}
                  disabled={busy}
                  aria-label={`Remove line ${item.line}`}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <h2>Sessions {good.length > 0 && <small>{good.length}</small>}</h2>
        {good.length ? (
          <ul className="grind-plan__list">
            {good.map((date) => (
              <Dated key={date.sourceLine} at={date.startsAt} zone={zone}>
                <strong>{date.description}</strong>
                {clock(date.startsAt, zone)}, {counted(date.slots, "slot")}
              </Dated>
            ))}
          </ul>
        ) : (
          <p className="grind-plan__more">
            {bad.length ? "None can be read" : "Nothing pasted yet"}
          </p>
        )}
      </section>
    </>
  );
}

function FileChoice({
  disabled,
  onText,
  onRefuse,
}: {
  disabled: boolean;
  onText: (text: string) => void;
  onRefuse: (words: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept=".txt,.csv,.tsv,text/plain,text/csv,text/tab-separated-values"
        onChange={async (event) => {
          const field = event.currentTarget;
          const file = field.files?.[0];
          field.value = "";
          if (!file) return;
          if (file.size > 100_000) return onRefuse("That file is too long");
          try {
            onText(fileLines(await file.text()));
          } catch {
            onRefuse("Couldn’t read that file");
          }
        }}
      />
      <Button onClick={() => input.current?.click()} disabled={disabled}>
        <FileUp size={18} aria-hidden />
        Choose a file
      </Button>
    </>
  );
}
