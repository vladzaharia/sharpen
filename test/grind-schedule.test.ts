import { describe, expect, it } from "vitest";
import { parseLocalTime } from "../src/local-time";
import type { RepeatRule } from "../src/recurrence";
import {
  type ScheduleInput,
  schedulePlan,
} from "../web/apps/sharpening/schedule-model";

const settings = {
  timeZone: "America/Los_Angeles",
  maxSlots: 14,
  slotMinutes: 8,
  bookingCloseMinutes: 35,
};
const input: ScheduleInput = {
  description: "Sunday skate",
  date: "2030-02-03",
  time: "18:30",
  slots: "12",
  daysBefore: "3",
  channelId: "100000000000000011",
  priorityRoleId: "",
  publicAt: "",
  schedule: "",
};
const now = parseLocalTime("2030-01-01 12:00", settings.timeZone);
const draft = (fields: Partial<ScheduleInput>, repeat?: RepeatRule) =>
  schedulePlan({ ...input, ...fields }, settings, now, false, repeat);
const paste = (schedule: string) =>
  schedulePlan({ ...input, schedule }, settings, now, true);

describe("scheduling preview", () => {
  it("uses the stored slot duration, cutoff, announcement and zone", () => {
    const plan = draft({});
    const start = parseLocalTime("2030-02-03 18:30", settings.timeZone);
    expect(plan.dates).toEqual([
      {
        description: input.description,
        startsAt: start,
        endsAt: start + 96 * 60,
        slots: 12,
        closesAt: start - 35 * 60,
        publishAt: start - 3 * 86400,
        publicAt: null,
      },
    ]);
    expect(draft({ daysBefore: "0" }).dates[0]?.publishAt).toBe(now);
    const partial = schedulePlan(
      input,
      { maxSlots: 12, timeZone: "Europe/Paris" },
      now,
      false,
    );
    expect(partial.dates[0]?.startsAt).toBe(
      parseLocalTime("2030-02-03 18:30", "Europe/Paris"),
    );
    expect(partial.dates[0]?.closesAt).toBeUndefined();
    expect(partial.dates[0]?.endsAt).toBeUndefined();
  });
  it("rejects local gaps and folds and skips invalid generated dates", () => {
    expect(() => draft({ date: "2030-03-10", time: "02:30" })).toThrow(
      /daylight-saving/,
    );
    expect(() => draft({ date: "2030-11-03", time: "01:30" })).toThrow(
      /daylight-saving/,
    );
    const weekly = draft(
      { date: "2030-03-03", time: "02:30" },
      {
        frequency: "weekly",
        interval: 1,
        weekdays: [7],
        end: { kind: "count", count: 2 },
      },
    );
    expect(weekly.dates[1]?.startsAt).toBe(
      parseLocalTime("2030-03-17 02:30", settings.timeZone),
    );
    expect(weekly.payload.sessions).toHaveLength(1);
    const monthly = draft(
      { date: "2030-01-31" },
      {
        frequency: "monthly",
        monthly: "date",
        interval: 1,
        end: { kind: "date", date: "2030-04-30" },
      },
    );
    expect(monthly.dates).toHaveLength(2);
    expect(monthly.dates[1]?.startsAt).toBe(
      parseLocalTime("2030-03-31 18:30", settings.timeZone),
    );
  });
  it("keeps the authorized public opening paired and never announces after closing", () => {
    const priorityRoleId = "100000000000000042";
    expect(() => draft({ priorityRoleId })).toThrow(/together/);
    const publicAt = "2030-02-02T09:00";
    expect(() => draft({ publicAt })).toThrow(/together/);
    expect(
      draft({ priorityRoleId, publicAt }).payload.sessions[0],
    ).toMatchObject({
      priorityRoleId,
      publicAt: "2030-02-02 09:00",
    });
    expect(() => draft({ date: "2030-01-01", time: "12:30" })).toThrow(
      /deadline/,
    );
    expect(() => draft({ daysBefore: "61" })).toThrow(/60/);
    expect(() => draft({ slots: "15" })).toThrow(/14 slots/);
    expect(() =>
      schedulePlan(
        input,
        { ...settings, bookingCloseMinutes: 5000 },
        now,
        false,
      ),
    ).toThrow(/post before/);
  });
  it("reports the physical source line, validates all rows and sends only session fields", () => {
    const line = "2030-05-12 | 16:50 | Sunday skate | 8";
    expect(() => paste(`${line}\n\n2030-03-10 | 02:10 | Practice | 2`)).toThrow(
      /Line 3:.*daylight-saving/,
    );
    expect(() => paste(`${line}\ninvalid`)).toThrow(/Line 2/);
    expect(() =>
      paste(`${line}\n2030-03-11 | 16:50 | Friday skate | 17`),
    ).toThrow(/Line 2:.*14 slots/);
    const rows = Array.from({ length: 60 }, () => line).join("\r\n");
    expect(() => paste(`${rows}\n${line}`)).toThrow(/Line 61/);
    const plan = paste(rows);
    expect(plan.payload.sessions).toHaveLength(60);
    expect(plan.payload.sessions[0]).toEqual({
      date: "2030-05-12",
      time: "16:50",
      description: "Sunday skate",
      slots: 8,
    });
  });
});
