import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { sessionReview } from "../src/sharpening/work";
import {
  action,
  admin,
  creation,
  failure,
  guildId,
  namespace,
  nextId,
  registeredHandle,
  registerPlayer,
  userId,
  workshop,
} from "./helpers";

const booked = "radius-1_2",
  actual = "radius-5_8";
const operator = {
  ...admin,
  id: nextId(),
  permissions: "0",
  roles: [nextId()],
};
const request = () => crypto.randomUUID();
async function session() {
  const event = creation();
  await registeredHandle(event);
  await workshop().mutate(admin, guildId, {
    action: "settings",
    requestId: request(),
    settings: { operatorRoleId: operator.roles[0] },
  });
  await registeredHandle(action(event.id, "book"));
  return event.id;
}
const usage = () =>
  runInDurableObject(workshop(), (_i, state) =>
    state.storage.sql
      .exec("SELECT id,hollow_id,uses,cycles FROM usage_log ORDER BY id")
      .toArray(),
  );
async function ring(id: string) {
  return (await workshop().sharpenerDashboard(operator, guildId)).hollows.find(
    (h) => h.id === id,
  );
}
const walkIn = (profileId: string, eventId?: string) => ({
  requestId: request(),
  action: "profile-sharpen",
  profileId,
  eventId,
  hollow: booked,
  cyclesPerBlade: 9,
});
const roster = async (eventId: string) => {
  const full = await workshop().eventRoster(operator, eventId);
  expect(await workshop().liveRoster(operator.id, eventId)).toEqual(full);
  return full;
};

