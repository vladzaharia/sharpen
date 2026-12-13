import { runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { MODULE_IDS, setModule } from "../src/core/module-registry";
import { OFFICE_TOURS } from "../src/core/tours/office";
import { type Actor, DEFAULT_SETTINGS } from "../src/settings";
import { admin, guildId, nextId, workshop } from "./helpers";

const managerRole = nextId();
const operatorRole = nextId();
const organizerRole = nextId();
const member = (...roles: string[]): Actor => ({
  id: nextId(),
  roles,
  permissions: "0",
  name: "Member",
});
const manager = member(managerRole);
const operator = member(operatorRole);
const organizer = member(organizerRole);
const surface = "dashboard";
const read = (actor: Actor) => workshop().tours(actor, undefined, { surface });
const offers = async (actor: Actor) => (await read(actor)).available.sort();
const save = (actor: Actor, id: string, product = surface) =>
  workshop().submitTour(actor, {
    requestId: crypto.randomUUID(),
    status: "started",
    step: 0,
    surface: product,
    tour: id,
    version: OFFICE_TOURS.find((tour) => tour.id === id)?.version,
  });

describe("Front Office guided tasks", () => {
  beforeEach(async () => {
    await workshop().bootstrap(guildId);
    await runInDurableObject(workshop(), (_, { storage }) => {
      storage.kv.put("settings", {
        ...DEFAULT_SETTINGS,
        managerRoleIds: [managerRole],
        operatorRoleId: operatorRole,
        organizerRoleId: organizerRole,
        everyoneCanSchedule: false,
      });
    });
  });

  it("separates staff tasks, scheduling and the two overviews", async () => {
    expect(await offers(admin)).toEqual([
      "officeAccess",
      "officeGames",
      "officeIce",
      "officeRing",
      "officeSessions",
      "officeTeam",
      "sharpening-manage",
      "teams-manage",
    ]);
    expect(await offers(manager)).toEqual([
      "officeGames",
      "officeSessions",
      "officeTeam",
      "teams-manage",
    ]);
    expect(await offers(operator)).toEqual(["officeRing", "sharpening-manage"]);
    expect(await offers(organizer)).toEqual(["officeSessions"]);
    expect(await offers(member())).toEqual([]);
    for (const { id } of OFFICE_TOURS) {
      expect(await save(admin, id, "player"), id).toHaveProperty("error");
      expect(await save(admin, id), id).toHaveProperty("result");
    }
    expect(Object.keys((await read(admin)).progress).sort()).toEqual(
      OFFICE_TOURS.map(({ id }) => id).sort(),
    );
    expect((await read(manager)).progress).toEqual({});
  });

  it("checks the current grant on save and hides ineligible progress", async () => {
    expect(await save(manager, "officeGames")).toHaveProperty("result");
    const demoted = { ...manager, roles: [organizerRole] };
    expect(await save(demoted, "officeGames")).toHaveProperty("error");
    expect((await read(demoted)).progress).toEqual({});
    expect(await save(organizer, "officeRing")).toHaveProperty("error");
    expect(await save(operator, "officeSessions")).toHaveProperty("error");
    expect(await save(manager, "officeAccess")).toHaveProperty("error");
    expect(await save(manager, "officeIce")).toHaveProperty("error");
  });

  it("retains only the administrator's Settings tour with all modules off", async () => {
    expect(await save(admin, "officeIce")).toHaveProperty("result");
    await runInDurableObject(workshop(), (_, { storage }) => {
      for (const id of MODULE_IDS)
        setModule(storage, id, false, admin.id, Date.now());
    });
    expect(await offers(admin)).toEqual(["officeAccess"]);
    expect((await read(admin)).progress).toEqual({});
    expect(await save(admin, "officeAccess")).toHaveProperty("result");
    expect((await read(admin)).progress.officeAccess?.status).toBe("started");
    for (const { id } of OFFICE_TOURS) {
      if (id !== "officeAccess")
        expect(await save(admin, id), id).toHaveProperty("error");
    }
    for (const who of [manager, operator, organizer]) {
      expect(await offers(who)).toEqual([]);
      expect(await save(who, "officeAccess")).toHaveProperty("error");
    }
  });
});
