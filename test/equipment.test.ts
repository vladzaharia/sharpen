import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { EquipmentOperation, EquipmentPool } from "../src/equipment";
import { freshEquipment } from "../src/equipment";
import { queueEquipmentChange } from "../src/sharpening/equipment-outbox";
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
  userId,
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
    const { epoch } = await second.equipmentDescriptor(admin, secondId);
    await Promise.all([
      workshop().mutate(
        admin,
        guildId,
        change("usage", { hollow: "radius-1_2", uses: 1 }),
      ),
      second.mutate(
        admin,
        secondId,
        change("usage", {
          hollow: "radius-1_2",
          uses: 2,
          equipmentEpoch: epoch,
        }),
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
        custom_id: `sharpen:finish:${session.id}:${userId}`,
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

  it("keeps a confirmed booking charge and its saved response after repeated lost acknowledgements", async () => {
    const session = creation();
    await workshop().handle(session);
    await registeredHandle(action(session.id, "book"));
    const { id } = await workshop().equipmentDescriptor(admin, guildId);
    const finish = change("profile-complete", {
      sessionId: session.id,
      slot: 0,
      profileId: admin.id,
      cyclesPerBlade: 4,
      hollow: "radius-1_2",
    });
    await runInDurableObject(pool(id), (instance) => {
      // Drop each acknowledgement after the pool's operation transaction commits.
      Object.assign(instance, {
        arm: async () => {
          throw new Error("lost acknowledgement");
        },
      });
    });
    await workshop().profileMutation(admin, finish);
    await runInDurableObject(workshop(), (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE equipment_jobs SET attempts=8,next_attempt=0",
      );
    });
    expect(
      await rejected(workshop(), (instance) => instance.refreshEquipment()),
    ).toContain("still saving");
    expect(
      await runInDurableObject(
        workshop(),
        (_instance, state) =>
          state.storage.sql.exec("SELECT attempts FROM equipment_jobs").one()
            .attempts,
      ),
    ).toBe(9);
    await evictDurableObject(workshop());
    await evictDurableObject(pool(id));
    await runInDurableObject(workshop(), (_instance, state) => {
      state.storage.sql.exec("UPDATE equipment_jobs SET next_attempt=0");
    });
    expect(await workshop().profileMutation(admin, finish)).toMatchObject({
      saved: true,
    });
    const snapshot = await workshop().dashboard(admin);
    expect(snapshot.stats.completed).toBe(1);
    expect(snapshot.hollows.find((r) => r.id === "radius-1_2")).toMatchObject({
      uses: 1,
      cycles_used: 8,
    });
  });

  it("keeps a backed-off change ahead of later ring edits and preserves the local counters until delivery", async () => {
    const stub = workshop();
    const { id } = await stub.equipmentDescriptor(admin, guildId);
    const hollow = "radius-1_2";
    await runInDurableObject(stub, (_instance, state) => {
      state.storage.transactionSync(() => {
        queueEquipmentChange(
          state.storage.sql,
          id,
          "remaining",
          { hollow, remaining: 300, generation: 1 },
          "adjust",
        );
        queueEquipmentChange(
          state.storage.sql,
          id,
          "usage",
          { hollow, generation: 1, uses: 1, cycles: 8 },
          "charge",
        );
        state.storage.sql.exec(
          "UPDATE equipment_jobs SET next_attempt=? WHERE id='adjust'",
          Date.now() + 60_000,
        );
      });
    });
    expect(
      await rejected(stub, (instance) => instance.refreshEquipment()),
    ).toContain("still saving");
    expect(
      (await pool(id).snapshot(guildId)).rings.find((r) => r.id === hollow)
        ?.cycles_used,
    ).toBe(0);
    await runInDurableObject(stub, (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE equipment_jobs SET next_attempt=CASE id WHEN 'adjust' THEN 0 ELSE ? END",
        Date.now() + 60_000,
      );
    });
    expect(
      await rejected(stub, (instance) => instance.refreshEquipment()),
    ).toContain("still saving");
    expect(
      (await pool(id).snapshot(guildId)).rings.find((r) => r.id === hollow)
        ?.cycles_used,
    ).toBe(20);
    const local = await runInDurableObject(stub, (_instance, state) => {
      state.storage.sql.exec("UPDATE equipment_jobs SET next_attempt=0");
      return state.storage.sql
        .exec("SELECT uses,cycles_used FROM hollows WHERE id=?", hollow)
        .one();
    });
    expect(local).toEqual({ uses: 1, cycles_used: 28 });
    await Promise.all([stub.refreshEquipment(), stub.refreshEquipment()]);
    expect(
      (await pool(id).snapshot(guildId)).rings.find((r) => r.id === hollow),
    ).toMatchObject(local);
  });

  it("keeps the old pool connected until every queued charge has been acknowledged", async () => {
    const stub = workshop(),
      otherGuild = nextId();
    const old = await stub.equipmentDescriptor(admin, guildId);
    const target = await namespace()
      .getByName(otherGuild)
      .equipmentDescriptor(admin, otherGuild);
    const hollow = "radius-1_2";
    await runInDurableObject(stub, (_instance, state) => {
      state.storage.transactionSync(() => {
        for (let i = 0; i < 51; i++)
          queueEquipmentChange(state.storage.sql, old.id, "usage", {
            hollow,
            generation: 1,
            uses: 1,
            cycles: 8,
          });
      });
    });
    expect(
      await rejected(stub, (instance) =>
        instance.connectEquipment(admin, guildId, target),
      ),
    ).toContain("still saving");
    const beforeSwitch = await pool(old.id).snapshot(guildId);
    expect(beforeSwitch.members).toContain(guildId);
    expect(beforeSwitch.rings.find((r) => r.id === hollow)?.uses).toBe(50);
    await evictDurableObject(stub);
    await stub.connectEquipment(admin, guildId, target);
    expect(
      (await pool(target.id).snapshot(guildId)).rings.find(
        (r) => r.id === hollow,
      )?.uses,
    ).toBe(0);
    expect(
      await runInDurableObject(pool(old.id), (_instance, state) =>
        state.storage.sql
          .exec("SELECT uses,cycles_used FROM rings WHERE id=?", hollow)
          .one(),
      ),
    ).toEqual({ uses: 51, cycles_used: 408 });
  });

  it("retains a legacy undelivered replacement for its departed pool without assigning it to a new request", async () => {
    const stub = workshop(),
      otherGuild = nextId(),
      keeperGuild = nextId();
    const old = await stub.equipmentDescriptor(admin, guildId);
    const keeper = namespace().getByName(keeperGuild);
    await keeper.connectEquipment(admin, keeperGuild, old);
    const target = await namespace()
      .getByName(otherGuild)
      .equipmentDescriptor(admin, otherGuild);
    await stub.connectEquipment(admin, guildId, target);
    const hollow = "radius-1_2",
      legacyId = `replace:${hollow}:1`;
    await runInDurableObject(stub, (_instance, state) => {
      state.storage.sql.exec(
        "INSERT INTO equipment_jobs(id,pool_id,kind,payload) VALUES (?,?,'replace',?)",
        legacyId,
        old.id,
        JSON.stringify({
          hollow,
          generation: 1,
          actorId: admin.id,
          at: Date.now(),
        }),
      );
    });
    const replace = change("replace-ring", {
      hollow,
      generation: 1,
      equipmentEpoch: (await stub.equipmentDescriptor(admin, guildId)).epoch,
    });
    expect(await stub.mutate(admin, guildId, replace)).toMatchObject({
      saved: true,
    });
    expect(
      await runInDurableObject(stub, (_instance, state) =>
        state.storage.sql.exec("SELECT id,reply_id FROM equipment_jobs").one(),
      ),
    ).toEqual({ id: legacyId, reply_id: null });
    expect(
      (await pool(old.id).snapshot(keeperGuild)).rings.find(
        (r) => r.id === hollow,
      )?.generation,
    ).toBe(1);
    await stub.connectEquipment(
      admin,
      guildId,
      await keeper.equipmentDescriptor(admin, keeperGuild),
    );
    expect(
      (await pool(old.id).snapshot(guildId)).rings.find((r) => r.id === hollow)
        ?.generation,
    ).toBe(2);
    expect(
      (await pool(target.id).snapshot(otherGuild)).rings.find(
        (r) => r.id === hollow,
      )?.generation,
    ).toBe(2);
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
          custom_id: `sharpen:finish:${session.id}:${userId}`,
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
      change("replace-ring", {
        hollow: "radius-1_2",
        generation: 1,
        equipmentEpoch: (await second.equipmentDescriptor(admin, secondId))
          .epoch,
      }),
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

  it.each(
    ["booking", "event"].flatMap((kind) =>
      [
        "current receipt",
        "receipt predating the first move",
        "receipt predating pool tracking",
      ].map((receipt) => [kind, receipt]),
    ),
  )(
    "corrects a %s against the original equipment only (%s)",
    async (kind, receipt) => {
      const original = workshop();
      const session = creation();
      await original.handle(session);
      const booked = kind === "booking";
      if (booked) await registeredHandle(action(session.id, "book"));
      else await registerPlayer();
      const completion = booked
        ? {
            action: "profile-complete",
            profileId: admin.id,
            sessionId: session.id,
            slot: 0,
            hollow: "radius-1_2",
          }
        : {
            action: "profile-sharpen",
            profileId: admin.id,
            eventId: session.id,
            hollow: "radius-1_2",
            cyclesPerBlade: 6,
          };
      await original.profileMutation(admin, {
        ...completion,
        requestId: crypto.randomUUID(),
      });
      const originalPool = await original.equipmentDescriptor(admin, guildId);
      const bookingId = `${kind}:${session.id}:${admin.id}`;
      if (receipt === "receipt predating the first move")
        await runInDurableObject(original, (_instance, state) => {
          state.storage.sql.exec(
            "UPDATE usage_log SET pool_id = NULL WHERE id = ?",
            bookingId,
          );
        });
      const otherGuild = nextId();
      const other = namespace().getByName(otherGuild);
      await other.mutate(
        admin,
        otherGuild,
        change("usage", { hollow: completion.hollow, uses: 2 }),
      );
      const shared = await other.equipmentDescriptor(admin, otherGuild);
      await original.connectEquipment(admin, guildId, shared);

      // A server that already moved before the migration has only the old delivery key as proof.
      if (receipt === "receipt predating pool tracking") {
        const { created_at } = await runInDurableObject(
          original,
          (_instance, state) =>
            state.storage.sql
              .exec<{ created_at: number }>(
                "UPDATE usage_log SET pool_id = NULL WHERE id = ? RETURNING created_at",
                bookingId,
              )
              .one(),
        );
        await runInDurableObject(pool(originalPool.id), (_instance, state) => {
          const prefix = `${guildId}:usage:${bookingId}:`;
          state.storage.sql.exec(
            "UPDATE operations SET id = ? WHERE instr(id, ?) = 1",
            `${prefix}${created_at}`,
            prefix,
          );
        });
      }
      const correction = {
        ...completion,
        requestId: crypto.randomUUID(),
        correct: true,
        pairs: 0,
        expectedCompletedAt: await runInDurableObject(
          original,
          (_instance, state) =>
            state.storage.sql
              .exec<{ completed_at: number }>(
                `SELECT completed_at FROM ${booked ? "reservations" : "walkins"}`,
              )
              .one().completed_at,
        ),
      };
      const refusal = await rejected(original, (i) =>
        i.profileMutation(admin, correction),
      );
      expect(
        (await pool(shared.id).snapshot(otherGuild)).rings.find(
          (ring) => ring.id === completion.hollow,
        )?.uses,
      ).toBe(2);
      expect(refusal).toContain(
        receipt === "receipt predating pool tracking"
          ? "could not be verified"
          : "different equipment",
      );
      const outcome = () =>
        runInDurableObject(
          original,
          (_instance, state) =>
            state.storage.sql
              .exec<{ outcome: string }>(
                `SELECT outcome FROM ${booked ? "reservations" : "walkins"}`,
              )
              .one().outcome,
        );
      expect(await outcome()).toBe("sharpened");
      await original.connectEquipment(
        admin,
        guildId,
        undefined,
        crypto.randomUUID(),
        shared.id,
      );
      await evictDurableObject(original);
      await Promise.all([
        original.profileMutation(admin, correction),
        original.profileMutation(admin, correction),
      ]);
      expect(
        (await pool(originalPool.id).snapshot(guildId)).rings.find(
          (ring) => ring.id === completion.hollow,
        )?.uses,
      ).toBe(0);
      expect(await outcome()).toBe("not-sharpened");
    },
  );

  it("recognizes only a member's still-outstanding legacy usage receipt", async () => {
    const id = `test:${crypto.randomUUID()}`;
    const equipment = pool(id);
    const booking = `booking:${nextId()}:${admin.id}`;
    await equipment.open(guildId, freshEquipment());
    const at = Date.now();
    const original: EquipmentOperation = {
      id: `${guildId}:usage:${booking}:${at}`,
      guildId,
      kind: "usage",
      payload: { hollow: "radius-1_2", generation: 1, uses: 1, cycles: 8 },
    };
    await equipment.apply(original);
    expect(await equipment.hasBookingUsage(guildId, booking, at)).toBe(true);

    const outsider = nextId();
    const denied = await runInDurableObject(equipment, async (instance) => {
      try {
        await instance.hasBookingUsage(outsider, booking, at);
        return false;
      } catch {
        return true;
      }
    });
    expect(denied).toBe(true);
    await equipment.apply({
      ...original,
      id: `${guildId}:unusage:${booking}:${at}`,
      kind: "unusage",
    });
    expect(await equipment.hasBookingUsage(guildId, booking, at)).toBe(false);
  });

  it("reverses the pair count for a migrated receipt with no recorded cycles once", async () => {
    const id = `test:${crypto.randomUUID()}`;
    const seed = freshEquipment();
    const ring = seed.rings[0];
    if (!ring) throw new Error("Missing test ring");
    Object.assign(ring, { uses: 3, ring_uses: 3, cycles_used: 16 });
    await pool(id).open(guildId, seed);
    const operation: EquipmentOperation = {
      id: crypto.randomUUID(),
      guildId,
      kind: "unusage",
      payload: {
        hollow: ring.id,
        generation: ring.generation,
        uses: 1,
        cycles: 0,
      },
    };
    await Promise.all([pool(id).apply(operation), pool(id).apply(operation)]);
    expect(
      (await pool(id).snapshot(guildId)).rings.find((r) => r.id === ring.id),
    ).toMatchObject({
      uses: 2,
      ring_uses: 2,
      cycles_used: 16,
    });
  });

  it("keeps the installed ring's capacity and replacement record identical before and after pool delivery", async () => {
    const stub = workshop();
    const hollow = "radius-1_2";
    await runInDurableObject(stub, (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE hollows SET cycle_capacity = 240, cycles_used = 32 WHERE id = ?",
        hollow,
      );
    });
    const shared = await stub.equipmentDescriptor(admin, guildId);
    await stub.handle(
      interaction({
        type: 3,
        member: { user: { id: admin.id }, roles: [], permissions: "32" },
        data: { custom_id: `hollows:replace-confirm:${hollow}:1` },
      }),
    );
    const local = await runInDurableObject(stub, (_instance, state) => ({
      ring: state.storage.sql
        .exec("SELECT * FROM hollows WHERE id = ?", hollow)
        .one(),
      history: state.storage.sql
        .exec("SELECT * FROM ring_history WHERE hollow_id = ?", hollow)
        .one(),
    }));
    expect(local.ring).toMatchObject({
      cycle_capacity: 240,
      generation: 2,
      cycles_used: 0,
    });
    expect(local.history).toMatchObject({
      cycle_capacity: 240,
      generation: 1,
      cycles_used: 32,
      replaced_at: local.ring.installed_at,
    });
    await stub.refreshEquipment();
    const delivered = await pool(shared.id).snapshot(guildId);
    expect(delivered.rings.find((r) => r.id === hollow)).toEqual(local.ring);
    expect(delivered.history).toEqual([local.history]);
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

describe("the owner of shared equipment", () => {
  const link = async () => {
    const otherId = nextId();
    const other = namespace().getByName(otherId);
    await workshop().bootstrap(guildId);
    await other.bootstrap(otherId);
    const mine = await workshop().equipmentDescriptor(admin, guildId);
    const theirs = await other.equipmentDescriptor(admin, otherId);
    return { otherId, other, mine, theirs };
  };

  it("disconnects a server, which moves back to its own equipment", async () => {
    const { otherId, other, mine, theirs } = await link();
    await other.connectEquipment(admin, otherId, mine);
    expect(await workshop().settingsRead(admin, guildId)).toMatchObject({
      equipment: { connected: [{ id: otherId }] },
    });
    await workshop().detachEquipmentServer(admin, guildId, otherId);
    expect(await pool(mine.id).servers(guildId)).toEqual([]);
    const after = await other.equipmentDescriptor(admin, otherId);
    expect(after.id).toBe(theirs.id);
    expect(after.shared).toBe(false);
    expect((await pool(mine.id).open(guildId)).members).toEqual([guildId]);
  });

  it("is the only one who can disconnect or be joined through", async () => {
    const { otherId, other, mine } = await link();
    await other.connectEquipment(admin, otherId, mine);
    expect(await pool(mine.id).servers(otherId)).toEqual([]);
    expect(
      await rejected(other, (i) =>
        i.detachEquipmentServer(admin, otherId, guildId),
      ),
    ).toContain("owns this equipment");
    const thirdId = nextId();
    const third = namespace().getByName(thirdId);
    await third.bootstrap(thirdId);
    const through = await other.equipmentDescriptor(admin, otherId);
    expect(
      await rejected(third, (i) => i.connectEquipment(admin, thirdId, through)),
    ).toContain("owns that equipment");
  });

  it("ends in one coherent state when two servers join each other at once", async () => {
    const { otherId, other, mine, theirs } = await link();
    const results = await Promise.allSettled([
      workshop().connectEquipment(admin, guildId, theirs),
      other.connectEquipment(admin, otherId, mine),
    ]);
    expect(results.some((r) => r.status === "rejected")).toBe(true);
    const a = await workshop().equipmentDescriptor(admin, guildId);
    const b = await other.equipmentDescriptor(admin, otherId);
    if (a.id === b.id) expect(a.members.sort()).toEqual(b.members.sort());
    else expect([a.id, b.id]).toEqual([mine.id, theirs.id]);
  });
});
