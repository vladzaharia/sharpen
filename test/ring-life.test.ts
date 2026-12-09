import { describe, expect, it } from "vitest";
import {
  action,
  admin,
  creation,
  failure,
  guildId,
  nextId,
  registeredHandle,
  reservations,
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
      generation: 1,
    });
    expect((await workshop().dashboard(admin)).stats.lowRings).toBe(1);
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "ring-remaining",
      hollow: "radius-1_2",
      remaining: 0,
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
