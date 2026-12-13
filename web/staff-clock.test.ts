import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Profile } from "../src/profiles";
import { rememberRun, runKey, storedRun } from "./apps/run";
import { profileQuery } from "./client";
import { activeReservations, priorWork } from "./player";
import { serverNowMs, workspaceClock } from "./server-clock";

vi.hoisted(() => {
  vi.stubGlobal("location", { search: "", origin: "https://sharpen.example" });
});

const zone = "America/Los_Angeles";
const before = Date.parse("2030-01-05T23:58:00-08:00");
const minute = 60_000;
const booking = (startsAt: number): Profile["reservations"][number] => ({
  session_id: String(startsAt),
  description: "Saturday skate",
  channel_id: "channel",
  starts_at: startsAt / 1000,
  session_starts_at: startsAt / 1000,
  slot: 0,
  hollow_id: "radius-1_2",
  completed_at: null,
  actual_hollow_id: null,
  actual_cycles_per_blade: null,
  outcome: null,
  cancelled: 0,
  hollow_change: 0,
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Staff working across club midnight", () => {
  it("defaults to the nearest reservation and shows the club day's walk-in receipt", () => {
    vi.useFakeTimers({ now: before + 60 * minute });
    const serverClock = workspaceClock(before / 1000);
    const current = booking(before - minute);
    const next = booking(before + 60 * minute);
    const profile = {
      reservations: [next, current],
      history: [
        {
          id: 1,
          session_id: "manual:one",
          description: "Walk-in",
          hollow_id: "radius-1_2",
          created_at: before - minute,
          cycles: 6,
        },
      ],
    };
    const day = new Intl.DateTimeFormat("en-US", { timeZone: zone });
    const receipt = () =>
      priorWork(profile, { kind: "adhoc" }, zone, serverClock);
    expect(activeReservations(profile, day)).toEqual([next]);
    expect(activeReservations(profile, day, serverClock)).toEqual([
      current,
      next,
    ]);
    expect(receipt()?.completedAt).toBe(before - minute);
    vi.advanceTimersByTime(2 * minute);
    expect(activeReservations(profile, day, serverClock)).toEqual([next]);
    expect(receipt()).toBeUndefined();
  });

  it("restores a saved walk-in only for that operator, club and club day", () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      setItem: storage.set.bind(storage),
      getItem: storage.get.bind(storage),
    });
    vi.useFakeTimers({ now: before + 60 * minute });
    const serverClock = workspaceClock(before / 1000);
    const key = runKey("sharpening", "alex", "one");
    const walkIn = { kind: "adhoc" };
    const read = (id: string) =>
      storedRun(id, (value) => value, zone, serverClock);
    rememberRun(key, walkIn, zone, serverClock);
    expect(read(key)).toEqual(walkIn);
    expect(read(runKey("sharpening", "alex", "two"))).toBeUndefined();
    expect(read(runKey("sharpening", "kim", "one"))).toBeUndefined();
    vi.advanceTimersByTime(2 * minute);
    expect(read(key)).toBeUndefined();
  });

  it.each([-1, 1])(
    "ignores a %i hour phone correction until the club clock advances",
    (offset) => {
      vi.useFakeTimers({ now: before + offset * 60 * minute });
      const sample = workspaceClock(before / 1000);
      vi.setSystemTime(before);
      expect(serverNowMs(sample)).toBe(before);
      vi.advanceTimersByTime(minute);
      expect(serverNowMs(sample)).toBe(before + minute);
      const refreshed = workspaceClock(before / 1000 + 3600);
      expect(serverNowMs(refreshed)).toBe(before + 60 * minute);
      expect(serverNowMs(workspaceClock(Number.NaN))).toBe(Date.now());
    },
  );

  it.each(["alex", "kim"])(
    "keeps a late profile read from reopening an expired shift for the same viewer (%s)",
    async (viewer) => {
      vi.useFakeTimers({ now: before });
      vi.stubGlobal("location", { origin: "https://sharpen.example" });
      const profile = (id: string, age: number) =>
        Response.json({
          guildId: "one",
          enabledModules: ["sharpening"],
          profile: { discord_id: id },
          now: before / 1000 + age,
        });
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValueOnce(profile("alex", 0))
          .mockImplementationOnce(async () => {
            vi.advanceTimersByTime(7500);
            return profile(viewer, 1);
          })
          .mockResolvedValueOnce(profile(viewer, 3600)),
      );
      const client = new QueryClient();
      const read = () => client.fetchQuery(profileQuery("one"));
      try {
        await read();
        const late = await read();
        const end = before + 6000;
        expect(serverNowMs(late.serverClock) >= end).toBe(viewer === "alex");
        const resumed = await read();
        expect(serverNowMs(resumed.serverClock)).toBe(before + 60 * minute);
      } finally {
        client.clear();
      }
    },
  );
});
