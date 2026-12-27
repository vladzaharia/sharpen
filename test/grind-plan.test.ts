import { describe, expect, it } from "vitest";
import { parseLocalTime } from "../src/local-time";
import {
  fileLines,
  litDays,
  movedDays,
  type RepeatForm,
  readLines,
  readPlan,
  rhythm,
  whole,
  withoutLine,
} from "../web/apps/sharpening/plan-model";
import {
  type ScheduleInput,
  schedulePlan,
} from "../web/apps/sharpening/schedule-model";

const settings = {
  timeZone: "America/Los_Angeles",
  maxSlots: 20,
  slotMinutes: 5,
  bookingCloseMinutes: 60,
};
const now = parseLocalTime("2030-01-01 12:00", settings.timeZone);
const input: ScheduleInput = {
  description: "Winter skills",
  date: "2030-02-05",
  time: "18:00",
  slots: "8",
  daysBefore: "2",
  channelId: "1",
  priorityRoleId: "",
  publicAt: "",
  schedule: "",
};
const once: RepeatForm = {
  frequency: "once",
  interval: "1",
  weekdays: [2],
  monthly: "date",
  end: "never",
  until: "",
  count: "4",
};
const read = (fields: Partial<ScheduleInput>, form: Partial<RepeatForm> = {}) =>
  readPlan(
    { ...input, ...fields },
    { ...once, ...form },
    settings,
    now,
    [{ id: "1" }],
    [{ id: "9" }],
  );

describe("a new session", () => {
  it("sends what the old form sent", () => {
    expect(read({}).problems).toEqual({});
    expect(read({}).plan).toEqual(schedulePlan(input, settings, now, false));
  });

  it("says each problem at its field, all at once", () => {
    expect(
      read({
        description: " ",
        date: "",
        time: "",
        slots: "21",
        channelId: "",
        daysBefore: "61",
      }).problems,
    ).toEqual({
      description: "Give it a name",
      date: "Pick a day",
      time: "Set a time",
      slots: "Slots go from 1 to 20",
      channelId: "Choose a channel",
      daysBefore: "Post 0 to 60 days before",
    });
  });

  it("refuses an hour that the clocks skip or repeat", () => {
    expect(read({ date: "2030-03-10", time: "02:30" }).problems).toEqual({
      time: "Clocks skip this time. Choose another.",
    });
    expect(read({ date: "2030-11-03", time: "01:30" }).problems).toEqual({
      time: "This time occurs twice. Choose another.",
    });
  });

  it("puts the clock’s own refusals at the time", () => {
    expect(read({ date: "2030-01-01", time: "11:00" }).problems).toEqual({
      time: "That time is past",
    });
    expect(read({ date: "2030-01-01", time: "12:30" }).problems).toEqual({
      time: "Bookings close 1 hour before. Start later",
    });
  });

  it("wants both halves of priority booking, in order", () => {
    expect(read({ priorityRoleId: "9" }).problems).toHaveProperty("publicAt");
    expect(read({ publicAt: "2030-02-04T18:00" }).problems).toHaveProperty(
      "priorityRoleId",
    );
    expect(
      read({ priorityRoleId: "9", publicAt: "2030-02-06T18:00" }).problems,
    ).toEqual({ publicAt: "It opens to everyone before the session starts" });
  });

  it("says an opening to everyone that has passed", () => {
    expect(
      read({ priorityRoleId: "9", publicAt: "2029-12-31T18:00" }).problems,
    ).toEqual({ publicAt: "That time is past" });
  });

  it("moves a weekly day, and keeps the days when the new one is chosen", () => {
    expect(movedDays([2], 2, 4)).toEqual([4]);
    expect(movedDays([1, 2], 2, 4)).toEqual([1, 4]);
    expect(movedDays([2, 4], 2, 4)).toEqual([2, 4]);
  });

  it("reads a repeat", () => {
    const weekly = { frequency: "weekly", end: "count", count: "5" } as const;
    expect(read({}, weekly).plan?.dates).toHaveLength(4);
    expect(whole(input, { ...once, ...weekly }, settings.timeZone)).toEqual({
      count: 5,
      last: parseLocalTime("2030-03-05 18:00", settings.timeZone),
    });
    expect(whole(input, { ...once, frequency: "daily" })).toBeUndefined();
    expect(read({}, { ...weekly, weekdays: [] }).problems).toHaveProperty(
      "weekdays",
    );
    expect(
      read({}, { ...weekly, end: "date", until: "2030-02-01" }).problems,
    ).toHaveProperty("until");
  });

  it("says a rhythm", () => {
    const say = (form: Partial<RepeatForm>) => rhythm({ ...once, ...form });
    expect(say({ frequency: "weekly" })).toBe("Every Tuesday");
    expect(say({ frequency: "weekly", interval: "2" })).toBe(
      "Every other Tuesday",
    );
    expect(say({ frequency: "weekly", interval: "3", weekdays: [4, 2] })).toBe(
      "Every 3 weeks on Tuesday and Thursday",
    );
    expect(say({ frequency: "monthly" })).toBe("Every month");
  });
});

