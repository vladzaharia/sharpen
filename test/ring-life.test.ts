import { describe, expect, it } from "vitest";
import type { HollowStock } from "../src/hollows";
import { ringPercent, ringStatus } from "../src/ring-status";
import { oneRing } from "../src/sharpening/discord-queue";
import {
  action,
  admin,
  creation,
  failure,
  guildId,
  nextId,
  registeredHandle,
  reservations,
  userId,
  workshop,
} from "./helpers";

describe("replaceable ring life", () => {
  it("uses the 320-cycle rating and records actual cycles for both blades", async () => {
    const create = creation();
    await registeredHandle(create);
    await registeredHandle(action(create.id, "book"));
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "complete",
      sessionId: create.id,
      slot: 0,
      profileId: userId,
      cyclesPerBlade: 3,
    });
    const ring = (await workshop().dashboard(admin)).hollows.find(
      (h) => h.id === "radius-1_2",
    );
    expect(ring).toMatchObject({
      cycle_capacity: 320,
      cycles_used: 6,
      ring_uses: 1,
      uses: 1,
    });
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "usage",
      hollow: "radius-1_2",
      uses: 2,
      cyclesPerBlade: 4,
    });
    expect(
      (await workshop().dashboard(admin)).hollows.find(
        (h) => h.id === "radius-1_2",
      )?.cycles_used,
    ).toBe(22);
  });
  it("resets only the current ring and retains completion statistics and replacement history", async () => {
    const create = creation();
    await registeredHandle(create);
    await registeredHandle(action(create.id, "book"));
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "complete",
      sessionId: create.id,
      slot: 0,
      profileId: userId,
    });
    const reset = {
      requestId: crypto.randomUUID(),
      action: "replace-ring",
      hollow: "radius-1_2",
      generation: 1,
    };
    await workshop().mutate(admin, guildId, reset);
    await workshop().mutate(admin, guildId, reset);
    expect(
      await failure((i) =>
        i.mutate(admin, guildId, {
          requestId: crypto.randomUUID(),
          action: "complete",
          sessionId: create.id,
          slot: 0,
          profileId: userId,
        }),
      ),
    ).toContain("already recorded");
    const snapshot = await workshop().dashboard(admin);
    expect(snapshot.hollows.find((h) => h.id === "radius-1_2")).toMatchObject({
      generation: 2,
      cycles_used: 0,
      ring_uses: 0,
      uses: 1,
    });
    expect(snapshot.ringHistory).toHaveLength(1);
    expect(snapshot.ringHistory[0]).toMatchObject({
      cycles_used: 8,
      ring_uses: 1,
    });
    expect(snapshot.stats.completed).toBe(1);
  });
  it("can reconcile an existing ring, flags low life, and stops offering an empty ring", async () => {
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "ring-remaining",
      hollow: "radius-1_2",
      remaining: 16,
      shown: 5,
      generation: 1,
    });
    expect((await workshop().dashboard(admin)).stats.lowRings).toBe(1);
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "ring-remaining",
      hollow: "radius-1_2",
      remaining: 0,
      shown: 0,
      generation: 1,
    });
    const create = creation();
    await registeredHandle(create);
    expect(
      await registeredHandle(action(create.id, "book", nextId())),
    ).toMatchObject({ type: 4 });
    expect(await reservations(create.id)).toHaveLength(0);
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "replace-ring",
      hollow: "radius-1_2",
      generation: 1,
    });
    expect(
      await registeredHandle(action(create.id, "book", nextId())),
    ).toMatchObject({ type: 5 });
  });
});

describe("low and empty rings are worked out one way", () => {
  const cases = [
    { name: "fresh", remaining: 320, shown: 100, low: 20, expected: undefined },
    {
      name: "one above the threshold",
      remaining: 65,
      shown: 21,
      low: 20,
      expected: undefined,
    },
    {
      name: "at the threshold",
      remaining: 64,
      shown: 20,
      low: 20,
      expected: "low",
    },
    {
      name: "below the threshold",
      remaining: 63,
      shown: 20,
      low: 20,
      expected: "low",
    },
    {
      name: "5.3 percent left at a 5 percent threshold",
      remaining: 17,
      shown: 6,
      low: 5,
      expected: undefined,
    },
    {
      name: "5 percent left at a 5 percent threshold",
      remaining: 16,
      shown: 5,
      low: 5,
      expected: "low",
    },
    {
      name: "4.7 percent left at a 5 percent threshold",
      remaining: 15,
      shown: 5,
      low: 5,
      expected: "low",
    },
    { name: "empty", remaining: 0, shown: 0, low: 20, expected: "empty" },
    {
      name: "with a reservation pending",
      remaining: 65,
      shown: 21,
      low: 20,
      expected: undefined,
      reserve: true,
    },
    {
      name: "low with a reservation pending",
      remaining: 64,
      shown: 20,
      low: 20,
      expected: "low",
      reserve: true,
    },
    {
      name: "low after completed work",
      remaining: 64,
      shown: 20,
      low: 20,
      expected: "low",
      complete: true,
    },
  ] as const;
  it.each(cases)("$name", async (c) => {
    const create = creation();
    if ("reserve" in c || "complete" in c) {
      await registeredHandle(create);
      await registeredHandle(action(create.id, "book"));
    }
    if ("complete" in c) {
      await workshop().mutate(admin, guildId, {
        requestId: crypto.randomUUID(),
        action: "complete",
        sessionId: create.id,
        slot: 0,
        profileId: userId,
      });
    }
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { lowRingPercent: c.low },
    });
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "ring-remaining",
      hollow: "radius-1_2",
      remaining: c.remaining,
      generation: 1,
    });
    const snapshot = await workshop().dashboard(admin);
    const ring = snapshot.hollows.find((h) => h.id === "radius-1_2");
    expect(ring).toBeDefined();
    if (!ring) return;
    const remaining = (ring.cycle_capacity ?? 0) - (ring.cycles_used ?? 0);
    const capacity = ring.cycle_capacity ?? 0;
    expect(snapshot.settings.lowRingPercent).toBe(c.low);
    expect(snapshot.stats.lowRings).toBe(c.expected ? 1 : 0);
    const text = JSON.stringify(
      oneRing(
        {
          ...(ring as HollowStock),
          passes: 3,
          lowPercent: snapshot.settings.lowRingPercent,
          epoch: 0,
        },
        0,
      ),
    );
    expect(
      ringStatus(remaining, capacity, snapshot.settings.lowRingPercent),
    ).toBe(c.expected);
    expect(ringPercent(remaining, capacity)).toBe(c.shown);
    expect(text).toContain(`${remaining} of ${capacity} cycles`);
    expect(text.includes("**Low**")).toBe(c.expected === "low");
    expect(text.includes("**Empty**")).toBe(c.expected === "empty");
  });
});
