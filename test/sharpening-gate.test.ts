import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  MODULE_OFF_EFFECT,
  SESSION_IN_PROGRESS,
  SHARPENING_OFF,
  TEAMS_OFF,
} from "../src/copy";
import { enqueueNotice } from "../src/core/delivery";
import {
  ENTRY_POINTS,
  enabledModules,
  moduleOn,
  modulesOf,
  type Owner,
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
    enabledModules: enabledModules(modulesOf(state.storage)),
  }));
/** The module switches the audit recorded, oldest first. */
const audit = () =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.sql
      .exec<{
        subject: string;
        before: string;
        after: string;
        actor_id: string;
      }>(
        "SELECT subject, before, after, actor_id FROM team_audit WHERE subject LIKE 'module:%' ORDER BY rowid",
      )
      .toArray(),
  );
const owned = (kind: keyof typeof ENTRY_POINTS, owner: Owner) =>
  Object.entries(ENTRY_POINTS[kind])
    .filter(([, by]) => by === owner)
    .map(([key]) => key);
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
    return Response.json({ id: nextId(), guild_id: guildId, type: 0 });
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
    const off = { enabledModules: ["team"] as const };
    const bothOff = { enabledModules: [] };
    for (const kind of ["interactions", "writes", "calls", "posts"] as const) {
      for (const key of owned(kind, "sharpening"))
        expect(refusingModule(off, key, kind)).toBe("sharpening");
      for (const key of owned(kind, "core"))
        expect(refusingModule(bothOff, key, kind)).toBeUndefined();
    }
    expect(refusingModule(off, "tm:game")).toBeUndefined();
    expect(refusingModule(null, "sharpen:reserve")).toBeUndefined();
    // Offers need both modules; anything undeclared is refused while either is off.
    expect(refusingModule(off, "tm:offer")).toBe("sharpening");
    expect(refusingModule(off, "sharpen:undeclared")).toBe("sharpening");
    expect(refusingModule(off, "undeclared", "writes")).toBe("sharpening");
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
    discord();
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
    const written = () =>
      runInDurableObject(workshop(), (_, state) => ({
        usage: state.storage.sql
          .exec<{ n: number }>("SELECT COUNT(*) AS n FROM usage_log")
          .one().n,
        done: state.storage.sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM notices WHERE id LIKE 'done:%'",
          )
          .one().n,
      }));
    const before = await written();
    for (const action of owned("interactions", "sharpening")) {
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
    // The web writes are refused too, profile and label writes included, for an administrator.
    for (const action of owned("writes", "sharpening")) {
      if (action === "equipment-pool") continue; // connectEquipment, below
      const payload = { requestId: crypto.randomUUID(), action };
      if (/^(profile|label)-/.test(action))
        expect(await workshop().submitProfile(admin, payload)).toEqual({
          error: SHARPENING_OFF,
        });
      else
        expect(
          await failure((instance) => instance.mutate(admin, guildId, payload)),
        ).toBe(SHARPENING_OFF);
    }
    // A refusal writes nothing: no usage row, and no "done" notice queued for a profile or scanner Sharpen or Complete.
    for (const action of ["profile-sharpen", "profile-complete"])
      expect(
        await workshop().submitProfile(admin, {
          requestId: crypto.randomUUID(),
          action,
          hollow: "radius-1_2",
          uses: 1,
          sessionId: "s1",
          userId,
        }),
      ).toEqual({ error: SHARPENING_OFF });
    for (const action of ["usage", "complete"])
      expect(
        await failure((instance) =>
          instance.mutate(admin, guildId, {
            requestId: crypto.randomUUID(),
            action,
            hollow: "radius-1_2",
            uses: 1,
            sessionId: "s1",
            userId,
          }),
        ),
      ).toBe(SHARPENING_OFF);
    expect(await written()).toEqual(before);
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
    expect(text(modulesCard)).toContain("Sharpening\\n-# ");
    expect(text(modulesCard)).not.toContain("Sharpening · Off");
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
    ).toContain("Only a server administrator can change this");
    expect(moduleOn(await modules(), "sharpening")).toBe(true);
    const id = nextId();
    const off = await workshop().handle(
      press("sharpen:settings:module:sharpening:off-confirm", true, id),
    );
    expect(text(off)).toContain("Sharpening · Off");
    expect(moduleOn(await modules(), "sharpening")).toBe(false);
    const stored = await audit();
    expect(stored).toEqual([
      {
        subject: "module:sharpening",
        before: "on",
        after: "off",
        actor_id: userId,
      },
    ]);
    // The same interaction again, before and after a restart, changes nothing.
    vi.setSystemTime(Date.now() + 60_000);
    expect(
      await workshop().handle(
        press("sharpen:settings:module:sharpening:off-confirm", true, id),
      ),
    ).toEqual(off);
    await evictDurableObject(workshop());
    expect(moduleOn(await modules(), "sharpening")).toBe(false);
    expect(await audit()).toEqual(stored);
    expectRefusal(
      await workshop().handle(press("sharpen:upcoming")),
      SHARPENING_OFF,
      true,
    );
    // Turned back on from the refusal's Open settings.
    const on = await workshop().handle(
      press("sharpen:settings:module:sharpening:on"),
    );
    expect(text(on)).not.toContain("Sharpening · Off");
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
  it("/teams and its teams: actions answer while only Sharpening is off", async () => {
    expect(await setModule("sharpening", false)).toBe("");
    for (const response of [
      await workshop().handle(command("teams")),
      ...(await Promise.all(
        owned("interactions", "team")
          .filter((action) => action.startsWith("teams:"))
          .map((action) => workshop().handle(press(`${action}:x`))),
      )),
    ]) {
      expect(text(response)).not.toContain(SHARPENING_OFF);
      expect(text(response)).not.toContain(TEAMS_OFF);
    }
    expect(ENTRY_POINTS.interactions["/teams"]).toBe("team");
  });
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

