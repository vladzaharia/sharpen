import { Temporal } from "@js-temporal/polyfill";
import { clockIssue } from "../../../packages/ui/src/date-values";
import { counted } from "../../../src/copy";
import { gameDateTime } from "../../../src/core/game-clock";
import { parseLocalTime } from "../../../src/local-time";
import {
  addCalendarDays,
  nextOccurrence,
  parseRepeat,
  type RepeatRule,
} from "../../../src/recurrence";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import {
  type Preview,
  type ScheduleInput,
  schedulePlan,
} from "./schedule-model";

export const MOST = 60;
const LONG = 400;
type Settings = Parameters<typeof schedulePlan>[1];

export type RepeatForm = {
  frequency: "once" | RepeatRule["frequency"];
  interval: string;
  weekdays: number[];
  monthly: "date" | "weekday";
  end: "never" | "date" | "count";
  until: string;
  count: string;
};
export type PlanField =
  | "description"
  | "channelId"
  | "date"
  | "time"
  | "slots"
  | "interval"
  | "weekdays"
  | "until"
  | "count"
  | "daysBefore"
  | "priorityRoleId"
  | "publicAt"
  | "schedule";
export type Problems = Partial<Record<PlanField, string>>;

const words = (error: unknown) =>
  error instanceof Error ? error.message : "Choose another time.";
const number = (value: string) => (/^\d+$/.test(value) ? Number(value) : NaN);
const within = (value: string, least: number, most: number) =>
  number(value) >= least && number(value) <= most;
export const isDay = (value: string) => {
  try {
    return (
      /^\d{4}-\d{2}-\d{2}$/.test(value) && !!Temporal.PlainDate.from(value)
    );
  } catch {
    return false;
  }
};
export const weekday = (date: string) =>
  Temporal.PlainDate.from(date).dayOfWeek;

export function ruleOf(form: RepeatForm): RepeatRule | undefined {
  if (form.frequency === "once") return;
  return {
    frequency: form.frequency,
    interval: number(form.interval),
    ...(form.frequency === "weekly" && {
      weekdays: [...form.weekdays].sort((a, b) => a - b),
    }),
    ...(form.frequency === "monthly" && { monthly: form.monthly }),
    end:
      form.end === "count"
        ? { kind: "count", count: number(form.count) }
        : form.end === "date"
          ? { kind: "date", date: form.until }
          : { kind: "never" },
  };
}

/** A weekly session moves with its day. A day that is chosen already is not moved onto. */
export const movedDays = (days: number[], was: number, day: number) =>
  days.includes(day) ? days : [...days.filter((item) => item !== was), day];

/** The server's refusals, in the words and at the field of this form. */
function placed(
  message: string,
  close = 0,
  opened = false,
): [PlanField, string] {
  if (message.includes("future.") && message.includes("sharpening time"))
    return ["time", "That time is past"];
  if (message.includes("deadline") || message.includes("announcement must"))
    return [
      "time",
      close
        ? `Bookings close ${close % 60 ? `${close} minutes` : counted(close / 60, "hour")} before. Start later`
        : "Start later",
    ];
  if (message.includes("public opening must"))
    return [
      "publicAt",
      opened
        ? "That time is past"
        : "It opens to everyone before the session starts",
    ];
  if (message.includes("repeat pattern"))
    return ["date", "No session falls in that repeat"];
  return ["date", message];
}

