import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { EquipmentOperation, EquipmentPool } from "../src/equipment";
import { freshEquipment } from "../src/equipment";
import {
  action,
  admin,
  creation,
  guildId,
  interaction,
  namespace,
  nextId,
  registeredHandle,
  registerPlayer,
  workshop,
} from "./helpers";

const pool = (id: string) =>
  env.EQUIPMENT_POOLS.getByName(id) as DurableObjectStub<EquipmentPool>;
const rejected = (
  stub: ReturnType<typeof workshop>,
  run: (instance: import("../src/workshop").Workshop) => Promise<unknown>,
) =>
  runInDurableObject(stub, async (instance) => {
    try {
      await run(instance);
      return "";
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  });
const change = (action: string, extra: Record<string, unknown> = {}) => ({
  requestId: crypto.randomUUID(),
  action,
  ...extra,
});

describe("shared and separate equipment", () => {
  it("shares physical counters while keeping bookings and person statistics in their server", async () => {
    const secondId = nextId(),
      secondChannel = nextId(),
      secondUser = nextId();
    const second = namespace().getByName(secondId);
    const firstSession = creation();
    const secondSession = {
      ...creation(),
      guild_id: secondId,
      channel_id: secondChannel,
    };
    await workshop().handle(firstSession);
    await second.handle(secondSession);
    await registeredHandle(action(firstSession.id, "book"));
    await second.profileMutation(
      { ...admin, id: secondUser },
      {
        ...change("profile-save"),
        name: "Other skater",
        number: "9",
        team: "Independent",
        preferredHollow: "radius-1_2",
        currentHollow: "radius-1_2",
        currentHollowConfirmed: true,
      },
    );
    await second.handle({
      ...action(secondSession.id, "book", secondUser),
      guild_id: secondId,
      channel_id: secondChannel,
    });
    await second.mutate(
      admin,
      secondId,
      change("usage", { hollow: "fire-3_8", uses: 2 }),
    );
    const original = await second.equipmentDescriptor(admin, secondId);
    const shared = await workshop().equipmentDescriptor(admin, guildId);
    await second.connectEquipment(admin, secondId, shared);
    await Promise.all([
      workshop().mutate(
        admin,
        guildId,
        change("usage", { hollow: "radius-1_2", uses: 1 }),
      ),
      second.mutate(
        admin,
        secondId,
        change("usage", { hollow: "radius-1_2", uses: 2 }),
      ),
    ]);
    const first = await workshop().dashboard(admin);
    const other = await second.dashboard(admin, secondId);
    for (const snapshot of [first, other])
      expect(
        snapshot.hollows.find((ring) => ring.id === "radius-1_2"),
      ).toMatchObject({ uses: 3, cycles_used: 24 });
    expect(first.sessions.map((session) => session.id)).toEqual([
      firstSession.id,
    ]);
    expect(other.sessions.map((session) => session.id)).toEqual([
      secondSession.id,
    ]);
    expect(first.people.map((person) => person.id)).not.toContain(secondUser);
    expect(first.stats.ringUses).toBe(1);
    expect(other.stats.ringUses).toBe(4);
    expect(
      await rejected(second, (i) => i.connectEquipment(admin, secondId)),
    ).toContain("Confirm permanently");
    const requestId = crypto.randomUUID();
    await second.connectEquipment(
      admin,
      secondId,
      undefined,
      requestId,
      shared.id,
    );
    await second.connectEquipment(
      admin,
      secondId,
      undefined,
      requestId,
      shared.id,
    );
    expect((await second.equipmentDescriptor(admin, secondId)).exclusive).toBe(
      true,
    );
    await evictDurableObject(second);
    expect(
      await rejected(second, (i) =>
        i.connectEquipment(admin, secondId, shared),
      ),
    ).toContain("permanently");
    expect(
      await rejected(workshop(), (i) =>
        i.connectEquipment(admin, guildId, original),
      ),
    ).toContain("source server changed");
    expect((await second.equipmentDescriptor(admin, secondId)).id).toBe(
      original.id,
    );
    expect(
      (await second.dashboard(admin, secondId)).hollows.find(
        (ring) => ring.id === "fire-3_8",
      )?.uses,
    ).toBe(2);
    expect(
      (await workshop().dashboard(admin)).hollows.find(
        (ring) => ring.id === "radius-1_2",
      )?.uses,
    ).toBe(3);
  });

  it("records profile sharpening once in a shared pool and preserves server-local history", async () => {
    await registerPlayer();
    const secondId = nextId(),
      second = namespace().getByName(secondId);
    const shared = await workshop().equipmentDescriptor(admin, guildId);
    await second.connectEquipment(admin, secondId, shared);
    const payload = change("profile-sharpen", {
      profileId: admin.id,
      hollow: "radius-1_2",
      cyclesPerBlade: 4,
      equipmentEpoch: shared.epoch,
    });
    await Promise.all([
      workshop().profileMutation(admin, payload),
      workshop().profileMutation(admin, payload),
    ]);
    expect(
      (await second.dashboard(admin, secondId)).hollows.find(
        (h) => h.id === "radius-1_2",
      ),
    ).toMatchObject({ uses: 1, cycles_used: 8 });
    expect((await workshop().profile(admin)).history).toHaveLength(1);
    expect((await second.profileDirectory(admin)).total).toBe(0);
  });

  it("keeps shared pool identity stable when its original server switches to separate equipment", async () => {
    const secondId = nextId(),
      second = namespace().getByName(secondId);
    const shared = await workshop().equipmentDescriptor(admin, guildId);
    await second.connectEquipment(admin, secondId, shared);
    await workshop().connectEquipment(
      admin,
      guildId,
      undefined,
      crypto.randomUUID(),
      shared.id,
    );
    expect((await workshop().equipmentDescriptor(admin, guildId)).id).not.toBe(
      shared.id,
    );
    expect((await second.equipmentDescriptor(admin, secondId)).id).toBe(
      shared.id,
    );
    expect(
      (await workshop().dashboard(admin)).hollows.some((ring) => ring.enabled),
    ).toBe(false);
    expect(
      (await second.dashboard(admin, secondId)).hollows.filter(
        (ring) => ring.enabled,
      ),
    ).toHaveLength(4);
  });

  it("recovers a committed confirmation after the pool applies it but its acknowledgement is lost", async () => {
    const session = creation();
    await workshop().handle(session);
    await registeredHandle(action(session.id, "book"));
    const finish = interaction({
      type: 5,
      member: { user: { id: admin.id }, roles: [], permissions: "32" },
      data: {
        custom_id: `sharpen:finish:${session.id}:0`,
        components: [
          {
            type: 18,
            component: { type: 3, custom_id: "cycles", values: ["4"] },
          },
        ],
      },
    });
    await workshop().handle(finish);
    const job = await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql
        .exec<{
          id: string;
          pool_id: string;
          kind: EquipmentOperation["kind"];
          payload: string;
        }>("SELECT * FROM equipment_jobs")
        .one(),
    );
    await pool(job.pool_id).apply({
      id: `${guildId}:${job.id}`,
      guildId,
      kind: job.kind,
      payload: JSON.parse(job.payload),
    });
    await evictDurableObject(workshop());
    await evictDurableObject(pool(job.pool_id));
    const recovered = await workshop().dashboard(admin);
    expect(
      recovered.hollows.find((ring) => ring.id === "radius-1_2"),
    ).toMatchObject({ uses: 1, cycles_used: 8 });
    expect(recovered.stats.completed).toBe(1);
    expect(
      await runInDurableObject(workshop(), (_instance, state) =>
        state.storage.sql.exec("SELECT * FROM equipment_jobs").toArray(),
      ),
    ).toHaveLength(0);
  });

  it("charges delayed usage to the replaced ring generation and refreshes linked servers durably", async () => {
    const secondId = nextId(),
      second = namespace().getByName(secondId);
    const session = creation();
    await workshop().handle(session);
    await registeredHandle(action(session.id, "book"));
    const shared = await workshop().equipmentDescriptor(admin, guildId);
    await second.connectEquipment(admin, secondId, shared);
    await workshop().handle(
      interaction({
        type: 5,
        member: { user: { id: admin.id }, roles: [], permissions: "32" },
        data: {
          custom_id: `sharpen:finish:${session.id}:0`,
          components: [
            {
              type: 18,
              component: { type: 3, custom_id: "cycles", values: ["4"] },
            },
          ],
        },
      }),
    );
    await second.mutate(
      admin,
      secondId,
      change("replace-ring", { hollow: "radius-1_2", generation: 1 }),
    );
    await runDurableObjectAlarm(pool(shared.id));
    const snapshot = await second.dashboard(admin, secondId);
    expect(
      snapshot.hollows.find((ring) => ring.id === "radius-1_2"),
    ).toMatchObject({ generation: 2, uses: 1, ring_uses: 0, cycles_used: 0 });
    expect(snapshot.ringHistory[0]).toMatchObject({
      generation: 1,
      ring_uses: 1,
      cycles_used: 8,
    });
  });

  it("serializes competing ring replacements and replays operations without consuming another ring", async () => {
    const id = `test:${crypto.randomUUID()}`;
    await pool(id).open(guildId, freshEquipment());
    const operations = [1, 2].map(
      (number): EquipmentOperation => ({
        id: `replace:${number}`,
        guildId,
        kind: "replace",
        payload: {
          hollow: "radius-1_2",
          generation: 1,
          at: Date.now(),
          actorId: admin.id,
        },
      }),
    );
    const results = await Promise.all(
      operations.map((operation) => pool(id).apply(operation)),
    );
    expect(results.filter((result) => result.error)).toHaveLength(1);
    const original = operations[0];
    if (!original) throw new Error("Missing replacement operation");
    await pool(id).apply(original);
    const snapshot = await pool(id).snapshot(guildId);
    expect(
      snapshot.rings.find((ring) => ring.id === "radius-1_2")?.generation,
    ).toBe(2);
    expect(snapshot.history).toHaveLength(1);
  });
});
