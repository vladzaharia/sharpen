import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  MODULE_OFF_EFFECT,
  SESSION_IN_PROGRESS,
  SHARPENING_OFF,
  TEAMS_OFF,
} from "../src/copy";
import { enqueueNotice } from "../src/core/delivery";
import {
  CORE_ACTIONS,
  MODULE_REGISTRY,
  moduleOn,
  refusingModule,
} from "../src/core/module-registry";
import { COMPONENTS_V2 } from "../src/discord-layout";
import type { Interaction } from "../src/protocol";
import { noMentions } from "../src/protocol";
import type { Actor } from "../src/settings";
import { teamModule } from "../src/team/module";
import {
  admin,
  channelId,
  creation,
  failure,
  guildId,
  interaction,
  namespace,
  nextId,
  userId,
  workshop,
} from "./helpers";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

// The real team module in both modes, so "Teams unaffected" is about Teams itself.
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const member: Actor = { ...admin, permissions: "0" };
const text = (response: unknown) => JSON.stringify(response);
const setModule = (module: string, on: boolean, actor = admin) =>
  failure((instance) =>
    instance.mutate(actor, guildId, {
      requestId: crypto.randomUUID(),
      action: "module-state",
      module,
      on,
    }),
  );
const modules = () =>
  runInDurableObject(workshop(), (_, state) => ({
    modules: state.storage.kv.get<Record<string, { on: boolean }>>("modules"),
  }));
type Call = { method: string; url: string; body: Record<string, unknown> };
const calls: Call[] = [];
function discord() {
  calls.length = 0;
  outbound.mockImplementation(async (url, init) => {
    calls.push({
      method: String(init?.method),
      url: String(url),
      body: init?.body ? JSON.parse(String(init.body)) : {},
    });
    return Response.json({ id: nextId() });
  });
}
const dms = () =>
  calls.filter((call) => call.url.endsWith("/messages")).map((call) => call);
const enqueue = (id: string, module = "sharpening", user = userId) =>
  runInDurableObject(workshop(), async (instance, state) => {
    enqueueNotice(state.storage, {
      id,
      userId: user,
      module,
      message: { flags: 0, content: id, allowed_mentions: noMentions },
      at: 0,
    });
    await (instance as unknown as { schedule(): Promise<void> }).schedule();
  });
const notices = () =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.sql
      .exec<{ id: string; next_attempt: number }>(
        "SELECT id, next_attempt FROM notices ORDER BY id",
      )
      .toArray(),
  );
const alarm = () => runDurableObjectAlarm(workshop());
/** A server press by an administrator (`manager`) or a plain member. */
const press = (custom_id: string, manager = true, id = nextId()) =>
  interaction({
    id,
    type: 3,
    member: {
      user: { id: userId, username: "Skater" },
      roles: [],
      permissions: manager ? "32" : "0",
    },
    data: { custom_id },
  });
const command = (name: string, manager = true) =>
  interaction({
    type: 2,
    member: {
      user: { id: userId, username: "Skater" },
      roles: [],
      permissions: manager ? "32" : "0",
    },
    data: { name },
  });
const buttons = (response: unknown) =>
  [...text(response).matchAll(/"custom_id":"([^"]+)"/g)].map(
    (match) => match[1],
  );
/** A refusal is private Components V2 with the module's off message and its controls. */
function expectRefusal(response: unknown, title: string, manager: boolean) {
  const reply = response as { type: number; data: { flags: number } };
  expect(reply.type).toBe(4);
  expect(reply.data.flags & 64).toBe(64);
  expect(reply.data.flags & COMPONENTS_V2).toBe(COMPONENTS_V2);
  expect(text(response)).toContain(title);
  expect(buttons(response)).toEqual(
    manager ? ["sharpen:settings:modules", "profile:view"] : ["profile:view"],
  );
}
const series = () =>
  workshop().mutate(admin, guildId, {
    action: "schedule",
    requestId: crypto.randomUUID(),
    channelId,
    daysBefore: 3,
    sessions: [
      { date: "2030-01-02", time: "18:00", description: "Practice", slots: 4 },
    ],
    repeat: {
      frequency: "weekly",
      interval: 1,
      weekdays: [3],
      end: { kind: "never" },
    },
  });
const seriesState = () =>
  runInDurableObject(workshop(), (_, state) => ({
    sessions: state.storage.sql
      .exec<{ n: number }>("SELECT COUNT(*) AS n FROM sessions")
      .one().n,
    wake: state.storage.sql
      .exec<{ wake: number }>("SELECT MIN(wake_at) AS wake FROM session_series")
      .one().wake,
  }));