describe("sharpening receipts", () => {
  it("keeps Front Office completion and correction on the reviewed booking and ring", async () => {
    const sessionId = await session();
    const equipment = await workshop().equipmentDescriptor(
      operator,
      guildId,
      true,
    );
    const finish = {
      action: "complete",
      profileId: userId,
      sessionId,
      slot: 0,
      expectedBookedHollow: booked,
      expectedCompletedAt: null,
      actualHollow: booked,
      cyclesPerBlade: 6,
      ringGeneration: 1,
      equipmentEpoch: equipment.epoch,
      requestId: request(),
    };
    const save = (payload: Record<string, unknown>) =>
      workshop().submit(operator, guildId, payload);
    expect(
      await save({ ...finish, expectedBookedHollow: actual }),
    ).toMatchObject({
      field: "expectedBookedHollow",
    });
    await workshop().mutate(operator, guildId, {
      action: "replace-ring",
      hollow: booked,
      generation: 1,
      equipmentEpoch: equipment.epoch,
      requestId: request(),
    });
    expect(await save(finish)).toMatchObject({ field: "ringGeneration" });
    expect(await usage()).toEqual([]);
    const after = await roster(sessionId);
    expect(after.reservations[0]?.completed_at).toBeNull();
    expect(await ring(booked)).toMatchObject({ generation: 2, cycles_used: 0 });
    const current = { ...finish, ringGeneration: 2 };
    const accepted = await save(current);
    expect(accepted).toHaveProperty("result");
    const recorded = await roster(sessionId);
    const reverse = {
      ...current,
      correct: true,
      pairs: 0,
      requestId: request(),
    };
    expect(await save(reverse)).toMatchObject({ field: "expectedCompletedAt" });
    expect(await roster(sessionId)).toEqual(recorded);
    expect(await ring(booked)).toMatchObject({ cycles_used: 12 });
    await evictDurableObject(workshop());
    expect(await save(current)).toEqual(accepted);
    expect(await usage()).toHaveLength(1);
    const undo = {
      ...reverse,
      expectedCompletedAt: recorded.reservations[0]?.completed_at,
      ringGeneration: 1,
    };
    expect(await save(undo)).toHaveProperty("result");
    expect(await usage()).toEqual([]);
    expect(await ring(booked)).toMatchObject({ cycles_used: 0 });
  });

  it("records one use when a second try sends the same request again", async () => {
    const sessionId = await session();
    const guest = nextId();
    await registerPlayer(guest);
    const first = walkIn(guest, sessionId);
    await workshop().profileMutation(operator, first);
    await evictDurableObject(workshop());
    await workshop().profileMutation(operator, first);
    expect(await usage()).toHaveLength(1);
    expect(await ring(booked)).toMatchObject({ uses: 1, cycles_used: 18 });
  });

  it("binds a reviewed booking and Walk-in to the displayed ring while replay and correction keep the original usage", async () => {
    const sessionId = await session();
    const guest = nextId();
    await registerPlayer(guest);
    const peerId = nextId();
    const peer = namespace().getByName(peerId);
    const equipment = () =>
      workshop().equipmentDescriptor(operator, guildId, true);
    const original = await equipment();
    await peer.connectEquipment(admin, peerId, original);
    const remaining = async () =>
      (await equipment()).rings?.find((entry) => entry.id === booked);
    expect(await remaining()).toMatchObject({ remaining: 320, generation: 1 });
    const finish = {
      action: "profile-complete",
      profileId: userId,
      sessionId,
      slot: 0,
      expectedBookedHollow: booked,
      expectedCompletedAt: null,
      hollow: booked,
      cyclesPerBlade: 6,
      ringGeneration: 1,
      equipmentEpoch: original.epoch,
      requestId: request(),
    };
    const save = (data: Record<string, unknown>) =>
      workshop().submitProfile(operator, data);
    expect(
      await save({ ...finish, expectedBookedHollow: actual }),
    ).toMatchObject({
      error: expect.stringContaining("reservation changed"),
    });
    const replace = async (generation: number) =>
      peer.mutate(admin, peerId, {
        action: "replace-ring",
        hollow: booked,
        generation,
        equipmentEpoch: (await peer.equipmentDescriptor(admin, peerId)).epoch,
        requestId: request(),
      });
    await replace(1);
    for (const stale of [
      finish,
      {
        ...walkIn(guest, sessionId),
        ringGeneration: 1,
        equipmentEpoch: original.epoch,
      },
    ])
      expect(await save(stale)).toMatchObject({
        error: expect.stringContaining("ring was replaced"),
      });
    expect(await usage()).toEqual([]);
    expect(sessionReview(await roster(sessionId)).reviewed).toBe(0);
    const confirmed = { ...finish, ringGeneration: 2, requestId: request() };
    await workshop().profileMutation(operator, confirmed);
    expect(await remaining()).toMatchObject({ remaining: 308, generation: 2 });
    const receipt = (await roster(sessionId)).reservations[0];
    expect(receipt?.completed_at).toBeTruthy();
    await replace(2);
    await evictDurableObject(workshop());
    await workshop().profileMutation(operator, confirmed);
    expect(await usage()).toHaveLength(1);
    const reverse = {
      ...confirmed,
      correct: true,
      pairs: 0,
      cyclesPerBlade: 0,
      requestId: request(),
    };
    expect(await save(reverse)).toMatchObject({
      error: expect.stringContaining("reservation changed"),
    });
    await workshop().profileMutation(operator, {
      ...reverse,
      expectedCompletedAt: receipt?.completed_at,
    });
    expect(await usage()).toEqual([]);
    expect(await remaining()).toMatchObject({ remaining: 320, generation: 3 });
  });

  it("refuses new work after a pool change with identical ring generations", async () => {
    const id = await session();
    const guest = nextId();
    await registerPlayer(guest);
    const peerId = nextId();
    const peer = namespace().getByName(peerId);
    const original = await workshop().equipmentDescriptor(
      operator,
      guildId,
      true,
    );
    const foreign = await peer.equipmentDescriptor(admin, peerId, true);
    expect(original.rings).toEqual(foreign.rings);
    await workshop().connectEquipment(admin, guildId, foreign);
    const stale = {
      ...walkIn(guest, id),
      equipmentEpoch: original.epoch,
      ringGeneration: 1,
    };
    expect(await workshop().submitProfile(operator, stale)).toMatchObject({
      error: expect.stringContaining("equipment pool changed"),
    });
    // A measured generation is meaningful only within the pool it came from.
    expect(
      await workshop().submitProfile(operator, {
        ...stale,
        equipmentEpoch: undefined,
      }),
    ).toMatchObject({
      error: expect.stringContaining("equipment pool changed"),
    });
    expect(await usage()).toEqual([]);
    expect((await roster(id)).walkups).toEqual([]);
    expect((await peer.equipmentDescriptor(admin, peerId, true)).rings).toEqual(
      foreign.rings,
    );
  });

  it("uses the submitted work on the roster, in history and on the ring through replay, restart and correction", async () => {
    const sessionId = await session();
    expect(await usage()).toEqual([]);
    const pending = await roster(sessionId);
    expect(pending.capacity).toBe(3);
    expect(sessionReview(pending)).toEqual({
      reviewed: 0,
      total: 1,
      cycles: 0,
      pairs: 0,
      rings: [],
    });
    expect(pending.reservations[0]).toMatchObject({
      hollow_id: booked,
      actual_hollow_id: null,
      actual_cycles_per_blade: null,
    });
    const finish = {
      requestId: request(),
      action: "complete",
      sessionId,
      slot: 0,
      profileId: userId,
      actualHollow: actual,
      pairs: 1,
      cyclesPerBlade: 13,
      hollowChangeConfirmed: true,
      equipmentEpoch: 0,
      note: "Private shift note",
    };
    const submit = () => workshop().mutate(operator, guildId, finish);
    await Promise.all([submit(), submit()]);
    await evictDurableObject(workshop());
    await submit();
    expect(
      await workshop().submit(operator, guildId, {
        ...finish,
        requestId: request(),
        cyclesPerBlade: 11,
      }),
    ).toMatchObject({ error: expect.stringContaining("already recorded") });
    const received = {
      user_id: userId,
      hollow_id: booked,
      actual_hollow_id: actual,
      actual_cycles_per_blade: 13,
      outcome: "sharpened",
    };
    const view = await roster(sessionId);
    expect(view.reservations).toMatchObject([{ ...received, actual_pairs: 1 }]);
    expect(sessionReview(view)).toMatchObject({
      reviewed: 1,
      total: 1,
      cycles: 26,
      pairs: 1,
      rings: [{ hollow: actual, cycles: 26 }],
    });
    expect(view.reservations[0]).not.toHaveProperty("confirmation_note");
    expect(view.reservations[0]).not.toHaveProperty("confirmed_by");
    expect(
      (await workshop().sharpenerDashboard(operator, guildId)).sessions[0]
        ?.reservations[0],
    ).toMatchObject({ ...received, actual_pairs: 1 });
    expect(await workshop().profile(operator, userId)).toMatchObject({
      current_hollow: actual,
      preferred_hollow: booked,
      history: [
        {
          session_id: sessionId,
          hollow_id: actual,
          passes_per_blade: 13,
          cycles: 26,
        },
      ],
    });
    expect(await usage()).toEqual([
      {
        id: `booking:${sessionId}:${userId}`,
        hollow_id: actual,
        uses: 1,
        cycles: 26,
      },
    ]);
    expect(await ring(booked)).toMatchObject({ uses: 0, cycles_used: 0 });
    expect(await ring(actual)).toMatchObject({ uses: 1, cycles_used: 26 });
    const other = nextId();
    await registerPlayer(other);
    await workshop().profileMutation(operator, walkIn(other, sessionId));
    const reverse = {
      requestId: request(),
      action: "profile-complete",
      sessionId,
      slot: 0,
      profileId: userId,
      correct: true,
      pairs: 0,
      hollow: actual,
    };
    await workshop().profileMutation(operator, reverse);
    await evictDurableObject(workshop());
    await workshop().profileMutation(operator, reverse);
    const corrected = await roster(sessionId);
    expect(sessionReview(corrected)).toMatchObject({
      reviewed: 2,
      total: 2,
      cycles: 18,
      pairs: 1,
      rings: [{ hollow: booked, cycles: 18 }],
    });
    expect(corrected.reservations).toMatchObject([
      {
        outcome: "not-sharpened",
        actual_hollow_id: null,
        actual_cycles_per_blade: 0,
      },
    ]);
    expect(await ring(actual)).toMatchObject({ uses: 0, cycles_used: 0 });
    const restore = {
      ...reverse,
      requestId: request(),
      pairs: 1,
      cyclesPerBlade: 11,
      hollowChangeConfirmed: true,
    };
    await Promise.all([
      workshop().profileMutation(operator, restore),
      workshop().profileMutation(operator, restore),
    ]);
    const restored = await roster(sessionId);
    expect(sessionReview(restored)).toMatchObject({
      reviewed: 2,
      total: 2,
      cycles: 40,
      pairs: 2,
      rings: [
        { hollow: actual, cycles: 22 },
        { hollow: booked, cycles: 18 },
      ],
    });
    expect(restored.reservations).toMatchObject([
      { ...received, actual_cycles_per_blade: 11 },
    ]);
    expect((await workshop().profile(operator, userId)).history).toMatchObject([
      { hollow_id: actual, passes_per_blade: 11, cycles: 22 },
    ]);
    expect(await ring(actual)).toMatchObject({ uses: 1, cycles_used: 22 });
    expect(await ring(booked)).toMatchObject({ uses: 1, cycles_used: 18 });
    expect(await usage()).toHaveLength(2);
  });
  it("reads historical pairs without inventing a pass count for older work", async () => {
    const id = await session();
    const legacy = async (passes: number | null) =>
      runInDurableObject(workshop(), (_i, state) => {
        state.storage.sql.exec(
          "UPDATE reservations SET completed_at=1, outcome='sharpened', actual_hollow_id=?, actual_pairs=2, actual_cycles_per_blade=? WHERE session_id=?",
          actual,
          passes,
          id,
        );
      });
    await legacy(7);
    expect(sessionReview(await roster(id))).toMatchObject({
      reviewed: 1,
      total: 1,
      cycles: 28,
      pairs: 2,
      rings: [
        { hollow: actual, cycles: 28, entries: [{ passes: 7, pairs: 2 }] },
      ],
    });
    expect(
      (await workshop().profile(operator, userId)).reservations[0],
    ).toMatchObject({
      actual_pairs: 2,
      actual_cycles_per_blade: 7,
    });
    const guest = nextId();
    await registerPlayer(guest);
    await workshop().profileMutation(operator, walkIn(guest, id));
    await legacy(null);
    expect(sessionReview(await roster(id))).toMatchObject({
      reviewed: 2,
      total: 2,
      cycles: null,
      pairs: 3,
      rings: [
        { hollow: actual, cycles: null },
        { hollow: booked, cycles: 18 },
      ],
    });
  });
  it("opens only a matching operator's event Walk-ins and refuses a second set of actuals", async () => {
    const id = await session();
    const second = creation();
    await registeredHandle(second);
    const a = nextId(),
      b = nextId();
    for (const profileId of [a, b]) {
      await workshop().profileMutation(
        { ...admin, id: profileId },
        {
          action: "profile-save",
          requestId: request(),
          name: "Morgan Li",
          number: "00",
          team: "Independent",
          currentHollow: booked,
          preferredHollow: booked,
          currentHollowConfirmed: true,
        },
      );
    }
    const first = walkIn(a, id);
    const save = (payload: object) =>
      workshop().profileMutation(operator, { ...payload });
    await Promise.all([
      save(first),
      save(first),
      save({ ...first, requestId: request() }),
    ]);
    await save({ ...walkIn(b, id), cyclesPerBlade: 7 });
    await save({ ...walkIn(a, second.id), cyclesPerBlade: 12 });
    await evictDurableObject(workshop());
    await save(first);
    for (const changes of [{ cyclesPerBlade: 8 }, { hollow: actual }]) {
      const duplicate = await workshop().submitProfile(operator, {
        ...first,
        requestId: request(),
        ...changes,
      });
      expect(duplicate).toMatchObject({
        error: expect.stringMatching(/already recorded.*1\/2.*9 passes/i),
      });
    }
    const view = await roster(id);
    expect(view.reservations).toHaveLength(1);
    expect(view.walkups).toHaveLength(2);
    const entry = view.walkups.find((w) => w.user_id === a);
    expect(entry).toEqual({
      user_id: a,
      name: "Morgan Li",
      number: "00",
      avatar: null,
      hollow_id: booked,
      passes_per_blade: 9,
      cycles: 18,
      created_at: expect.any(Number),
      completed_at: expect.any(Number),
      note: "",
    });
    expect(view.walkups.find((w) => w.user_id === b)).toMatchObject({
      passes_per_blade: 7,
      cycles: 14,
    });
    expect((await roster(second.id)).walkups).toMatchObject([
      { user_id: a, passes_per_blade: 12, cycles: 24 },
    ]);
    const dashboard = await workshop().sharpenerDashboard(operator, guildId);
    expect(dashboard.sessions.find((s) => s.id === id)?.unreservedWork).toEqual(
      view.walkups,
    );
    expect((await workshop().profile(operator, a)).reservations).toEqual([]);
    expect((await workshop().profile(operator, a)).history).toHaveLength(2);
    expect(
      await workshop().submitProfile(operator, walkIn(userId, id)),
    ).toMatchObject({ error: expect.stringContaining("has a reservation") });
    expect(
      await workshop().submitProfile(operator, {
        ...first,
        requestId: request(),
        action: "profile-complete",
        sessionId: id,
        slot: 0,
        correct: true,
        pairs: 0,
      }),
    ).toMatchObject({
      error: expect.stringContaining("This reservation changed"),
    });
    expect(await ring(booked)).toMatchObject({ uses: 3, cycles_used: 56 });
    expect(await usage()).toHaveLength(3);
    expect(await workshop().liveRoster(a, id)).toBeNull();
    expect(
      await failure((i) =>
        i.eventRoster({ ...operator, id: a, roles: [] }, id),
      ),
    ).not.toBe("");
    expect(
      await namespace().getByName(nextId()).liveRoster(operator.id, id),
    ).toBeNull();
  });
  it("keeps standalone work out of events, rejects missing or closed sessions and never charges a different person for a stale slot", async () => {
    const id = await session();
    const guest = nextId();
    await registerPlayer(guest);
    const standalone = { ...walkIn(guest), cyclesPerBlade: 7 };
    await workshop().profileMutation(operator, standalone);
    await evictDurableObject(workshop());
    await workshop().profileMutation(operator, standalone);
    const profile = await workshop().profile(operator, guest);
    expect(profile.history).toMatchObject([
      { description: "Walk-in", cycles: 14, passes_per_blade: 7 },
    ]);
    expect((await roster(id)).walkups).toEqual([]);
    expect(
      await workshop().submit(operator, guildId, {
        action: "complete",
        requestId: request(),
        profileId: guest,
        sessionId: id,
        slot: 0,
      }),
    ).toMatchObject({
      error: expect.stringContaining("This reservation changed"),
    });
    expect(await failure((i) => i.eventRoster(operator, "missing"))).toContain(
      "not found",
    );
    expect(
      await workshop().submitProfile(operator, walkIn(guest, "missing")),
    ).toHaveProperty("error");
    const cancelled = creation();
    await registeredHandle(cancelled);
    await workshop().mutate(operator, guildId, {
      action: "cancel-session",
      sessionId: cancelled.id,
      requestId: request(),
    });
    expect(
      await workshop().submitProfile(operator, walkIn(guest, cancelled.id)),
    ).toHaveProperty("error");
    vi.setSystemTime(new Date("2030-01-11T00:00:00Z"));
    expect(
      await workshop().submitProfile(operator, walkIn(guest, id)),
    ).toHaveProperty("error");
    expect(await ring(booked)).toMatchObject({ uses: 1, cycles_used: 14 });
    expect(await usage()).toHaveLength(1);
  });
});