/** Every problem of the form at its field, and the plan once there is none. */
export function readPlan(
  input: ScheduleInput,
  form: RepeatForm,
  settings: Settings,
  now: number,
  channels: readonly { id: string }[],
  roles: readonly { id: string }[],
): { problems: Problems; plan?: ReturnType<typeof schedulePlan> } {
  const zone = settings.timeZone ?? DEFAULT_TIMEZONE;
  const problems: Problems = {};
  if (!input.description.trim()) problems.description = "Give it a name";
  if (!isDay(input.date)) problems.date = "Pick a day";
  if (!input.time) problems.time = "Set a time";
  else if (!problems.date)
    try {
      parseLocalTime(`${input.date} ${input.time}`, zone);
    } catch (error) {
      problems.time = clockIssue(input.date, input.time, zone) || words(error);
    }
  if (!within(input.slots, 1, settings.maxSlots))
    problems.slots = `Slots go from 1 to ${settings.maxSlots}`;
  if (form.frequency !== "once") {
    if (!within(form.interval, 1, 99))
      problems.interval = "Repeat every 1 to 99";
    if (form.frequency === "weekly" && !form.weekdays.length)
      problems.weekdays = "Choose at least one day";
    if (form.end === "date" && !isDay(form.until))
      problems.until = "Pick the last day";
    else if (form.end === "date" && !problems.date && form.until < input.date)
      problems.until = "The last day comes after the first";
    if (form.end === "count" && !within(form.count, 1, 9999))
      problems.count = "From 1 to 9999 sessions";
  }
  Object.assign(problems, readPost(input, channels));
  if (input.priorityRoleId && !roles.some((x) => x.id === input.priorityRoleId))
    problems.priorityRoleId = "Choose who books first";
  else if (input.publicAt && !input.priorityRoleId)
    problems.priorityRoleId = "Choose who books first";
  if (input.priorityRoleId && !input.publicAt)
    problems.publicAt = "Say when it opens to everyone";
  else if (input.publicAt)
    try {
      parseLocalTime(input.publicAt.replace("T", " "), zone);
    } catch (error) {
      const [date = "", time = ""] = input.publicAt.split("T");
      problems.publicAt = clockIssue(date, time, zone) || words(error);
    }
  if (Object.keys(problems).length) return { problems };
  try {
    return {
      problems,
      plan: schedulePlan(input, settings, now, false, ruleOf(form)),
    };
  } catch (error) {
    const opened =
      Boolean(input.publicAt) &&
      parseLocalTime(input.publicAt.replace("T", " "), zone) <= now;
    const [field, text] = placed(
      words(error),
      settings.bookingCloseMinutes,
      opened,
    );
    return { problems: { [field]: text } };
  }
}

export function readPost(
  input: ScheduleInput,
  channels: readonly { id: string }[],
): Problems {
  return {
    ...(!channels.some((x) => x.id === input.channelId) && {
      channelId: "Choose a channel",
    }),
    ...(!within(input.daysBefore, 0, 60) && {
      daysBefore: "Post 0 to 60 days before",
    }),
  };
}

export type Bad = { line: number; text: string; error: string };

/** A pasted schedule, line by line: what it makes and what has to be put right. */
export function readLines(
  input: ScheduleInput,
  settings: Settings,
  now: number,
): { good: Preview[]; bad: Bad[] } {
  const good: Preview[] = [];
  const bad: Bad[] = [];
  const rest = within(input.daysBefore, 0, 60) ? input.daysBefore : "0";
  for (const [index, raw] of input.schedule.split("\n").entries()) {
    const text = raw.trim();
    if (!text) continue;
    const line = index + 1;
    try {
      const { dates } = schedulePlan(
        { ...input, daysBefore: rest, schedule: text },
        settings,
        now,
        true,
      );
      if (good.length + bad.length >= MOST)
        bad.push({ line, text, error: `At most ${MOST} sessions at once` });
      else for (const date of dates) good.push({ ...date, sourceLine: line });
    } catch (error) {
      bad.push({
        line,
        text,
        error: lineWords(
          words(error).replace(/^Line \d+: /, ""),
          text,
          settings,
        ),
      });
    }
  }
  return { good, bad };
}

function lineWords(message: string, text: string, settings: Settings) {
  const [date = "", time = ""] = text.split("|").map((part) => part.trim());
  if (message.startsWith("Use date |"))
    return "Needs date, time, name and slots";
  if (message.startsWith("Use a name")) return "Give it a name";
  if (message.startsWith("Choose between"))
    return `Slots go from 1 to ${settings.maxSlots}`;
  if (message.startsWith("Use YYYY"))
    return /^\d{4}-\d{2}-\d{2}$/.test(date)
      ? "Write the time as 18:00"
      : "Write the date as 2027-01-05";
  if (message.startsWith("That date or time")) {
    if (!isDay(date)) return "No such date";
    const [hour = 0, minute = 0] = time.split(":").map(Number);
    return hour > 23 || minute > 59
      ? "No such time"
      : clockIssue(date, time, settings.timeZone) || message;
  }
  const [field, said] = placed(message, settings.bookingCloseMinutes);
  return field === "date" ? message : said;
}

