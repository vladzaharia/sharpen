import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { parseLocalTime } from "../src/model";
import {
  nextDate,
  nextOccurrence,
  parseRepeat,
  type RepeatRule,
  type RepeatSchedule,
} from "../src/recurrence";
import { validateSettings } from "../src/settings";
import {
  admin,
  channelId,
  guildId,
  namespace,
  nextId,
  workshop,
} from "./helpers";
import { outbound } from "./setup";

describe("calendar repeats", () => {
  it("anchors intervals to the first civil date and skips missing monthly dates", () => {
    const weekly: RepeatRule = {
      frequency: "weekly",
      interval: 2,
      weekdays: [1, 4],
      end: { kind: "never" },
    };
    expect(nextDate("2030-01-08", "2030-01-08", weekly)).toBe("2030-01-10");
    expect(nextDate("2030-01-08", "2030-01-11", weekly)).toBe("2030-01-21");
    expect(
      nextDate("2030-01-31", "2030-02-01", {
        ...weekly,
        frequency: "monthly",
        interval: 1,
        monthly: "date",
      }),
    ).toBe("2030-03-31");
    expect(
      nextDate("2030-01-08", "2030-02-01", {
        ...weekly,
        frequency: "monthly",
        interval: 1,
        monthly: "weekday",
      }),
    ).toBe("2030-02-12");
    expect(
      nextDate("2028-02-29", "2029-01-01", {
        ...weekly,
        frequency: "yearly",
        interval: 1,
      }),
    ).toBe("2032-02-29");
    expect(() =>
      parseRepeat({ ...weekly, weekdays: [] }, "2030-01-08"),
    ).toThrow("weekday");
    expect(() => validateSettings({ timeZone: "Moon/Base" })).toThrow(
      "Unknown time zone",
    );
    expect(
      nextDate("2030-01-08", "2030-01-11", {
        ...weekly,
        end: { kind: "date", date: "2030-01-18" },
      }),
    ).toBeUndefined();
  });
  it("uses each server’s own zone and preserves unrelated booking settings", async () => {
    const otherId = nextId();
    const other = namespace().getByName(otherId);
    await workshop().mutate(admin, guildId, {
      action: "settings",
      requestId: crypto.randomUUID(),
      settings: { slotMinutes: 9, organizerRoleId: nextId() },
    });
    await workshop().mutate(admin, guildId, {
      action: "settings",
      requestId: crypto.randomUUID(),
      settings: { timeZone: "Asia/Kathmandu" },
    });
    await evictDurableObject(workshop());
    const { settings } = await workshop().dashboard(admin);
    expect(settings.timeZone).toBe("Asia/Kathmandu");
    expect(settings.slotMinutes).toBe(9);
    expect(settings.organizerRoleId).toBeTruthy();
    expect(await other.timeZone()).toBe("America/Los_Angeles");
    await other.mutate(admin, otherId, {
      action: "settings",
      requestId: crypto.randomUUID(),
      settings: { timeZone: "UTC" },
    });
    expect(await other.timeZone()).toBe("UTC");
    expect(await workshop().timeZone()).toBe("Asia/Kathmandu");
  });
  it("skips generated sessions and priority openings during a DST gap or fold", () => {
    const schedule: RepeatSchedule = {
      timeZone: "America/Toronto",
      anchor: "2030-03-03",
      time: "02:30",
      opening: "",
      rule: {
        frequency: "weekly",
        interval: 1,
        weekdays: [7],
        end: { kind: "never" },
      },
    };
    expect(nextOccurrence(schedule, "2030-03-04")?.date).toBe("2030-03-17");
    expect(
      nextOccurrence({ ...schedule, timeZone: "UTC" }, "2030-03-04")?.date,
    ).toBe("2030-03-10");
    expect(
      nextOccurrence(
        {
          ...schedule,
          anchor: "2030-10-27",
          time: "18:00",
          opening: "2030-10-27T01:30",
        },
        "2030-11-01",
      )?.date,
    ).toBe("2030-11-10");
    expect(() =>
      nextOccurrence({ ...schedule, anchor: "2030-03-10" }, "2030-03-10"),
    ).toThrow("daylight-saving");
  });
  it("creates a series once, advances it after eviction, and cancels this and following dates", async () => {
    await workshop().mutate(admin, guildId, {
      action: "settings",
      requestId: crypto.randomUUID(),
      settings: { timeZone: "America/Toronto" },
    });
    outbound.mockImplementation(async () =>
      Response.json({ id: nextId(), guild_id: guildId, type: 0 }),
    );
    const payload = {
      action: "schedule",
      requestId: crypto.randomUUID(),
      channelId,
      daysBefore: 3,
      sessions: [
        {
          date: "2030-01-02",
          time: "18:00",
          description: "Practice",
          slots: 4,
          priorityRoleId: nextId(),
          publicAt: "2030-01-02 14:00",
        },
      ],
      repeat: {
        frequency: "weekly",
        interval: 2,
        weekdays: [3],
        end: { kind: "never" },
      },
    };
    await Promise.all([
      workshop().mutate(admin, guildId, payload),
      workshop().mutate(admin, guildId, payload),
    ]);
    const original = (await workshop().dashboard(admin)).sessions;
    expect(original).toHaveLength(3);
    expect(new Set(original.map((s) => s.seriesId)).size).toBe(1);
    expect(
      original.some(
        (s) =>
          s.startsAt === parseLocalTime("2030-01-02 18:00", "America/Toronto"),
      ),
    ).toBe(true);
    await workshop().mutate(admin, guildId, {
      action: "settings",
      requestId: crypto.randomUUID(),
      settings: { timeZone: "Asia/Tokyo" },
    });
    await evictDurableObject(workshop());
    vi.setSystemTime(new Date("2030-03-05T12:00:00Z"));
    outbound.mockImplementation(async () => Response.json({ id: nextId() }));
    await runDurableObjectAlarm(workshop());
    await runDurableObjectAlarm(workshop());
    const series = (await workshop().dashboard(admin)).sessions;
    expect(new Set(series.map((s) => s.startsAt)).size).toBe(series.length);
    const march = series.find(
      (s) =>
        s.startsAt === parseLocalTime("2030-03-13 18:00", "America/Toronto"),
    );
    expect(march?.publicAt).toBe(
      parseLocalTime("2030-03-13 14:00", "America/Toronto"),
    );
    await workshop().mutate(admin, guildId, {
      action: "cancel-session",
      sessionId: march?.id,
      scope: "following",
      requestId: crypto.randomUUID(),
    });
    expect(
      (await workshop().dashboard(admin)).sessions
        .filter((s) => s.startsAt >= (march?.startsAt ?? 0))
        .every((s) => s.cancelled),
    ).toBe(true);
    expect(
      await runInDurableObject(workshop(), (_i, state) =>
        state.storage.sql.exec("SELECT id FROM session_series").toArray(),
      ),
    ).toHaveLength(0);
  });
  it("applies a changed booking role to the templates of recurring series", async () => {
    outbound.mockImplementation(async () =>
      Response.json({ id: nextId(), guild_id: guildId, type: 0 }),
    );
    await workshop().mutate(admin, guildId, {
      action: "schedule",
      requestId: crypto.randomUUID(),
      channelId,
      daysBefore: 3,
      sessions: [
        {
          date: "2030-01-02",
          time: "18:00",
          description: "Practice",
          slots: 4,
        },
      ],
      repeat: {
        frequency: "weekly",
        interval: 1,
        weekdays: [3],
        end: { kind: "never" },
      },
    });
    const role = nextId();
    await workshop().mutate(admin, guildId, {
      action: "settings",
      requestId: crypto.randomUUID(),
      settings: { bookingRoleId: role },
    });
    const templates = await runInDurableObject(workshop(), (_i, state) =>
      state.storage.sql
        .exec<{ role: string }>(
          "SELECT json_extract(template,'$.base.bookingRoleId') AS role FROM session_series",
        )
        .toArray(),
    );
    expect(templates).toHaveLength(1);
    expect(templates[0]?.role).toBe(role);
  });
});