describe("the Sharpening registry", () => {
  it("names every refused action exactly, and core actions never refuse", () => {
    const off = { modules: { sharpening: { on: false, at: 0, by: "t" } } };
    for (const action of MODULE_REGISTRY.sharpening.actions)
      expect(refusingModule(off, action)).toBe("sharpening");
    for (const action of CORE_ACTIONS)
      expect(
        refusingModule(
          {
            modules: {
              sharpening: { on: false, at: 0, by: "t" },
              team: { on: false, at: 0, by: "t" },
            },
          },
          action,
        ),
      ).toBeUndefined();
    expect(refusingModule(off, "tm:game")).toBeUndefined();
    expect(refusingModule({}, "sharpen:reserve")).toBeUndefined();
  });
});

describe("Sharpening off", () => {
  it("stops series, requests and sharpening notices, but not the pool sync", async () => {
    discord();
    await series();
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec("UPDATE session_series SET wake_at = 0");
      state.storage.sql.exec(
        "INSERT INTO requests (user_id, hollow_id, note, created_at) VALUES (?, 'radius-1_2', '', 5)",
        userId,
      );
      state.storage.sql.exec("DELETE FROM notices");
    });
    expect(await setModule("sharpening", false)).toBe("");
    const before = await seriesState();
    await enqueue(`done:s1:${userId}`);
    calls.length = 0;
    await alarm();
    expect(await seriesState()).toEqual(before);
    expect((await notices()).map((notice) => notice.id)).toEqual([
      `done:s1:${userId}`,
    ]);
    expect(dms()).toEqual([]);
    // The shared pool keeps syncing: usage logged on a linked server reaches this one.
    const secondId = nextId();
    const second = namespace().getByName(secondId);
    await second.handle({
      ...creation(),
      guild_id: secondId,
      channel_id: nextId(),
    });
    await second.connectEquipment(
      admin,
      secondId,
      await workshop().equipmentDescriptor(admin, guildId),
    );
    await second.mutate(admin, secondId, {
      requestId: crypto.randomUUID(),
      action: "usage",
      hollow: "radius-1_2",
      uses: 2,
    });
    // The pool tells its servers, and this one takes the new counters.
    const { id: pool } = await workshop().equipmentDescriptor(admin, guildId);
    await runDurableObjectAlarm(env.EQUIPMENT_POOLS.getByName(pool));
    expect(
      await runInDurableObject(workshop(), (_, state) =>
        state.storage.sql
          .exec<{ uses: number }>(
            "SELECT uses FROM hollows WHERE id = 'radius-1_2'",
          )
          .one(),
      ),
    ).toEqual({ uses: 2 });
    // Turned on, the series wakes again and the request is answered.
    expect(await setModule("sharpening", true)).toBe("");
    await alarm();
    const after = await seriesState();
    expect(after.wake).toBeGreaterThan(0);
    expect((await notices()).map((notice) => notice.id)).not.toContain(
      `done:s1:${userId}`,
    );
    expect(text(dms())).toContain(`done:s1:${userId}`);
  });

  it("sets no alarm for a due series while off", async () => {
    await series();
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec("UPDATE session_series SET wake_at = 0"),
    );
    expect(await setModule("sharpening", false)).toBe("");
    const alarmAt = await runInDurableObject(workshop(), (_, state) =>
      state.storage.getAlarm(),
    );
    expect(alarmAt).toBeNull();
    expect(await setModule("sharpening", true)).toBe("");
    expect(
      await runInDurableObject(workshop(), (_, state) =>
        state.storage.getAlarm(),
      ),
    ).not.toBeNull();
  });

  it("sends a held done notice on turn-on and drops a stale request notice", async () => {
    discord();
    // Radius 1/2 cannot be booked; Fire 3/8 can.
    await workshop().mutate(admin, guildId, {
      action: "inventory",
      requestId: crypto.randomUUID(),
      ids: ["fire-3_8"],
    });
    expect(await setModule("sharpening", false)).toBe("");
    await enqueue(`done:s1:${userId}`);
    await enqueue(`request:radius-1_2:${userId}:5`);
    await enqueue(`request:fire-3_8:${userId}:6`);
    calls.length = 0;
    await alarm();
    expect(dms()).toEqual([]);
    expect(await setModule("sharpening", true)).toBe("");
    await alarm();
    const sent = text(dms());
    expect(sent).toContain(`done:s1:${userId}`);
    expect(sent).toContain(`request:fire-3_8:${userId}:6`);
    expect(sent).not.toContain("request:radius-1_2");
    expect(await notices()).toEqual([]);
  });

  it("spreads held notices out on turn-on instead of sending them at once", async () => {
    expect(await setModule("sharpening", false)).toBe("");
    for (let n = 0; n < 23; n++) await enqueue(`done:s${n}:${userId}`);
    expect(await setModule("sharpening", true)).toBe("");
    const now = Date.now();
    const due = (await notices()).map((notice) => notice.next_attempt - now);
    expect(due.filter((wait) => wait <= 0)).toHaveLength(10);
    expect(due.filter((wait) => wait === 5000)).toHaveLength(10);
    expect(due.filter((wait) => wait === 10000)).toHaveLength(3);
  });

  it("refuses every Sharpening action with its controls", async () => {
    expect(await setModule("sharpening", false)).toBe("");
    for (const action of MODULE_REGISTRY.sharpening.actions) {
      for (const manager of [true, false]) {
        const response = action.startsWith("/")
          ? await workshop().handle(command(action.slice(1), manager))
          : await workshop().handle(press(`${action}:x`, manager));
        expectRefusal(response, SHARPENING_OFF, manager);
      }
    }
    for (const custom of ["sharpen:equipment", "sharpen:equipment-select"])
      expectRefusal(
        await workshop().deferEquipment(press(custom)),
        SHARPENING_OFF,
        true,
      );
    // Typing in a Sharpening option gets no choices.
    expect(
      await workshop().handle(
        interaction({ type: 4, data: { name: "hollows" } }),
      ),
    ).toEqual({ type: 8, data: { choices: [] } });
    // The web writes are refused too.
    for (const action of MODULE_REGISTRY.sharpening.writes)
      expect(
        await failure((instance) =>
          instance.mutate(admin, guildId, {
            requestId: crypto.randomUUID(),
            action,
          }),
        ),
      ).toBe(SHARPENING_OFF);
  });

  it("keeps every always-answerable action working while both modules are off", async () => {
    expectLogs();
    expect(await setModule("sharpening", false)).toBe("");
    expect(await setModule("team", false)).toBe("");
    for (const response of [
      await workshop().handle(command("sharpen-settings")),
      await workshop().handle(press("sharpen:settings:modules")),
      await workshop().handle(press("profile:view", false)),
      await workshop().handle(command("profile", false)),
      await workshop().handle(press("sharpen:activity", false)),
    ]) {
      expect(text(response)).not.toContain(SHARPENING_OFF);
      expect(text(response)).not.toContain(TEAMS_OFF);
    }
    // The settings card leaves out the Sharpening controls and keeps Modules.
    const card = text(await workshop().handle(command("sharpen-settings")));
    expect(card).toContain("sharpen:settings:modules");
    expect(card).not.toContain("hollows:manage");
    // Both off: nothing is due and no notice goes out.
    discord();
    await enqueue(`done:s1:${userId}`);
    await enqueue("nudge:1", "team");
    await alarm();
    expect(dms()).toEqual([]);
    expect(
      await runInDurableObject(workshop(), (_, state) =>
        state.storage.getAlarm(),
      ),
    ).toBeNull();
    for (const custom of ["sharpen:upcoming", "tm:me:-:team"])
      expect(text(await workshop().handle(press(custom)))).toMatch(
        /is off|are off/,
      );
  });

  it("is switched from Discord with a confirm that says what stops", async () => {
    const modulesCard = await workshop().handle(
      press("sharpen:settings:modules"),
    );
    expect(text(modulesCard)).toContain("Sharpening · On");
    expect(buttons(modulesCard)).toContain(
      "sharpen:settings:module:sharpening:off",
    );
    const confirm = await workshop().handle(
      press("sharpen:settings:module:sharpening:off"),
    );
    expect((confirm as unknown as { type: number }).type).toBe(7);
    expect(text(confirm)).toContain(MODULE_OFF_EFFECT.sharpening);
    expect(moduleOn(await modules(), "sharpening")).toBe(true);
    // A member sees the state but no switch, and cannot press one.
    expect(
      buttons(
        await workshop().handle(press("sharpen:settings:modules", false)),
      ),
    ).not.toContain("sharpen:settings:module:sharpening:off");
    expect(
      text(
        await workshop().handle(
          press("sharpen:settings:module:sharpening:off-confirm", false),
        ),
      ),
    ).toContain("Only a manager can change this");
    expect(moduleOn(await modules(), "sharpening")).toBe(true);
    const id = nextId();
    const off = await workshop().handle(
      press("sharpen:settings:module:sharpening:off-confirm", true, id),
    );
    expect(text(off)).toContain("Sharpening · Off");
    const stored = (await modules()).modules?.sharpening;
    expect(stored?.on).toBe(false);
    // The same interaction again, before and after a restart, changes nothing.
    vi.setSystemTime(Date.now() + 60_000);
    expect(
      await workshop().handle(
        press("sharpen:settings:module:sharpening:off-confirm", true, id),
      ),
    ).toEqual(off);
    await evictDurableObject(workshop());
    expect((await modules()).modules?.sharpening).toEqual(stored);
    expectRefusal(
      await workshop().handle(press("sharpen:upcoming")),
      SHARPENING_OFF,
      true,
    );
    // Turned back on from the refusal's Open settings.
    const on = await workshop().handle(
      press("sharpen:settings:module:sharpening:on"),
    );
    expect(text(on)).toContain("Sharpening · On");
    expect(moduleOn(await modules(), "sharpening")).toBe(true);
  });

  it("is not turned off while a session is in progress", async () => {
    await workshop().handle(creation());
    // 2030-01-08 18:10 in Los Angeles: the session started ten minutes ago.
    vi.setSystemTime(new Date("2030-01-09T02:10:00Z"));
    expect(await setModule("sharpening", false)).toBe(SESSION_IN_PROGRESS);
    const refused = await workshop().handle(
      press("sharpen:settings:module:sharpening:off-confirm"),
    );
    expect(text(refused)).toContain(SESSION_IN_PROGRESS.replace(/\.$/, ""));
    expect(buttons(refused)).toEqual(["sharpen:settings:modules"]);
    expect(moduleOn(await modules(), "sharpening")).toBe(true);
    // Three slots of five minutes and the grace period later, it may go off.
    vi.setSystemTime(new Date("2030-01-09T02:46:00Z"));
    expect(await setModule("sharpening", false)).toBe("");
  });

  it("takes the Sharpening roles' access away while off", async () => {
    const operatorRole = "100000000000000041";
    const organizerRole = "100000000000000042";
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: {
        operatorRoleId: operatorRole,
        organizerRoleId: organizerRole,
      },
    });
    const sharpener = { ...member, roles: [operatorRole] };
    const organizer = { ...member, roles: [organizerRole] };
    expect(await workshop().access(sharpener)).toBe("operator");
    expect(await workshop().access(organizer)).toBe("organizer");
    expect(await setModule("sharpening", false)).toBe("");
    expect(await workshop().access(sharpener)).toBeNull();
    expect(await workshop().access(organizer)).toBeNull();
    expect((await workshop().accessTiers(sharpener)).sharpener).toBe(false);
    expect(await workshop().access(admin)).toBe("operator");
    // The roles are kept for when it is back on.
    expect(await setModule("sharpening", true)).toBe("");
    expect(await workshop().access(sharpener)).toBe("operator");
  });
});

