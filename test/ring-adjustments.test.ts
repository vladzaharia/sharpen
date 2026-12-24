import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { EquipmentPool } from "../src/equipment";
import {
  admin,
  delivered,
  guildId,
  interaction,
  namespace,
  nextId,
  workshop,
} from "./helpers";

const hollow = "radius-1_2";
const adjustment = (equipmentEpoch = 0, generation = 1) => ({
  requestId: crypto.randomUUID(),
  action: "ring-remaining",
  hollow,
  generation,
  equipmentEpoch,
  remaining: 80,
});
const ring = async (id = guildId) =>
  (await namespace().getByName(id).dashboard(admin, id)).hollows.find(
    (h) => h.id === hollow,
  );
const audit = () =>
  runInDurableObject(workshop(), (_instance, state) =>
    state.storage.sql
      .exec("SELECT id, hollow_id, generation, remaining FROM ring_adjustments")
      .toArray(),
  );
const equipment = (id: string) =>
  env.EQUIPMENT_POOLS.getByName(id) as DurableObjectStub<EquipmentPool>;
const control = (custom_id: string, submit = false) =>
  workshop().handle(
    interaction({
      type: submit ? 5 : 3,
      member: { user: { id: admin.id }, roles: [], permissions: "32" },
      data: {
        custom_id,
        components: submit
          ? [
              {
                type: 18,
                component: { type: 4, custom_id: "remaining", value: "80" },
              },
            ]
          : [],
      },
    }),
  );