describe("switching", () => {
  it("is for administrators only: a manager role cannot switch, on Discord or the web", async () => {
    const role = "100000000000000061";
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { managerRoleIds: [role] },
    });
    const manager: Actor = { ...member, id: nextId(), roles: [role] };
    expect(await setModule("sharpening", false, manager)).toBe(
      "Only a server administrator can change this.",
    );
    const press = interaction({
      type: 3,
      member: {
        user: { id: manager.id, username: "Manager" },
        roles: [role],
        permissions: "0",
      },
      data: { custom_id: "sharpen:settings:module:sharpening:off-confirm" },
    });
    expect(text(await workshop().handle(press))).toContain(
      "Only a server administrator can change this",
    );
    expect(moduleOn(await modules(), "sharpening")).toBe(true);
    expect(await audit()).toEqual([]);
  });

  it("two administrators turning it off at once leave it off with one audit row", async () => {
    const other: Actor = { ...admin, id: nextId(), permissions: "8" };
    const results = await Promise.all([
      setModule("sharpening", false),
      setModule("sharpening", false, other),
    ]);
    expect(results).toEqual(["", ""]);
    expect(await modules()).toEqual({ enabledModules: ["team", "stick-puck"] });
    const rows = await audit();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      subject: "module:sharpening",
      before: "on",
      after: "off",
    });
    expect([userId, other.id]).toContain(rows[0]?.actor_id);
  });

  it("refuses a write when Sharpening goes off while it waits on Discord", async () => {
    const channel = "100000000000000050";
    let flipped = false;
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (!flipped) {
        flipped = true;
        await runInDurableObject(workshop(), (_, state) =>
          state.storage.kv.put("modules", {
            sharpening: { on: false, at: 0, by: "other" },
          }),
        );
      }
      if (url.includes("/members/")) return Response.json({ roles: [] });
      if (url.endsWith("/roles"))
        return Response.json([
          {
            id: guildId,
            permissions: String((1n << 11n) | (1n << 10n) | (1n << 51n)),
          },
        ]);
      return Response.json({ guild_id: guildId, permission_overwrites: [] });
    });
    expect(
      await failure((instance) =>
        instance.mutate(admin, guildId, {
          requestId: crypto.randomUUID(),
          action: "panel",
          channelId: channel,
        }),
      ),
    ).toBe(SHARPENING_OFF);
    expect(flipped).toBe(true);
    expect(
      await runInDurableObject(workshop(), (_, state) =>
        state.storage.sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM posts WHERE kind = 'panel'",
          )
          .one(),
      ),
    ).toEqual({ n: 0 });
  });

  it("refuses connecting shared equipment while off", async () => {
    const secondId = nextId();
    const second = namespace().getByName(secondId);
    await second.handle({
      ...creation(),
      guild_id: secondId,
      channel_id: nextId(),
    });
    const descriptor = await second.equipmentDescriptor(admin, secondId);
    expect(await setModule("sharpening", false)).toBe("");
    expect(
      await failure((instance) =>
        instance.connectEquipment(admin, guildId, descriptor),
      ),
    ).toBe(SHARPENING_OFF);
  });

  it("is not turned off while a finish waits for its confirm", async () => {
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        "INSERT INTO pending_completions (id, user_id, session_id, slot, hollow_id, cycles, pairs, note, expires_at) VALUES ('p1', ?, 's1', 0, 'radius-1_2', 1, 1, '', ?)",
        userId,
        Date.now() + 60_000,
      ),
    );
    expect(await setModule("sharpening", false)).toBe(SESSION_IN_PROGRESS);
    vi.setSystemTime(Date.now() + 60_000);
    expect(await setModule("sharpening", false)).toBe("");
  });

  it("on turn-on retires announcements of sessions that started while off and spreads the rest", async () => {
    await workshop().handle(creation());
    expect(await setModule("sharpening", false)).toBe("");
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      sql.exec(
        "UPDATE posts SET message_id = NULL, publish_at = 0 WHERE kind = 'session'",
      );
      for (let n = 0; n < 12; n++)
        sql.exec(
          "INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module) VALUES (?, 'panel', ?, ?, 0, 0, 'sharpening')",
          `panel-${n}`,
          channelId,
          Number.MAX_SAFE_INTEGER,
        );
    });
    // The session started at 02:00 UTC on Jan 9.
    vi.setSystemTime(new Date("2030-01-09T05:00:00Z"));
    expect(await setModule("sharpening", true)).toBe("");
    const now = Date.now();
    const posts = await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql
        .exec<{ kind: string; active: number; next_attempt: number }>(
          "SELECT kind, active, next_attempt FROM posts ORDER BY id",
        )
        .toArray(),
    );
    expect(
      posts.filter((post) => post.kind === "session").map((p) => p.active),
    ).toEqual([0]);
    const panels = posts.filter((post) => post.kind === "panel");
    expect(panels.map((post) => post.next_attempt - now).sort()).toEqual([
      ...Array(10).fill(0),
      5000,
      5000,
    ]);
  });

  it("keeps a hollow request whose notice was dropped, and tells the person once it can be booked", async () => {
    discord();
    const stock = (ids: string[]) =>
      workshop().mutate(admin, guildId, {
        action: "inventory",
        requestId: crypto.randomUUID(),
        ids,
      });
    const requests = () =>
      runInDurableObject(
        workshop(),
        (_, state) =>
          state.storage.sql
            .exec<{ n: number }>("SELECT COUNT(*) AS n FROM requests")
            .one().n,
      );
    await stock(["radius-1_2"]);
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        "INSERT INTO requests (user_id, hollow_id, note, created_at) VALUES (?, 'fire-3_8', '', 5)",
        userId,
      ),
    );
    await stock(["fire-3_8"]);
    expect((await notices()).map((notice) => notice.id)).toEqual([
      `request:fire-3_8:${userId}:5`,
    ]);
    // Out of stock again before the notice went: dropped, and the request waits.
    await stock(["radius-1_2"]);
    calls.length = 0;
    await alarm();
    expect(text(dms())).not.toContain("Hollow available");
    expect(await notices()).toEqual([]);
    expect(await requests()).toBe(1);
    await stock(["fire-3_8"]);
    await alarm();
    expect(text(dms())).toContain("Hollow available");
    expect(await requests()).toBe(0);
  });
});