describe("one module off leaves the other alone", () => {
  it("Teams answer while only Sharpening is off", async () => {
    expect(await setModule("sharpening", false)).toBe("");
    const team = await workshop().handle(command("team", false));
    expect(text(team)).not.toContain(TEAMS_OFF);
    expect(text(team)).not.toContain(SHARPENING_OFF);
    discord();
    await enqueue(`done:s1:${userId}`);
    await alarm();
    expect(dms()).toEqual([]);
  });

  it("Sharpening answers while only Teams are off", async () => {
    expect(await setModule("team", false)).toBe("");
    expectRefusal(
      await workshop().handle(command("team", false)),
      TEAMS_OFF,
      false,
    );
    expectRefusal(
      await workshop().handle(press("tm:me:-:team")),
      TEAMS_OFF,
      true,
    );
    const sessions = await workshop().handle(press("sharpen:upcoming", false));
    expect(text(sessions)).not.toContain(SHARPENING_OFF);
    discord();
    await enqueue(`done:s1:${userId}`);
    await alarm();
    expect(text(dms())).toContain(`done:s1:${userId}`);
  });
});

// A DM offer's Reserve is a booking: refused while Sharpening is off.
describe("direct messages", () => {
  it("refuses an offer's Reserve while Sharpening is off", async () => {
    expect(await setModule("sharpening", false)).toBe("");
    outbound.mockImplementation(async () =>
      Response.json({ roles: [], nick: null }),
    );
    const response = await workshop().handleDm({
      ...interaction({
        type: 3,
        data: { custom_id: `tm:dm:${guildId}:${crypto.randomUUID()}:reserve` },
      }),
      guild_id: undefined,
      member: undefined,
      user: { id: userId, username: "Skater" },
    } as Interaction);
    expect(text(response)).toContain(SHARPENING_OFF);
  });
});