describe("a pasted schedule", () => {
  const schedule = [
    "2030-02-05 | 18:00 | Winter skills | 8",
    "",
    "2030-02-06 | 19:45 | Before Wolves",
    "2030-02-07 | 11:00 | Before Stick and Puck | 24",
    "2030-02-30 | 17:45 | Before Ice Owls | 6",
    "2030-02-08 | 25:00 | Late | 6",
    "2030-02-09 | 6pm | Late | 6",
  ].join("\n");

  it("names each bad line and keeps the good ones", () => {
    const { good, bad } = readLines({ ...input, schedule }, settings, now);
    expect(good.map((x) => [x.sourceLine, x.description])).toEqual([
      [1, "Winter skills"],
    ]);
    expect(bad.map((x) => [x.line, x.error])).toEqual([
      [3, "Use date, time, name, slots"],
      [4, "Slots go from 1 to 20"],
      [5, "No such date"],
      [6, "No such time"],
      [7, "Write the time as 18:00"],
    ]);
    expect(withoutLine(schedule, 3).split("\n")).toHaveLength(6);
  });

  it("takes commas and bars, and a name keeps its commas", () => {
    const mixed = [
      "2030-02-05, 18:00, Winter skills, 8",
      "2030-02-06,19:45,Skills, shooting, passing,12",
      "2030-02-07 | 11:00 | Stick, puck and coffee | 6",
      "2030-02-08, 18:00, 8",
      "2030-02-09, 6pm, Late, 6",
      "2030-02-10, 18:00, , 6",
    ].join("\n");
    const { good, bad } = readLines(
      { ...input, schedule: mixed },
      settings,
      now,
    );
    expect(good.map((x) => [x.sourceLine, x.description, x.slots])).toEqual([
      [1, "Winter skills", 8],
      [2, "Skills, shooting, passing", 12],
      [3, "Stick, puck and coffee", 6],
    ]);
    expect(bad.map((x) => [x.line, x.error])).toEqual([
      [4, "Use date, time, name, slots"],
      [5, "Write the time as 18:00"],
      [6, "Give it a name"],
    ]);
  });

  it("takes sixty and no more", () => {
    const lines = Array(61).fill("2030-02-05 | 18:00 | Skills | 8").join("\n");
    const { good, bad } = readLines(
      { ...input, schedule: lines },
      settings,
      now,
    );
    expect(good).toHaveLength(60);
    expect(bad).toMatchObject([{ line: 61 }]);
  });
});

it("lights the days of a repeat", () => {
  const weekly = { ...once, frequency: "weekly", weekdays: [2, 4] } as const;
  expect([
    ...litDays(
      input,
      { ...weekly, weekdays: [2, 4] },
      settings.timeZone,
      "2030-02-14",
    ),
  ]).toEqual(["2030-02-05", "2030-02-07", "2030-02-12", "2030-02-14"]);
});

it("reads a file of a spreadsheet", () => {
  expect(
    fileLines(
      '\uFEFF2030-02-05,18:00,"Skills",8\r\n2030-02-06\t18:00\tLate\t6\r\n',
    ),
  ).toBe("2030-02-05 | 18:00 | Skills | 8\n2030-02-06 | 18:00 | Late | 6");
});