// Every team write: the actions teamMutation dispatches, and the discipline, rule and player tables.
const raw = import.meta.glob<string>(
  "../src/{workshop.ts,team/discipline.ts,team/players.ts,team/rules/actions.ts}",
  { query: "?raw", import: "default", eager: true },
);
function teamWrites(): string[] {
  const workshopText = raw["../src/workshop.ts"] ?? "";
  const start = workshopText.indexOf("private async teamMutation(");
  const body = workshopText.slice(
    start,
    workshopText.indexOf("\n  }\n", start),
  );
  const listed = (path: string, name: RegExp) =>
    [...(name.exec(raw[path] ?? "")?.[1] ?? "").matchAll(/"([a-z-]+)"/g)].map(
      (match) => match[1] as string,
    );
  return [
    ...new Set([
      ...[...body.matchAll(/\baction === "([a-z-]+)"/g)].map(
        (m) => m[1] as string,
      ),
      ...listed("../src/team/discipline.ts", /const ACTIONS = \[([^\]]*)\]/),
      ...listed(
        "../src/team/players.ts",
        /const PLAYER_ACTIONS = \[([^\]]*)\]/,
      ),
      ...listed("../src/team/rules/actions.ts", /= \[([^\]]*)\]/),
    ]),
  ];
}

describe("the web dashboard", () => {
  // The web Settings and equipment sections render from this list, so they follow the module state.
  it("lists the enabled modules after every switch", async () => {
    const listed = async () =>
      (await workshop().dashboard(admin)).enabledModules;
    expect(await listed()).toEqual(["team", "sharpening", "stick-puck"]);
    expect(await setModule("sharpening", false)).toBe("");
    expect(await listed()).toEqual(["team", "stick-puck"]);
    expect(await setModule("team", false)).toBe("");
    expect(await listed()).toEqual(["stick-puck"]);
    expect(await setModule("sharpening", true)).toBe("");
    expect(await listed()).toEqual(["sharpening", "stick-puck"]);
  });
});

