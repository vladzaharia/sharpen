import { Temporal } from "@js-temporal/polyfill";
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
  type ReactNode,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ConfirmDialog, DateField, Empty } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { feel } from "../../../packages/ui/src/feel";
import { Slab } from "../../../packages/ui/src/slab";
import { ADD_SESSIONS_FROM_FILE, counted } from "../../../src/copy";
import {
  clock,
  clockOfDay,
  today as clubToday,
  dateLabel,
  dayLabel,
  dayOfDate,
  gameDateTime,
  monthAndYear,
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
import { fieldZone } from "../../team/format";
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
import { calendarGrid } from "../calendar/dates";
import type { CalendarItem } from "../calendar/model";
import { CalendarMonth } from "../calendar/month";
import monthCss from "../calendar/schedule.css?url";
import { OfficePane } from "../office/parts/office-pane";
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
  whole,
  withoutLine,
} from "./plan-model";
import rings from "./rings-page.css?url";
import {
  type Preview,
  type ScheduleInput,
  schedulePlan,
} from "./schedule-model";
import { ChannelField, RoleField, WhenFields } from "./session-fields";
import { NO_CHANNEL, split12 } from "./session-panes";
import { Shelf } from "./session-parts";
import sessions from "./sessions.css?url";
import { Count, NoAccess, StockPlace, Unread } from "./stock-parts";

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
    <Styles href={monthCss} />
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
  const title = !importing
    ? "Schedule"
    : quiet
      ? ADD_SESSIONS_FROM_FILE
      : "Import schedule";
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
      {!quiet ? (
        !settled ? (
          <Unread
            page
            said="Couldn’t load the schedule"
            retry={() => void query.refetch()}
          />
        ) : !scheduler || allowed ? (
          <NoAccess what="Scheduling">
            <Link
              className="er__btn"
              to={home}
              search={scopedSearch(search, guild, { view: undefined })}
            >
              Sessions
            </Link>
          </NoAccess>
        ) : (
          <NoAccess what="Sharpening" />
        )
      ) : settled ? (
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

/** The same form beside Front Office's list, for whoever has the list. */
export function PlanSide({
  data,
  importing,
}: {
  data: Dashboard;
  importing: boolean;
}) {
  return (
    <PlanForm
      beside
      quiet
      data={data}
      importing={importing}
      receipt={0}
      onStay={() => {}}
    />
  );
}

function PlanForm({
  data,
  importing,
  receipt,
  onStay,
  quiet,
  beside = false,
}: {
  /** It stands at the side of the list, which asks before it closes. */
  beside?: boolean;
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
        !beside &&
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
  // The server's word on the channel stands at the channel, as the page's own does.
  const channelRefused = !importing && refusal === NO_CHANNEL;
  const problem = (field: PlanField) =>
    shown[field] ??
    (field === "channelId" && channelRefused ? NO_CHANNEL : undefined);
  const errors = Object.values(shown);
  const busy = write.isPending;
  const booking = Boolean(input.priorityRoleId || input.publicAt);
  const [publicDate = "", publicTime = ""] = input.publicAt.split("T");
  const opens = (date: string, time: string) =>
    update({ publicAt: date || time ? `${date}T${time}` : "" });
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

  const shelf = (
    <Shelf slots={slots}>
      {(slot) =>
        start && minutes
          ? split12(clock(start + slot * minutes * 60, zone)).hour12
          : slot + 1
      }
    </Shelf>
  );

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
    (!channelRefused && refusal) ||
    (importing && lines?.bad.length
      ? `${counted(lines.bad.length, "line")} to fix`
      : errors.length || channelRefused
        ? `${counted(errors.length || 1, "thing")} to fix`
        : undefined);

  const name = !importing
    ? "Schedule"
    : quiet
      ? ADD_SESSIONS_FROM_FILE
      : "Import schedule";
  const done = !importing ? "Schedule" : quiet ? "Add sessions" : "Import";
  const blocked =
    busy || (importing && (!lines?.good.length || lines.bad.length > 0));
  const formId = useId();

  const fields = (
    <div className="grind-plan" ref={form}>
      <Form
        id={formId}
        inert={busy}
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
              <Field label="Date, time, name, slots">
                <textarea
                  ref={paste}
                  name="schedule"
                  rows={7}
                  value={input.schedule}
                  spellCheck={false}
                  placeholder="2027-01-05, 18:00, Winter skills, 8"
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
                <WhenFields
                  date={input.date}
                  time={input.time}
                  zone={zone}
                  onDate={pick}
                  onTime={(time) => update({ time })}
                  errors={{ date: problem("date"), time: problem("time") }}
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
                <RoleField
                  value={input.priorityRoleId}
                  roles={roles}
                  onChange={(priorityRoleId) => update({ priorityRoleId })}
                  error={problem("priorityRoleId")}
                  disabled={busy}
                />
                {/* A date and a time as above: empty ones look empty. */}
                <div className="grind-plan__two">
                  <WhenFields
                    labels={["Opens to everyone", "At"]}
                    names={["publicDate", "publicTime"]}
                    date={publicDate}
                    time={publicTime}
                    zone={zone}
                    onDate={(date) => opens(date, publicTime)}
                    onTime={(time) => opens(publicDate, time)}
                    errors={{ date: problem("publicAt") }}
                    disabled={busy}
                  />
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
                  rack={quiet && shelf}
                />
              )}
            </div>
          </>
        )}
        {!beside && (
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
              <Button variant="primary" type="submit" disabled={blocked}>
                {done}
              </Button>
            </div>
          </div>
        )}
      </Form>
    </div>
  );
  if (beside)
    return (
      <>
        <Sheets />
        <OfficePane
          title={name}
          onClose={leave}
          busy={busy}
          unsaved={unsaved && !scheduled.current}
          className="grind-plan__side"
          refusal={wrong}
          footer={
            <>
              {!wrong && summary && <p>{summary}</p>}
              <Button
                variant="primary"
                type="submit"
                form={formId}
                working={busy}
                disabled={blocked}
              >
                {done}
              </Button>
            </>
          }
        >
          {fields}
        </OfficePane>
      </>
    );

  return (
    <>
      <Sheets />
      {question.status === "blocked" && (
        <ConfirmDialog
          title="Discard changes?"
          tone="danger"
          confirm="Discard"
          cancel="Keep editing"
          onConfirm={question.proceed}
          onClose={question.reset}
        />
      )}
      <Place
        id={importing ? "Import schedule" : "Schedule"}
        title={name}
        paint={quiet ? "snow" : "accent"}
        low={quiet}
        sign={importing ? <Upload /> : <CalendarPlus />}
        fact={(!quiet && fact) || undefined}
        wide
        action={
          quiet && (
            <Link
              className={buttonClass(
                { variant: "secondary" },
                importing ? "" : "grind-plan__from-file",
              )}
              {...other}
            >
              {importing ? (
                <CalendarPlus size={18} aria-hidden />
              ) : (
                <Upload size={18} aria-hidden />
              )}
              {importing
                ? "Schedule"
                : quiet
                  ? ADD_SESSIONS_FROM_FILE
                  : "Import"}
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
              {!importing && shelf}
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
        {fields}
      </Place>
    </>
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
        <ChannelField
          value={input.channelId}
          channels={channels}
          onChange={(channelId) => update({ channelId })}
          error={problem("channelId")}
          disabled={busy}
        />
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
        className="grind-plan__repeat"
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
  const open = (date: string) => (date < today ? today : date);
  const [cursor, setCursor] = useState(() => open(value || today));
  const [seen, setSeen] = useState(value);
  // A day that is typed brings its month.
  if (value !== seen) {
    setSeen(value);
    if (value && value >= today) setCursor(value);
  }
  const last = calendarGrid(cursor, true).from.add({ days: 41 }).toString();
  const held = new Map<string, number>();
  for (const session of sessions) {
    if (sessionStatus(session, now) === "cancelled") continue;
    const date = localDay(session.startsAt, zone);
    held.set(date, (held.get(date) ?? 0) + 1);
  }
  const month = Temporal.PlainDate.from(cursor);
  const turn = (months: number) =>
    setCursor(open(month.add({ months }).toString()));
  return (
    <div className="grind-plan__cal">
      <div className="grind-plan__month">
        <b aria-live="polite">{monthAndYear(month)}</b>
        <IconButton
          label="Earlier"
          disabled={cursor.slice(0, 7) <= today.slice(0, 7)}
          onClick={() => turn(-1)}
        >
          <ChevronLeft size={20} aria-hidden />
        </IconButton>
        <IconButton label="Later" onClick={() => turn(1)}>
          <ChevronRight size={20} aria-hidden />
        </IconButton>
      </div>
      <CalendarMonth
        range={{ day: cursor, today }}
        byDay={NOTHING}
        choose={(date) => setCursor(open(date))}
        pick={{
          on: lit(last),
          from: today,
          held,
          label: (date) => {
            const count = held.get(date) ?? 0;
            return [
              dayOfDate(date, clubToday()),
              count && `${counted(count, "session")} already`,
            ]
              .filter(Boolean)
              .join(", ");
          },
          toggle: (date) => {
            feel("tick");
            setCursor(date);
            onPick(date);
          },
        }}
      />
    </div>
  );
}

const NOTHING = new Map<string, CalendarItem[]>();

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
          <h2>To fix</h2>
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
        <h2>Sessions</h2>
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
