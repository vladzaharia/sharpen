import { parseLocalTime } from "../../../src/local-time";
import {
  addCalendarDays,
  leadDays,
  nextOccurrence,
  parseRepeat,
  type RepeatRule,
} from "../../../src/recurrence";
import { DEFAULT_TIMEZONE } from "../../../src/zones";

/** The parts of a pasted line. One with a bar is split at its bars. Else its first, second and
 * last parts are the date, the time and the slots, and the name between them keeps its commas. */
export function lineParts(line: string): string[] {
  const parts = line.split(line.includes("|") ? "|" : ",");
  return (
    line.includes("|") || parts.length < 4
      ? parts
      : [...parts.slice(0, 2), parts.slice(2, -1).join(","), ...parts.slice(-1)]
  ).map((part) => part.trim());
}

export type ScheduleInput = {
  description: string;
  date: string;
  time: string;
  slots: string;
  channelId: string;
  daysBefore: string;
  priorityRoleId: string;
  publicAt: string;
  schedule: string;
};

type Draft = {
  date: string;
  time: string;
  description: string;
  slots: number;
  priorityRoleId?: string;
  publicAt?: string;
};

type Rules = {
  timeZone?: string;
  maxSlots: number;
  slotMinutes?: number;
  bookingCloseMinutes?: number;
};

export type Preview = {
  sourceLine?: number;
  description: string;
  startsAt: number;
  slots: number;
  endsAt?: number;
  closesAt?: number;
  publishAt: number;
  publicAt: number | null;
};

/** The paste and the form share the same server-local clock and slot rules. */
export function schedulePlan(
  input: ScheduleInput,
  settings: Rules,
  now: number,
  importing: boolean,
  repeat?: RepeatRule,
) {
  const daysBefore = leadDays(
    input.daysBefore.trim() ? Number(input.daysBefore) : NaN,
  );
  const timeZone = settings.timeZone ?? DEFAULT_TIMEZONE;
  const dates: Preview[] = [];
  const sessions: Draft[] = [];

  function preview(
    entry: Draft,
    startsAt: number,
    publicAt: number | null,
  ): Preview {
    const closesAt =
      settings.bookingCloseMinutes === undefined
        ? undefined
        : startsAt - settings.bookingCloseMinutes * 60;
    const endsAt =
      settings.slotMinutes === undefined
        ? undefined
        : startsAt + entry.slots * settings.slotMinutes * 60;
    const publishAt =
      daysBefore === 0 ? now : Math.max(now, startsAt - daysBefore * 86400);
    if (startsAt <= now)
      throw new Error("Choose a sharpening time in the future.");
    if (closesAt !== undefined && closesAt <= now)
      throw new Error(
        "Choose a session whose booking deadline is still in the future.",
      );
    if (closesAt !== undefined && publishAt >= closesAt)
      throw new Error("The announcement must post before bookings close.");
    if (publicAt !== null && (publicAt <= now || publicAt >= startsAt))
      throw new Error(
        "The public opening must be in the future and before sharpening starts.",
      );
    return {
      description: entry.description,
      slots: entry.slots,
      startsAt,
      closesAt,
      endsAt,
      publishAt,
      publicAt,
    };
  }

  function add(entry: Draft, pattern?: RepeatRule, sourceLine?: number) {
    if (!entry.description.trim() || entry.description.length > 200)
      throw new Error("Use a name between 1 and 200 characters.");
    if (
      !Number.isInteger(entry.slots) ||
      entry.slots < 1 ||
      entry.slots > settings.maxSlots
    )
      throw new Error(`Choose between 1 and ${settings.maxSlots} slots.`);
    if (Boolean(entry.priorityRoleId) !== Boolean(entry.publicAt))
      throw new Error(
        "Choose a priority role and public opening time together.",
      );
    const startsAt = parseLocalTime(`${entry.date} ${entry.time}`, timeZone);
    const initial = preview(
      entry,
      startsAt,
      entry.publicAt ? parseLocalTime(entry.publicAt, timeZone) : null,
    );
    sessions.push(entry);
    if (!pattern) {
      dates.push(sourceLine ? { ...initial, sourceLine } : initial);
      return;
    }

    // Workshop materializes a rolling window. Only preview the next dates,
    // without treating them as the created count returned from that write.
    const anchor = entry.date;
    const rule = parseRepeat(pattern, anchor);
    const series = {
      anchor,
      time: entry.time,
      opening: entry.publicAt || "",
      timeZone,
      rule,
    };
    let cursor = anchor;
    const limit = rule.end.kind === "count" ? Math.min(rule.end.count, 4) : 4;
    while (dates.length < limit) {
      const occurrence = nextOccurrence(series, cursor);
      if (!occurrence) break;
      dates.push(preview(entry, occurrence.startsAt, occurrence.publicAt));
      cursor = addCalendarDays(occurrence.date, 1);
    }
    if (!dates.length)
      throw new Error("No sessions fall within this repeat pattern.");
  }

  if (importing) {
    for (const [index, line] of input.schedule.split("\n").entries()) {
      if (!line.trim()) continue;
      try {
        if (sessions.length >= 60)
          throw new Error("Schedule up to 60 sessions at once.");
        const parts = lineParts(line);
        if (parts.length !== 4) throw new Error("Use date, time, name, slots.");
        const [date = "", time = "", description = "", slots = ""] = parts;
        add(
          {
            date,
            time,
            description,
            slots: /^\d+$/.test(slots) ? Number(slots) : NaN,
          },
          undefined,
          index + 1,
        );
      } catch (error) {
        throw new Error(
          `Line ${index + 1}: ${error instanceof Error ? error.message : "Invalid session."}`,
        );
      }
    }
    if (!sessions.length) throw new Error("Enter at least one session.");
  } else {
    add(
      {
        date: input.date,
        time: input.time,
        description: input.description.trim(),
        slots: Number(input.slots),
        priorityRoleId: input.priorityRoleId,
        publicAt: input.publicAt.replace("T", " "),
      },
      repeat,
    );
  }
  return {
    dates,
    payload: {
      action: "schedule",
      repeat: importing ? undefined : repeat,
      channelId: input.channelId,
      daysBefore,
      sessions,
    },
  };
}
