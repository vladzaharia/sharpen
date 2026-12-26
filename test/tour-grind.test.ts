import { runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { Actor } from "../src/settings";
import { admin, guildId, nextId, workshop } from "./helpers";

/** The whole answer for somebody with these tours and nothing done yet. */
const only = (available: readonly string[]) => ({
  available,
  progress: {},
  news: {},
  ranks: expect.any(Array),
});

const sharpener = nextId();
const scheduler = nextId();
const manager = nextId();
const actor = (...roles: string[]): Actor => ({
  id: nextId(),
  roles,
  name: "Member",
  permissions: "0",
});
const operator = actor(sharpener);
const surface = "sharpening";
const tasks = ["grindPair", "grindHollow", "grindFinish", "grindReceipt"];
const load = (who: Actor) => workshop().tours(who, undefined, { surface });
const save = (tour: string) => ({
  requestId: crypto.randomUUID(),
  tour,
  status: "done",
  step: 0,
  version: 1,
  surface,
});

beforeEach(async () => {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const kv = state.storage.kv;
    kv.put("settings", {
      ...kv.get<object>("settings"),
      operatorRoleId: sharpener,
      organizerRoleId: scheduler,
      managerRoleIds: [manager],
    });
  });
});

describe("Grind tours", () => {
  it("requires an operator on both read and save, independently of scheduling and management", async () => {
    for (const who of [operator, actor(sharpener, scheduler), admin])
      expect(await load(who)).toEqual(only(tasks));
    for (const who of [
      actor(),
      actor(manager),
      actor(scheduler),
      actor(scheduler, manager),
    ]) {
      expect(await load(who)).toEqual(only([]));
      for (const task of tasks)
        expect(await workshop().submitTour(who, save(task))).toHaveProperty(
          "error",
        );
    }
  });

  it("keeps the prior overview on Front Office and new progress with each Grind operator", async () => {
    const shop = workshop();
    const finished = save("grindPair");
    for (const response of await Promise.all([
      shop.submitTour(operator, finished),
      shop.submitTour(operator, finished),
      shop.submitTour(operator, { ...save(finished.tour), status: "started" }),
    ]))
      expect(response).toHaveProperty("result");
    expect((await load(operator)).progress).toMatchObject({
      grindPair: { status: "done" },
    });
    expect((await load(actor(sharpener))).progress).toEqual({});
    expect(
      await shop.submitTour(operator, save("sharpening-manage")),
    ).toHaveProperty("error");
    for (const other of [undefined, "dashboard", "player", "gameday"]) {
      const page = await shop.tours(operator, undefined, { surface: other });
      if (!other || other === "dashboard")
        expect(page.available).toContain("sharpening-manage");
      expect(page.available.filter((id) => tasks.includes(id))).toEqual([]);
      expect(page.progress).toEqual({});
      expect(
        await shop.submitTour(operator, { ...finished, surface: other }),
      ).toHaveProperty("error");
    }
    expect(
      await shop.submitTour(operator, {
        ...finished,
        scope: "another operator",
      }),
    ).toHaveProperty("error");
  });

  it("refuses stale saves after revocation or disabling sharpening", async () => {
    const shop = workshop();
    const done = save("grindReceipt");
    expect(await shop.submitTour(operator, done)).toHaveProperty("result");
    const former = { ...operator, roles: [scheduler] };
    expect(await load(former)).toEqual(only([]));
    expect(await shop.submitTour(former, done)).toHaveProperty("error");
    await shop.mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "module-state",
      module: "sharpening",
      on: false,
    });
    for (const who of [operator, admin]) {
      expect(await load(who)).toEqual(only([]));
      expect(await shop.submitTour(who, done)).toHaveProperty("error");
    }
  });
});