export const withoutLine = (text: string, line: number) =>
  text
    .split("\n")
    .filter((_, index) => index !== line - 1)
    .join("\n");

/** How many sessions a repeat makes and when the last one is; nothing for one without an end. */
export function whole(
  input: ScheduleInput,
  form: RepeatForm,
  zone = DEFAULT_TIMEZONE,
): { count: number; last?: number } | undefined {
  const rule = ruleOf(form);
  if (!rule || rule.end.kind === "never") return;
  const series = {
    anchor: input.date,
    time: input.time,
    opening: input.publicAt.replace("T", " "),
    timeZone: zone,
    rule,
  };
  let cursor = input.date;
  let count = 0;
  let last = 0;
  // A long repeat is only followed as far as a page can say it at once.
  const most = rule.end.kind === "count" ? rule.end.count : LONG;
  if (most > LONG) return { count: most };
  while (count < most) {
    const at = nextOccurrence(series, cursor);
    if (!at) break;
    count++;
    last = at.startsAt;
    cursor = addCalendarDays(at.date, 1);
  }
  return count && (count < LONG || rule.end.kind === "count")
    ? { count, last }
    : undefined;
}

const DAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
export const dayNames = DAYS;
const listed = (names: string[]) =>
  names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

export function rhythm(form: RepeatForm) {
  const every = number(form.interval);
  if (form.frequency === "once" || !every) return "";
  const unit = {
    daily: "day",
    weekly: "week",
    monthly: "month",
    yearly: "year",
  }[form.frequency];
  if (form.frequency !== "weekly")
    return every === 1
      ? `Every ${unit}`
      : every === 2
        ? `Every other ${unit}`
        : `Every ${every} ${unit}s`;
  const days = listed(
    [...form.weekdays].sort((a, b) => a - b).map((day) => DAYS[day - 1] ?? ""),
  );
  if (!days) return "";
  if (every === 1) return `Every ${days}`;
  if (every === 2) return `Every other ${days}`;
  return `Every ${every} weeks on ${days}`;
}

/** The weeks of the calendar from the Monday of the week that holds `from`. */
export function weeks(from: string, count: number) {
  const start = Temporal.PlainDate.from(from);
  const monday = start.subtract({ days: start.dayOfWeek - 1 });
  return Array.from({ length: count * 7 }, (_, index) =>
    monday.add({ days: index }).toString(),
  );
}
export const localDay = (at: number, zone: string) =>
  gameDateTime(at, zone).toPlainDate().toString();
export const moved = (date: string, days: number) =>
  addCalendarDays(date, days);

/** The days of a repeat between two dates, for the calendar. */
export function litDays(
  input: Pick<ScheduleInput, "date" | "time">,
  form: RepeatForm,
  zone: string,
  to: string,
) {
  const days = new Set<string>();
  if (!isDay(input.date)) return days;
  days.add(input.date);
  const rule = ruleOf(form);
  if (!rule) return days;
  try {
    const anchor = input.date;
    const most = rule.end.kind === "count" ? rule.end.count : LONG;
    const series = {
      anchor,
      time: input.time || "12:00",
      opening: "",
      timeZone: zone,
      rule: parseRepeat(rule, anchor),
    };
    days.clear();
    let cursor = anchor;
    while (days.size < most) {
      const at = nextOccurrence(series, cursor);
      if (!at || at.date > to) break;
      days.add(at.date);
      cursor = addCalendarDays(at.date, 1);
    }
  } catch {
    // A repeat that is not whole yet lights only its first day.
    days.add(input.date);
  }
  return days;
}

/** A file from a spreadsheet, in the lines that are pasted by hand. */
export const fileLines = (text: string) =>
  text
    .replace(/^\uFEFF/, "")
    .split(/\r\n?|\n/)
    .map((line) => {
      if (line.includes("|")) return line;
      const by = line.includes("\t") ? "\t" : ",";
      const parts = line
        .split(by)
        .map((part) => part.trim().replace(/^"(.*)"$/, "$1"));
      return parts.length > 1 ? parts.join(" | ") : line;
    })
    .join("\n")
    .trimEnd();
