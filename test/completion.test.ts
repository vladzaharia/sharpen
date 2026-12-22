import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { Workshop } from "../src/workshop";
import {
  action,
  admin,
  creation,
  failure,
  guildId,
  interaction,
  registeredHandle,
  reservations,
  userId,
  workshop,
} from "./helpers";

describe("actual sharpening confirmations", () => {
  it("charges one pair once even for duplicated legacy multi-pair confirmations", async () => {
    const session = creation();
    await registeredHandle(session);
    await registeredHandle(action(session.id, "book"));
    const confirmation = {
      action: "complete",
      sessionId: session.id,
      slot: 0,
      profileId: userId,
      actualHollow: "fire-3_8",
      pairs: 2,
      cyclesPerBlade: 10,
      hollowChangeConfirmed: true,
      note: "Changed at the rink",
    };
    const settled = await Promise.all(
      [1, 2].map(() =>
        failure((i) =>
          i.mutate(admin, guildId, {
            ...confirmation,
            requestId: crypto.randomUUID(),
          }),
        ),
      ),
    );
    expect(settled.filter(Boolean)).toEqual([
      "This reservation is already recorded.",
    ]);
    const booking = (await workshop().dashboard(admin)).sessions[0]
      ?.reservations[0];
    expect(booking).toMatchObject({
      hollow_id: "radius-1_2",
      actual_hollow_id: "fire-3_8",
      actual_pairs: 1,
      actual_cycles_per_blade: 10,
      confirmed_by: admin.id,
      confirmation_note: "Changed at the rink",
      outcome: "sharpened",
    });
    const snapshot = await workshop().dashboard(admin);
    expect(
      snapshot.hollows.find((hollow) => hollow.id === "fire-3_8"),
    ).toMatchObject({ uses: 1, cycles_used: 20, reserved: 0, completed: 1 });
    expect(
      snapshot.hollows.find((hollow) => hollow.id === "radius-1_2"),
    ).toMatchObject({ uses: 0, reserved: 1, completed: 0 });
    expect(snapshot.stats.completed).toBe(1);
  });
  it("records a not-sharpened outcome without consuming ring life or counting completed work", async () => {
    const session = creation();
    await registeredHandle(session);
    await registeredHandle(action(session.id, "book"));
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "complete",
      sessionId: session.id,
      slot: 0,
      profileId: userId,
      pairs: 0,
      note: "Did not attend",
    });
    const snapshot = await workshop().dashboard(admin);
    expect(snapshot.sessions[0]?.reservations[0]).toMatchObject({
      actual_hollow_id: null,
      actual_pairs: 0,
      outcome: "not-sharpened",
    });
    expect(snapshot.stats.completed).toBe(0);
    expect(snapshot.stats.ringUses).toBe(0);
  });
  it("validates actual work before changing a booking and supports the same fields in native Discord forms", async () => {
    const session = creation();
    await registeredHandle(session);
    await registeredHandle(action(session.id, "book"));
    const rejection = await runInDurableObject(
      workshop(),
      async (instance: Workshop) => {
        try {
          await instance.mutate(admin, guildId, {
            requestId: crypto.randomUUID(),
            action: "complete",
            sessionId: session.id,
            slot: 0,
            profileId: userId,
            actualHollow: "invalid",
            pairs: 1,
          });
          return "accepted";
        } catch (error) {
          return error instanceof Error ? error.message : "unknown";
        }
      },
    );
    expect(rejection).toContain("actual hollow");
    expect((await reservations(session.id))[0]?.completed_at).toBeNull();
    const opening = interaction({
      type: 3,
      member: { user: { id: admin.id }, roles: [], permissions: "32" },
      data: { custom_id: `sharpen:complete:${session.id}`, values: [userId] },
    });
    const modal = await registeredHandle(opening);
    expect(modal).toMatchObject({
      type: 9,
      data: {
        title: "Confirm sharpening",
        components: expect.any(Array),
      },
    });
  });
  it.each([
    { entered: 3, confirmed: 10 },
    { entered: 13, confirmed: 13 },
  ])(
    "shows and records $confirmed passes for a changed hollow after entering $entered in Discord",
    async ({ entered, confirmed }) => {
      const session = creation();
      await registeredHandle(session);
      await registeredHandle(action(session.id, "book"));
      const member = { user: { id: admin.id }, roles: [], permissions: "32" };
      const submit = interaction({
        type: 5,
        member,
        data: {
          custom_id: `sharpen:finish:${session.id}:${userId}`,
          components: [
            {
              type: 18,
              component: {
                type: 3,
                custom_id: "actual_hollow",
                values: ["radius-5_8"],
              },
            },
            {
              type: 18,
              component: { type: 3, custom_id: "pairs", values: ["1"] },
            },
            {
              type: 18,
              component: {
                type: 3,
                custom_id: "cycles",
                values: [String(entered)],
              },
            },
          ],
        },
      });
      expect(await registeredHandle(submit)).toMatchObject({
        type: 5,
        data: { flags: 64 },
      });
      const reply = await runInDurableObject(
        workshop(),
        (_instance, state) =>
          state.storage.sql
            .exec<{ response: string }>(
              "SELECT response FROM replies WHERE id = ?",
              submit.id,
            )
            .one().response,
      );
      const custom_id = `sharpen:finish-confirm:${submit.id}`;
      const [detail, row] = JSON.parse(reply).components[0].components;
      expect(detail.content).toContain(`${confirmed} passes per blade`);
      expect(row.components).toContainEqual(
        expect.objectContaining({
          custom_id,
          label: `Confirm ${confirmed} passes`,
        }),
      );
      expect((await workshop().dashboard(admin)).stats.ringUses).toBe(0);
      expect((await reservations(session.id))[0]?.completed_at).toBeNull();
      const confirmation = interaction({
        type: 3,
        member,
        data: { custom_id },
      });
      await evictDurableObject(workshop());
      await Promise.all([
        registeredHandle(confirmation),
        registeredHandle(confirmation),
      ]);
      const saved = await workshop().dashboard(admin);
      expect(
        saved.hollows.find((ring) => ring.id === "radius-5_8"),
      ).toMatchObject({ uses: 1, cycles_used: 2 * confirmed });
      expect(saved.sessions[0]?.reservations[0]).toMatchObject({
        hollow_id: "radius-1_2",
        actual_hollow_id: "radius-5_8",
        actual_pairs: 1,
        actual_cycles_per_blade: confirmed,
      });
    },
  );
});