describe("remaining ring life", () => {
  it.each(["private", "shared", "inherited"])(
    "rejects a form for a replaced %s ring before any audit or delivery",
    async (mode) => {
      const other = mode === "private" ? guildId : nextId();
      const peer = namespace().getByName(other);
      if (mode === "shared")
        await peer.connectEquipment(
          admin,
          other,
          await workshop().equipmentDescriptor(admin, guildId),
        );
      if (mode === "inherited")
        await workshop().connectEquipment(
          admin,
          guildId,
          await peer.equipmentDescriptor(admin, other),
        );
      const { id, epoch } = await workshop().equipmentDescriptor(
        admin,
        guildId,
      );
      const stale = adjustment(epoch);
      await peer.mutate(admin, other, {
        action: "replace-ring",
        requestId: crypto.randomUUID(),
        hollow,
        generation: 1,
        equipmentEpoch: (await peer.equipmentDescriptor(admin, other)).epoch,
      });
      await evictDurableObject(workshop());
      for (const request of [
        stale,
        stale,
        { ...stale, generation: undefined },
      ]) {
        expect(await workshop().submit(admin, guildId, request)).toMatchObject({
          error: "This ring was replaced.",
          field: "generation",
        });
      }
      expect(
        await workshop().submit(admin, guildId, {
          action: "replace-ring",
          requestId: crypto.randomUUID(),
          hollow,
          generation: 1,
          equipmentEpoch: epoch,
        }),
      ).toMatchObject({
        error: "This ring was replaced.",
        field: "generation",
      });
      expect(await ring()).toMatchObject({
        generation: 2,
        cycles_used: 0,
        cycle_capacity: 320,
      });
      expect(await ring(other)).toEqual(await ring());
      expect(await audit()).toEqual([]);
      expect(
        await runInDurableObject(equipment(id), (_i, s) =>
          s.storage.sql
            .exec("SELECT id FROM operations WHERE id LIKE '%:remaining:%'")
            .toArray(),
        ),
      ).toEqual([]);
      const fresh = adjustment(epoch, 2);
      await workshop().mutate(admin, guildId, fresh);
      expect(await ring(other)).toMatchObject({
        generation: 2,
        cycles_used: 240,
      });
      expect(await audit()).toMatchObject([
        { id: fresh.requestId, generation: 2, remaining: 80 },
      ]);
    },
  );

  it("binds the web form and Discord modal to the observed pool even when its successor has the same generation", async () => {
    const original = await workshop().equipmentDescriptor(admin, guildId);
    const other = nextId();
    const peer = namespace().getByName(other);
    const target = await peer.equipmentDescriptor(admin, other);
    const stale = adjustment(original.epoch);
    const button = `hollows:remaining:${hollow}:1`;
    const legacy = `hollows:remaining-submit:${hollow}:1`;
    expect(await control(button)).toMatchObject({
      type: 9,
      data: { custom_id: legacy },
    });
    await workshop().connectEquipment(admin, guildId, target);
    await evictDurableObject(workshop());
    for (const equipmentEpoch of [original.epoch, undefined, null, true]) {
      expect(
        await workshop().submit(admin, guildId, { ...stale, equipmentEpoch }),
      ).toMatchObject({
        error: "The equipment pool changed.",
        field: "equipmentEpoch",
      });
    }
    expect(JSON.stringify(await control(legacy, true))).toContain("equipment");
    expect(JSON.stringify(await control(button))).toContain("equipment");
    expect(await ring()).toMatchObject({ generation: 1, cycles_used: 0 });
    expect(await ring(other)).toEqual(await ring());
    expect(await audit()).toEqual([]);
    const { epoch } = await workshop().equipmentDescriptor(admin, guildId);
    const modal = await control(`${button}:e${epoch}`);
    expect(modal).toMatchObject({
      type: 9,
      data: { custom_id: `${legacy}:e${epoch}` },
    });
    await control(`${legacy}:e${epoch}`, true);
    expect(await ring()).toMatchObject({ generation: 1, cycles_used: 240 });
    expect(await ring(other)).toEqual(await ring());
    await workshop().connectEquipment(
      admin,
      guildId,
      undefined,
      crypto.randomUUID(),
      target.id,
    );
    expect(await ring()).toMatchObject({ generation: 1, cycles_used: 0 });
    expect(await workshop().submit(admin, guildId, stale)).toHaveProperty(
      "error",
    );
    expect(await audit()).toHaveLength(1);
  });

  it("rejects old replacement forms and confirmations after switching pools and switching back", async () => {
    const here = workshop();
    const keeperId = nextId();
    const keeper = namespace().getByName(keeperId);
    const original = await here.equipmentDescriptor(admin, guildId);
    await keeper.connectEquipment(admin, keeperId, original);
    const other = nextId();
    const away = await namespace()
      .getByName(other)
      .equipmentDescriptor(admin, other);
    const replace = (equipmentEpoch: unknown) => ({
      requestId: crypto.randomUUID(),
      action: "replace-ring",
      hollow,
      generation: 1,
      equipmentEpoch,
    });
    const click = async (id: string) => JSON.stringify(await control(id));
    const button = `hollows:replace:${hollow}:1`;
    const confirm = `hollows:replace-confirm:${hollow}:1`;
    expect(await click(button)).toContain(confirm);
    for (const target of [
      away,
      await keeper.equipmentDescriptor(admin, keeperId),
    ]) {
      await here.connectEquipment(admin, guildId, target);
      await evictDurableObject(here);
      for (const epoch of [original.epoch, undefined, null, true]) {
        const request = replace(epoch);
        const result = await here.submit(admin, guildId, request);
        expect(result).toMatchObject({
          error: "The equipment pool changed.",
          field: "equipmentEpoch",
        });
        expect(await here.submit(admin, guildId, request)).toEqual(result);
      }
      expect(await click(button)).toContain("equipment");
      expect(await click(confirm)).toContain("equipment");
      expect(await ring()).toMatchObject({ generation: 1, cycles_used: 0 });
      expect(await ring(target.guildId)).toEqual(await ring());
      expect((await here.dashboard(admin, guildId)).ringHistory).toEqual([]);
    }
    const { epoch, id } = await here.equipmentDescriptor(admin, guildId);
    expect(id).toBe(original.id);
    const fresh = replace(epoch);
    await here.mutate(admin, guildId, fresh);
    await evictDurableObject(here);
    await here.mutate(admin, guildId, fresh);
    expect(await ring()).toMatchObject({ generation: 2 });
    const current = `hollows:replace:${hollow}:2:e${epoch}`;
    const yes = `hollows:replace-confirm:${hollow}:2:e${epoch}`;
    expect(
      await delivered(
        workshop(),
        interaction({
          type: 3,
          member: { user: { id: admin.id }, roles: [], permissions: "32" },
          data: { custom_id: `hollows:ring:${hollow}` },
        }),
      ),
    ).toContain(`hollows:more:${hollow}:2:e${epoch}`);
    expect(await click(current)).toContain(yes);
    await control(yes);
    expect(await click(yes)).toContain("replaced");
    expect(await ring()).toMatchObject({ generation: 3, cycles_used: 0 });
    expect(await ring(keeperId)).toEqual(await ring());
    expect(await ring(other)).toMatchObject({ generation: 1, cycles_used: 0 });
    expect((await here.dashboard(admin, guildId)).ringHistory).toHaveLength(2);
  });

  it("replays a committed adjustment after lost acknowledgement without resetting later usage", async () => {
    const other = nextId();
    const peer = namespace().getByName(other);
    const target = await peer.equipmentDescriptor(admin, other);
    await workshop().connectEquipment(admin, guildId, target);
    const { epoch } = await workshop().equipmentDescriptor(admin, guildId);
    const request = adjustment(epoch);
    await runInDurableObject(equipment(target.id), (instance) => {
      Object.assign(instance, {
        arm: async () => {
          throw new Error("lost acknowledgement");
        },
      });
    });
    expect(await workshop().submit(admin, guildId, request)).toMatchObject({
      error: expect.stringMatching(/still saving/),
      retry: true,
    });
    await evictDurableObject(workshop());
    await evictDurableObject(equipment(target.id));
    const usage = {
      action: "usage",
      requestId: crypto.randomUUID(),
      hollow,
      uses: 2,
      cyclesPerBlade: 6,
    };
    await peer.mutate(admin, other, usage);
    await runInDurableObject(workshop(), (_instance, state) => {
      state.storage.sql.exec("UPDATE equipment_jobs SET next_attempt=0");
    });
    expect(await workshop().mutate(admin, guildId, request)).toMatchObject({
      saved: true,
    });
    await evictDurableObject(workshop());
    await evictDurableObject(peer);
    await peer.mutate(admin, other, usage);
    await workshop().mutate(admin, guildId, request);
    expect(await ring()).toMatchObject({ uses: 2, cycles_used: 264 });
    expect(await ring(other)).toEqual(await ring());
    expect(await audit()).toEqual([
      {
        id: request.requestId,
        hollow_id: hollow,
        generation: 1,
        remaining: 80,
      },
    ]);
    await peer.mutate(admin, other, {
      action: "replace-ring",
      requestId: crypto.randomUUID(),
      hollow,
      generation: 1,
    });
    expect(await workshop().mutate(admin, guildId, request)).toMatchObject({
      saved: true,
    });
    expect(await ring()).toMatchObject({ generation: 2, cycles_used: 0 });
  });

  it("settles a shared refusal without an adjustment audit when the pool replaces the ring before delivery", async () => {
    const { id } = await workshop().equipmentDescriptor(admin, guildId);
    const other = nextId();
    const peer = namespace().getByName(other);
    await peer.connectEquipment(admin, other, { id, guildId });
    const request = adjustment();
    // The pool replaces the ring between the Workshop's read and its write.
    const apply = EquipmentPool.prototype.apply;
    vi.spyOn(EquipmentPool.prototype, "apply").mockImplementationOnce(
      async function (this: EquipmentPool, operation) {
        await apply.call(this, {
          id: "race",
          guildId: other,
          kind: "replace",
          payload: { hollow, generation: 1, at: Date.now(), actorId: admin.id },
        });
        return apply.call(this, operation);
      },
    );
    const first = await workshop().submit(admin, guildId, request);
    expect(first).toMatchObject({
      error: expect.stringContaining("ring changed"),
      field: "generation",
    });
    await evictDurableObject(workshop());
    await evictDurableObject(equipment(id));
    expect(await workshop().submit(admin, guildId, request)).toEqual(first);
    expect(await ring()).toMatchObject({ generation: 2, cycles_used: 0 });
    expect(await ring(other)).toEqual(await ring());
    expect(await audit()).toEqual([]);
  });
});