describe("Team management off", () => {
  it("refuses every team write, a suspension included, for an administrator", async () => {
    const writes = teamWrites();
    expect(writes).toContain("susp-add");
    expect(writes).toContain("game-add");
    expect(writes.length).toBeGreaterThan(20);
    expect(await setModule("team", false)).toBe("");
    for (const action of writes)
      expect(
        await workshop().submitTeam(admin, {
          requestId: crypto.randomUUID(),
          action,
          teamId: "t1",
          personId: "p1",
        }),
      ).toMatchObject({ error: expect.stringContaining(TEAMS_OFF) });
    for (const action of ["positions-save", "team-save", "team-rank-set"])
      expect(
        await workshop().submitProfile(admin, {
          requestId: crypto.randomUUID(),
          action,
        }),
      ).toMatchObject({ error: expect.stringContaining(TEAMS_OFF) });
  });
});

// Offer DMs wait in the queue while either module is off. Each guard is tested alone:
// the wake-up the alarm is set for, and the delivery itself when the alarm fires anyway.
describe("queued offer notices", () => {
  const offerId = "offer:hold-test";
  const alarmAt = () =>
    runInDurableObject(workshop(), (_, state) => state.storage.getAlarm());
  it("go out while both modules are on", async () => {
    await enqueue(offerId, "team");
    discord();
    await alarm();
    expect(text(dms())).toContain(offerId);
  });
  it.each([
    ["sharpening", "Sharpening"],
    ["team", "Team management"],
  ])("set no alarm while %s is off", async (module) => {
    expect(await setModule(module, false)).toBe("");
    await enqueue(offerId, "team");
    expect(await alarmAt()).toBeNull();
  });
  it.each([
    ["sharpening", "Sharpening"],
    ["team", "Team management"],
  ])(
    "are not delivered by an alarm that fires while %s is off",
    async (module) => {
      expect(await setModule(module, false)).toBe("");
      await enqueue(offerId, "team");
      await runInDurableObject(workshop(), (_, state) =>
        state.storage.setAlarm(Date.now()),
      );
      discord();
      await alarm();
      expect(dms()).toEqual([]);
      expect((await notices()).map((notice) => notice.id)).toContain(offerId);
    },
  );
});

describe("held notices and a restart", () => {
  it("sends the rest exactly once when the object restarts between passes", async () => {
    expect(await setModule("sharpening", false)).toBe("");
    const ids = Array.from({ length: 23 }, (_, n) => `done:r${n}:${userId}`);
    for (const id of ids) await enqueue(id);
    expect(await setModule("sharpening", true)).toBe("");
    discord();
    const due = () =>
      runInDurableObject(workshop(), (_, state) =>
        state.storage.sql.exec("UPDATE notices SET next_attempt = 0"),
      );
    await due();
    await alarm();
    const first = (await notices()).length;
    expect(first).toBeLessThan(ids.length);
    await evictDurableObject(workshop());
    for (let pass = 0; pass < 5 && (await notices()).length; pass++) {
      await due();
      await alarm();
      await evictDurableObject(workshop());
    }
    expect(await notices()).toEqual([]);
    const sent = dms().map((call) => String(call.body.content));
    expect([...sent].sort()).toEqual([...ids].sort());
  });
});

// A DM offer's Reserve is a booking: refused while Sharpening is off.
describe("direct messages", () => {
  beforeEach(() => workshop().bootstrap(guildId));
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
