import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import {
  admin,
  guildId,
  interaction,
  namespace,
  nextId,
  registeredHandle,
  userId,
  workshop,
} from "./helpers";

const asked = "radius-3_8";
const request = (note: string) =>
  registeredHandle(
    interaction({
      type: 5,
      data: {
        custom_id: "hollows:request-submit",
        components: [
          {
            type: 18,
            component: { type: 3, custom_id: "hollow", values: [asked] },
          },
          { type: 18, component: { type: 4, custom_id: "note", value: note } },
        ],
      },
    }),
  );
const pending = async () => (await workshop().dashboard(admin)).requests;
const notices = () =>
  runInDurableObject(workshop(), (_i, state) =>
    state.storage.sql
      .exec("SELECT id FROM notices WHERE id LIKE 'request-%' ORDER BY id")
      .toArray(),
  );
const submit = (payload: object) =>
  workshop().submit(admin, guildId, { ...payload });
const decision = (expectedCreatedAt?: unknown) => ({
  requestId: crypto.randomUUID(),
  action: "request-resolve",
  outcome: "resolved",
  userId,
  hollow: asked,
  expectedCreatedAt,
});

describe("the reviewed hollow request", () => {
  it("protects edits and renewals within one millisecond, even after a restart", async () => {
    const now = Date.parse("2030-01-02T08:05Z");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    await request("Before practice");
    const [first] = await pending();
    await request("After practice");
    const [edited] = await pending();
    expect(first?.created_at).toBe(now);
    expect(edited?.created_at).toBe(now + 1);
    await registeredHandle(
      interaction({
        type: 3,
        data: { custom_id: `hollows:withdraw:${asked}` },
      }),
    );
    expect(await pending()).toEqual([]);
    await evictDurableObject(workshop());
    await request("After practice");
    const [current] = await pending();
    expect(current?.created_at).toBe(now + 2);
    for (const before of [
      first?.created_at,
      edited?.created_at,
      null,
      String(current?.created_at),
    ]) {
      expect(await submit(decision(before))).toMatchObject({
        field: "expectedCreatedAt",
      });
    }
    expect(await pending()).toEqual([current]);
    expect(await notices()).toEqual([]);
    const approved = decision(current?.created_at);
    const result = await submit(approved);
    expect(result).toHaveProperty("result");
    await evictDurableObject(workshop());
    await request("Later");
    expect(await submit(approved)).toEqual(result);
    expect(
      await submit({ ...decision(current?.created_at), outcome: "dismissed" }),
    ).toMatchObject({
      field: "expectedCreatedAt",
    });
    expect(await pending()).toMatchObject([{ note: "Later" }]);
    expect(await notices()).toEqual([
      { id: `request-resolved:${asked}:${userId}:${current?.created_at}` },
    ]);
    expect(await submit(decision())).toHaveProperty("result");
    expect(await notices()).toHaveLength(2);
  });

  it("only notifies once when two operators resolve the same request", async () => {
    await request("Next game");
    const [current] = await pending();
    const outcomes = await Promise.all([
      submit(decision(current?.created_at)),
      submit({ ...decision(current?.created_at), outcome: "dismissed" }),
    ]);
    expect(outcomes.filter((answer) => "result" in answer)).toHaveLength(1);
    expect(outcomes).toContainEqual(
      expect.objectContaining({ field: "expectedCreatedAt" }),
    );
    expect(await pending()).toEqual([]);
    expect(await notices()).toHaveLength(1);
  });
});

describe("manual ring usage", () => {
  it.each(["private", "shared"])(
    "rejects a replaced %s ring before usage is logged",
    async (kind) => {
      const hollow = "radius-1_2";
      const other = kind === "private" ? guildId : nextId();
      const peer = namespace().getByName(other);
      if (kind === "shared")
        await peer.connectEquipment(
          admin,
          other,
          await workshop().equipmentDescriptor(admin, guildId),
        );
      const usage = {
        action: "usage",
        hollow,
        requestId: crypto.randomUUID(),
        equipmentEpoch: (await workshop().equipmentDescriptor(admin, guildId))
          .epoch,
        generation: 1,
        uses: 2,
        cyclesPerBlade: 4,
      };
      await peer.mutate(admin, other, {
        action: "replace-ring",
        hollow,
        generation: 1,
        requestId: crypto.randomUUID(),
        equipmentEpoch: (await peer.equipmentDescriptor(admin, other)).epoch,
      });
      await evictDurableObject(workshop());
      for (const generation of [1, 1, null, "2"]) {
        expect(await submit({ ...usage, generation })).toMatchObject({
          field: "generation",
        });
      }
      const log = () =>
        runInDurableObject(workshop(), (_i, state) =>
          state.storage.sql
            .exec("SELECT generation, cycles FROM usage_log")
            .toArray(),
        );
      const observed = async () =>
        (await peer.dashboard(admin, other)).hollows.find(
          (h) => h.id === hollow,
        );
      expect(await log()).toEqual([]);
      expect(await observed()).toMatchObject({
        generation: 2,
        cycles_used: 0,
        ring_uses: 0,
      });
      const reviewed = {
        ...usage,
        requestId: crypto.randomUUID(),
        generation: 2,
      };
      const result = await submit(reviewed);
      expect(result).toHaveProperty("result");
      await evictDurableObject(workshop());
      expect(await submit(reviewed)).toEqual(result);
      expect(await log()).toEqual([{ generation: 2, cycles: 16 }]);
      expect(await observed()).toMatchObject({
        generation: 2,
        cycles_used: 16,
        ring_uses: 2,
      });
      expect(
        await submit({
          ...usage,
          requestId: crypto.randomUUID(),
          generation: undefined,
        }),
      ).toHaveProperty("result");
      expect(await observed()).toMatchObject({
        generation: 2,
        cycles_used: 32,
        ring_uses: 4,
      });
    },
  );
});
