import {
  runDurableObjectAlarm,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { signCookie } from "../src/auth";
import {
  MODULE_OFF,
  SETTING_INVALID,
  SETTINGS_STALE,
  SLOT_CHANNEL_REFUSED,
} from "../src/copy";
import type { Core } from "../src/core/module";
import { setModule } from "../src/core/module-registry";
import { SECTION_STORES } from "../src/core/section-stores";
import { SECTIONS } from "../src/core/sections";
import { DEFAULT_SETTINGS } from "../src/settings";
import { stickPuckModule } from "../src/stick-puck/module";
import { SEATTLE } from "../src/stick-puck/packs/index";
import { saveSpSettings, spSettings } from "../src/stick-puck/settings";
import { stickPuckTick, stickPuckWake } from "../src/stick-puck/tick";
import type { Session } from "../src/stick-puck/types";
import {
  admin,
  channelId,
  guildId,
  nextId,
  sessionCookie,
  verifyStored,
  workshop,
} from "./helpers";
import { expectLogs, outbound } from "./setup";
import { arenaWeek, fakeRinks } from "./stick-puck-fixtures";
import { swapModule } from "./team-stub";

const CHANNEL = channelId;
const OTHER = "100000000000000777";
const RINKS = SEATTLE.rinks.map((r) => r.id);

/** The RinkFeed port, faked: every week has every rink loaded and no sessions. */
const pulled: { sessions: Session[] } = { sessions: [] };
const rinks = fakeRinks({
  week: async (from: string) => ({
    from,
    sessions: pulled.sessions,
    version: "v",
    rinks: RINKS.flatMap((id) =>
      (["stick-puck", "drop-in"] as const).map((kind) => ({
        id,
        kind,
        fetchedAt: 1_700_000_000_000,
        stale: false,
      })),
    ),
  }),
});

let restore = () => {};
beforeAll(() => {
  restore = swapModule({
    ...stickPuckModule,
    tick: (core: Core) => stickPuckTick({ ...core, rinks }),
  });
});
afterAll(() => restore());
beforeEach(async () => {
  vi.setSystemTime(new Date("2026-12-10T20:00:00Z"));
  await workshop().bootstrap(guildId);
});

/** A save of the Ice times section as the web sends it; the error and its field, or "". */
const save = async (
  values: Record<string, unknown>,
  options: {
    requestId?: string;
    base?: Record<string, unknown>;
    verified?: string[];
  } = {},
) => {
  const outcome = await workshop().submitSettings(
    admin,
    guildId,
    {
      action: "settings-section",
      requestId: options.requestId ?? crypto.randomUUID(),
      section: "ice-times",
      values,
      base: options.base,
    },
    options.verified ?? [CHANNEL, OTHER],
  );
  return "error" in outcome
    ? { error: outcome.error, field: outcome.field }
    : { error: "", field: undefined };
};
const FULL = { area: "seattle", channelId: CHANNEL, postDay: 7, postHour: 18 };
const stored = () =>
  runInDurableObject(workshop(), (_instance, state) =>
    spSettings(state.storage.sql),
  );
const sql = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_instance, state) => run(state.storage.sql));

type Call = { method: string; url: string };
const calls: Call[] = [];
/** Discord, faked: posts and edits answer `status`, everything else succeeds. */
function discord(status = 200) {
  calls.length = 0;
  outbound.mockImplementation(async (url, init) => {
    const call = { method: String(init?.method), url: String(url) };
    calls.push(call);
    if (
      call.method === "POST" &&
      call.url.includes("/messages") &&
      status !== 200
    )
      return new Response("{}", { status });
    return call.method === "DELETE"
      ? new Response(null, { status: 204 })
      : Response.json({ id: nextId() });
  });
}
const pass = async (times = 3) => {
  for (let i = 0; i < times; i++) {
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.setAlarm(Date.now()),
    );
    await runDurableObjectAlarm(workshop());
  }
};
const posted = (url: string, channel = CHANNEL) =>
  url.includes(`/channels/${channel}/messages`);
const posts = (channel = CHANNEL) =>
  calls.filter((c) => c.method === "POST" && posted(c.url, channel));

describe("the Ice times section's values", () => {
  it("stores each field and reads it back with the settings", async () => {
    expect(await save({ ...FULL, dropInChannelId: OTHER })).toEqual({
      error: "",
      field: undefined,
    });
    await save({ groups: ["drop-in:youth", "stick-puck:female"], postDay: 5 });
    expect(await stored()).toMatchObject({
      area: "seattle",
      channelId: CHANNEL,
      dropInChannelId: OTHER,
      postDay: 5,
      postHour: 18,
      // Kept in the settings' order, whatever order they were sent in.
      groups: ["stick-puck:female", "drop-in:youth"],
    });
    const read = await workshop().settingsRead(admin, guildId);
    expect("own" in read && read.own["ice-times"]).toMatchObject({
      area: "seattle",
      channelId: CHANNEL,
      postDay: 5,
      groups: ["stick-puck:female", "drop-in:youth"],
    });
  });

  it("offers this and next week's names and the stored ones, in words", async () => {
    const rows = RINKS.map((id) => ({ id, fetchedAt: 1, stale: false }));
    const base = arenaWeek("snoking-renton", 0).sessions[0] as Session;
    const named = (name: string, ref: string): Session => ({
      ...base,
      kind: "drop-in",
      ref,
      name,
      group: "named",
    });
    const week = (from: string, sessions: Session[]) =>
      sql((db) =>
        db.exec(
          "INSERT INTO sp_weeks (pack_id, week_start, snapshot, version, fetched_at) VALUES ('seattle', ?, ?, 'v', 0)",
          from,
          JSON.stringify({ from, sessions, version: "v", rinks: rows }),
        ),
      );
    await week("2026-12-07", [
      named("SKAHL beginner", "a"),
      named("MH's Chill", "b"),
    ]);
    await week("2026-12-14", [named("MH's  Chill", "c")]);
    await week("2026-12-21", [named("Later", "d")]);
    await save(FULL);
    const read = async () => {
      const answer = await workshop().settingsRead(admin, guildId);
      const own = "own" in answer ? answer.own["ice-times"] : undefined;
      const all = own?.groupChoices as { value: string; label: string }[];
      // Every label is words, never a key.
      for (const c of all) expect(c.label).not.toMatch(/:|^$/);
      return all.filter((c) => c.value.startsWith("drop-in:named:"));
    };
    expect(await read()).toEqual([
      { value: "drop-in:named:mh's chill", label: "Drop in · MH's Chill" },
      {
        value: "drop-in:named:skahl beginner",
        label: "Drop in · SKAHL beginner",
      },
    ]);
    // Offered names save; a name nobody offers is refused; the old single switch is not a choice.
    expect(await save({ groups: ["drop-in:named:skahl beginner"] })).toEqual({
      error: "",
      field: undefined,
    });
    for (const key of [
      "drop-in:named:later",
      "drop-in:named:",
      "drop-in:named",
    ])
      expect(await save({ groups: [key] })).toEqual({
        error: SETTING_INVALID,
        field: "groups",
      });
    expect((await stored()).groups).toEqual(["drop-in:named:skahl beginner"]);
    // A stored name that is no longer offered is still listed, and can be turned off.
    await sql((db) => db.exec("DELETE FROM sp_weeks"));
    expect(await read()).toEqual([
      {
        value: "drop-in:named:skahl beginner",
        label: "Drop in · SKAHL beginner",
      },
    ]);

    expect(await save({ groups: [] })).toEqual({ error: "", field: undefined });
    expect(await read()).toEqual([]);
  });

  it("pulls the current week once the area and a channel are saved, and then offers its names", async () => {
    const base = arenaWeek("snoking-renton", 0).sessions[0] as Session;
    pulled.sessions = [
      {
        ...base,
        kind: "drop-in",
        ref: "w",
        name: "MH's Chill",
        group: "named",
      },
    ];
    await save(FULL);
    const wake = await runInDurableObject(workshop(), (_instance, state) =>
      stickPuckWake({ storage: state.storage } as Core),
    );
    expect(wake.some((at) => at <= Date.now())).toBe(true);
    await pass(1);
    // The week is stored, so the early wake is gone and the next one is at the normal time.
    const later = await runInDurableObject(workshop(), (_instance, state) =>
      stickPuckWake({ storage: state.storage } as Core),
    );
    expect(later.some((at) => at <= Date.now())).toBe(false);
    const answer = await workshop().settingsRead(admin, guildId);
    const own = "own" in answer ? answer.own["ice-times"] : undefined;
    expect(
      ((own?.groupChoices ?? []) as { value: string }[]).map((c) => c.value),
    ).toContain("drop-in:named:mh's chill");
    pulled.sessions = [];
  });

  it("drops the old single named switch on read", async () => {
    await save(FULL);
    await sql((db) =>
      db.exec(
        "UPDATE sp_settings SET group_keys = ? WHERE id = 1",
        JSON.stringify(["drop-in:named", "drop-in:youth", "drop-in:named:x"]),
      ),
    );
    expect((await stored()).groups).toEqual([
      "drop-in:youth",
      "drop-in:named:x",
    ]);
  });

  it("stores at most fifty names of at most forty characters", async () => {
    const keys = Array.from({ length: 51 }, (_, i) => `drop-in:named:n${i}`);
    const refused = (groups: string[]) =>
      sql((db) => {
        try {
          saveSpSettings(db, { area: "seattle", groups } as never, admin.id, 1);
          return false;
        } catch {
          return true;
        }
      });
    expect(await refused(keys)).toBe(true);
    expect(await refused(keys.slice(1))).toBe(false);
    expect(await refused([`drop-in:named:${"x".repeat(41)}`])).toBe(true);
  });

  it("clears the area and the channels", async () => {
    await save({ ...FULL, dropInChannelId: OTHER });
    expect(
      await save({ area: "", channelId: null, dropInChannelId: "" }),
    ).toEqual({ error: "", field: undefined });
    expect(await stored()).toMatchObject({
      area: null,
      channelId: null,
      dropInChannelId: null,
    });
  });

  it.each([
    ["area", { area: "nowhere" }, SETTING_INVALID],
    ["area", { area: 5 }, SETTING_INVALID],
    ["channelId", { channelId: "general" }, SLOT_CHANNEL_REFUSED],
    ["dropInChannelId", { dropInChannelId: 12 }, SLOT_CHANNEL_REFUSED],
    ["groups", { groups: ["stick-puck:named"] }, SETTING_INVALID],
    ["groups", { groups: "drop-in:youth" }, SETTING_INVALID],
    ["groups", { groups: ["drop-in:youth", "drop-in:youth"] }, SETTING_INVALID],
    ["postDay", { postDay: 2 }, SETTING_INVALID],
    ["postDay", { postDay: "7" }, SETTING_INVALID],
    ["postHour", { postHour: 5 }, SETTING_INVALID],
    ["postHour", { postHour: 24 }, SETTING_INVALID],
    ["postHour", { postHour: 18.5 }, SETTING_INVALID],
  ])("refuses a bad %s and stores nothing", async (field, values, message) => {
    expect(await save(values)).toEqual({ error: message, field });
    expect(await stored()).toMatchObject({ area: null, channelId: null });
    expect((await stored()).groups).toEqual([]);
  });

  it("refuses a field the section does not have", async () => {
    expect((await save({ postMinute: 3 })).field).toBe("postMinute");
  });

  it("refuses a channel Discord has not confirmed to this server's checks", async () => {
    // Saved, but unconfirmed, it is not a channel the module posts in.
    await save({ ...FULL }, { verified: [] });
    discord();
    await pass();
    expect(posts()).toHaveLength(0);
  });

  it("is refused below an administrator", async () => {
    const manager = { ...admin, id: nextId(), permissions: "0", roles: [] };
    const outcome = await workshop().submitSettings(manager, guildId, {
      action: "settings-section",
      requestId: crypto.randomUUID(),
      section: "ice-times",
      values: { postHour: 20 },
    });
    expect("error" in outcome).toBe(true);
    expect((await stored()).postHour).toBe(18);
  });

  it("is refused while the module is off, and stores nothing", async () => {
    await runInDurableObject(workshop(), (_instance, state) =>
      setModule(state.storage, "stick-puck", false, "test", 0),
    );
    expect(await save(FULL)).toMatchObject({ error: MODULE_OFF["stick-puck"] });
    expect(await stored()).toMatchObject({ area: null, channelId: null });
  });

  it("saves once when the same request is delivered twice", async () => {
    const requestId = crypto.randomUUID();
    await save({ postHour: 18 }, { requestId });
    await save({ postHour: 20 }, { requestId });
    expect((await stored()).postHour).toBe(18);
    // A later save is not undone by the first request arriving again.
    await save({ postHour: 21 });
    await save({ postHour: 18 }, { requestId });
    expect((await stored()).postHour).toBe(21);
  });

  it("refuses a save based on values another editor has changed", async () => {
    await save({ postHour: 20 });
    expect(
      await save({ postHour: 22 }, { base: { postHour: 18 } }),
    ).toMatchObject({ error: SETTINGS_STALE, field: "postHour" });
    expect((await stored()).postHour).toBe(20);
    expect(await save({ postHour: 22 }, { base: { postHour: 20 } })).toEqual({
      error: "",
      field: undefined,
    });
    // The same groups in another order are not a change.
    await save({ groups: ["drop-in:youth", "stick-puck:female"] });
    expect(
      await save(
        { groups: ["stick-puck:female", "drop-in:youth"], postHour: 7 },
        { base: { groups: ["drop-in:youth", "stick-puck:female"] } },
      ),
    ).toEqual({ error: "", field: undefined });
  });
});

describe("what a save starts", () => {
  it("posts the current week at once when saved mid-week", async () => {
    discord();
    expect((await save(FULL)).error).toBe("");
    await pass();
    expect(posts()).toHaveLength(7);
  });

  it("arms the alarm for the posts it creates", async () => {
    discord();
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.deleteAlarm(),
    );
    await save(FULL);
    // The alarm the save armed, run as it stands: its posts are due and go out.
    let armed = 0;
    for (let i = 0; i < 3; i++)
      if (await runDurableObjectAlarm(workshop())) armed++;
    expect(armed).toBeGreaterThan(0);
    expect(posts().length).toBeGreaterThan(0);
  });

  it("posts nothing without a channel, even when Announcements is set", async () => {
    discord();
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.kv.put("settings", {
        ...DEFAULT_SETTINGS,
        announcementsChannelId: OTHER,
      }),
    );
    await verifyStored();
    await save({ area: "seattle" });
    await pass();
    expect(posts()).toHaveLength(0);
    expect(posts(OTHER)).toHaveLength(0);
  });

  it("retires a kind's messages when its channel is cleared", async () => {
    discord();
    await save({ ...FULL, dropInChannelId: OTHER });
    await pass();
    expect(posts(OTHER).length).toBeGreaterThan(0);
    const before = posts().length;
    await save({ dropInChannelId: null });
    await pass();
    expect(calls.filter((c) => c.method === "DELETE").length).toBeGreaterThan(
      0,
    );
    // The other kind keeps its messages.
    expect(posts()).toHaveLength(before);
    expect(
      await sql((db) =>
        db
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM posts WHERE module = 'stick-puck' AND channel_id = ? AND active = 1",
            OTHER,
          )
          .one(),
      ),
    ).toEqual({ n: 0 });
  });

  it.each([
    ["Stick and Puck", "channelId", null, CHANNEL, OTHER],
    ["Stick and Puck", "channelId", "", CHANNEL, OTHER],
    ["Drop in", "dropInChannelId", null, OTHER, CHANNEL],
    ["Drop in", "dropInChannelId", "", OTHER, CHANNEL],
  ])(
    "retires %s's messages when the page clears %s with %j",
    async (_kind, field, empty, cleared, kept) => {
      discord();
      await save({ ...FULL, dropInChannelId: OTHER });
      await pass();
      expect(posts(cleared).length).toBeGreaterThan(0);
      const active = (channel: string) =>
        sql(
          (db) =>
            db
              .exec<{ n: number }>(
                "SELECT COUNT(*) AS n FROM posts WHERE module = 'stick-puck' AND channel_id = ? AND active = 1",
                channel,
              )
              .one().n,
        );
      expect(await active(cleared)).toBeGreaterThan(0);
      const secret = "test-session-secret-at-least-32-characters";
      const csrf = "test-csrf-token";
      const adminRole = "100000000000000604";
      const who = nextId();
      outbound.mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes("/users/@me/guilds"))
          return Response.json([{ id: guildId, name: "First team" }]);
        if (url.endsWith(`/members/${who}`))
          return Response.json({
            roles: [adminRole],
            user: { username: "Someone" },
          });
        if (url.endsWith("/roles"))
          return Response.json([
            { id: guildId, name: "everyone", permissions: "0" },
            { id: adminRole, name: "Admins", permissions: "32" },
          ]);
        if (url.endsWith(`/guilds/${guildId}`))
          return Response.json({ owner_id: "100000000000000099" });
        throw new Error("Unexpected network request");
      });
      const response = await SELF.fetch(
        "https://sharpen.example/api/settings",
        {
          method: "POST",
          headers: {
            Cookie: sessionCookie(
              await signCookie(
                {
                  id: who,
                  name: "Someone",
                  csrf,
                  expires: Date.now() + 600000,
                },
                secret,
              ),
            ),
            "X-Sharpen-Guild": guildId,
            Origin: "https://sharpen.example",
            "X-CSRF-Token": csrf,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            requestId: crypto.randomUUID(),
            action: "settings-section",
            section: "ice-times",
            values: { [field]: empty },
          }),
        },
      );
      expect(await response.json()).toEqual({ saved: true });
      discord();
      await pass();
      expect(await active(cleared)).toBe(0);
      expect(await active(kept)).toBeGreaterThan(0);
    },
  );

  it("edits the posts without posting again when the groups change", async () => {
    discord();
    await save(FULL);
    await pass();
    const before = posts().length;
    expect(before).toBeGreaterThan(0);
    calls.length = 0;
    await save({ groups: ["stick-puck:female"] });
    await pass();
    expect(posts()).toHaveLength(0);
    expect(calls.filter((c) => c.method === "DELETE")).toHaveLength(0);
    await save({ groups: [] });
    await pass();
    expect(posts()).toHaveLength(0);
  });

  it("posts a week a refusal had stopped after the same channel is saved again, and not before", async () => {
    expectLogs("post_unavailable");
    discord(403);
    await save(FULL);
    await pass();
    expect(posts()).toHaveLength(7);
    await pass(3);
    expect(posts()).toHaveLength(7);
    expect(
      await sql((db) =>
        db
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM posts WHERE module = 'stick-puck' AND active = 0",
          )
          .one(),
      ),
    ).toEqual({ n: 7 });
    discord();
    await save({ postHour: 19 });
    await pass();
    const rows = await sql((db) =>
      db
        .exec<{ active: number; message_id: string | null }>(
          "SELECT active, message_id FROM posts WHERE module = 'stick-puck'",
        )
        .toArray(),
    );
    expect(rows).toHaveLength(7);
    expect(rows.every((r) => r.active === 1 && r.message_id)).toBe(true);
  });

  it("posts at the post time in a server zone that is not the pack's", async () => {
    discord();
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.kv.put("settings", {
        ...DEFAULT_SETTINGS,
        timeZone: "America/New_York",
      }),
    );
    await save(FULL);
    // Sunday 6 PM in New York is 23:00 UTC.
    vi.setSystemTime(new Date("2026-12-13T22:59:00Z"));
    await pass(2);
    expect(posts()).toHaveLength(7);
    calls.length = 0;
    vi.setSystemTime(new Date("2026-12-13T23:00:00Z"));
    await pass(2);
    expect(posts()).toHaveLength(7);
  });

  it("saves when one arena's week cannot be laid out, and posts the others", async () => {
    expectLogs("sp_arena_sync_failed");
    discord();
    vi.setSystemTime(new Date("2026-12-14T03:00:00Z"));
    const sessions = RINKS.flatMap((id) => arenaWeek(id, 0).sessions);
    const base = sessions.find((x) => x.rinkId === "snoking-renton") as Session;
    // A day can paginate, but a single surface label longer than a Discord message cannot.
    const oversized = {
      ...base,
      ref: "oversized-surface",
      surface: "A".repeat(4100),
    };
    const snapshot = {
      from: "2026-12-14",
      sessions: [...sessions, oversized],
      version: "huge",
      rinks: RINKS.map((id) => ({
        id,
        fetchedAt: 1_700_000_000_000,
        stale: false,
      })),
    };
    await sql((db) =>
      db.exec(
        "INSERT INTO sp_weeks (pack_id, week_start, snapshot, version, fetched_at) VALUES ('seattle', '2026-12-14', ?, 'huge', 0)",
        JSON.stringify(snapshot),
      ),
    );
    expect((await save(FULL)).error).toBe("");
    const rows = await sql((db) =>
      db
        .exec<{ id: string }>(
          "SELECT id FROM posts WHERE module = 'stick-puck' AND subject = '2026-12-14'",
        )
        .toArray(),
    );
    expect(rows.map((r) => r.id)).not.toContain("sp:2026-12-14:snoking-renton");
    expect(rows).toHaveLength(6);
  });

  it("keeps what the domain saver stores when called directly", async () => {
    await sql((db) =>
      saveSpSettings(db, { area: "seattle" }, admin.id, Date.now()),
    );
    expect((await stored()).area).toBe("seattle");
    await save({ area: null });
    expect((await stored()).area).toBeNull();
  });
});

describe("what the settings read says about Ice times", () => {
  const roles = {
    manager: "100000000000000943",
    sharpener: "100000000000000944",
    captain: "100000000000000945",
  };
  const person = (id: string, list: string[], permissions = "0") => ({
    id,
    name: "Person",
    roles: list,
    permissions,
  });
  const ice = async (
    who: Parameters<ReturnType<typeof workshop>["settingsRead"]>[0],
  ) => {
    const read = await workshop().settingsRead(who, guildId);
    return "own" in read ? read.own["ice-times"] : undefined;
  };
  const lines = () =>
    runInDurableObject(
      workshop(),
      async (instance) =>
        (await instance.settingsRead(admin, guildId)) as {
          own: Record<string, { receives?: string[] }>;
        },
    ).then((read) => read.own["ice-times"]?.receives);

  it("gives the values to an administrator and to nobody below", async () => {
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.kv.put("settings", {
        ...DEFAULT_SETTINGS,
        managerRoleIds: [roles.manager],
        operatorRoleId: roles.sharpener,
        captainRoleId: roles.captain,
      }),
    );
    await save(FULL);
    expect(await ice(admin)).toMatchObject({
      area: "seattle",
      channelId: CHANNEL,
      postTimeLabel: "Post time (Pacific)",
    });
    for (const who of [
      person("100000000000000401", [roles.manager]),
      person("100000000000000402", [roles.sharpener]),
      person("100000000000000403", [roles.captain]),
    ]) {
      // A Captain is refused the read altogether.
      const read = await runInDurableObject(workshop(), (instance) =>
        instance.settingsRead(who, guildId).catch(() => undefined),
      );
      expect(
        read && "own" in read ? read.own["ice-times"] : undefined,
      ).toBeUndefined();
    }
  });

  it("gives the dashboard answer the same values by rank", async () => {
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.kv.put("settings", {
        ...DEFAULT_SETTINGS,
        operatorRoleId: roles.sharpener,
      }),
    );
    await save(FULL);
    const read = (who: typeof admin) =>
      runInDurableObject(workshop(), async (instance) => {
        const answer = (await (who === admin
          ? instance.dashboard(who, guildId)
          : instance.sharpenerDashboard(who, guildId))) as {
          own?: Record<string, Record<string, unknown>>;
        };
        return answer.own?.["ice-times"];
      });
    expect(await read(admin)).toMatchObject({
      area: "seattle",
      channelId: CHANNEL,
      receives: [
        `Stick and Puck posts Sunday at 6 PM in <#${CHANNEL}>`,
        "Drop in · No channel",
      ],
      postTimeLabel: "Post time (Pacific)",
    });
    expect(
      await read(person("100000000000000402", [roles.sharpener])),
    ).toBeUndefined();
  });

  it("says what each kind will receive", async () => {
    // Nothing is set.
    expect(await lines()).toEqual(["Nothing posts without an area"]);
    // An area, and neither kind has a channel.
    await save({ area: "seattle" });
    expect(await lines()).toEqual([
      "Stick and Puck · No channel",
      "Drop in · No channel",
    ]);
    // Separate channels, with groups on.
    await save({
      ...FULL,
      dropInChannelId: OTHER,
      groups: ["stick-puck:female", "drop-in:45-plus"],
    });
    await sql((db) =>
      db.exec(
        "UPDATE sp_settings SET group_keys = json_object('keys', json_array('stick-puck:female', 'drop-in:45-plus', ?), 'names', json_object(?, ?)) WHERE id = 1",
        "drop-in:named:mh's chill",
        "mh's chill",
        "MH's Chill",
      ),
    );
    expect(await lines()).toEqual([
      `Stick and Puck posts Sunday at 6 PM in <#${CHANNEL}>`,
      "Stick and Puck also posts Female only",
      `Drop in posts Sunday at 6 PM in <#${OTHER}>`,
      "Drop in also posts 45 and over, MH's Chill",
    ]);
    // One channel for both.
    await save({ dropInChannelId: CHANNEL, groups: [] });
    expect(await lines()).toEqual([
      `Stick and Puck posts Sunday at 6 PM in <#${CHANNEL}>`,
      `Drop in posts Sunday at 6 PM in <#${CHANNEL}>`,
    ]);
    // One kind without a channel.
    await save({ dropInChannelId: null });
    expect(await lines()).toEqual([
      `Stick and Puck posts Sunday at 6 PM in <#${CHANNEL}>`,
      "Drop in · No channel",
    ]);
    // No area: nothing posts, whatever the channels.
    await save({ area: null });
    expect(await lines()).toEqual(["Nothing posts without an area"]);
  });

  it("replaces a kind's line when its week's post gave up", async () => {
    discord();
    await save({ ...FULL, dropInChannelId: OTHER });
    await pass();
    await sql((db) =>
      db.exec(
        "UPDATE posts SET active = 0, last_error = 'Discord denied access to the channel.' WHERE module = 'stick-puck' AND channel_id = ?",
        OTHER,
      ),
    );
    expect(await lines()).toEqual([
      `Stick and Puck posts Sunday at 6 PM in <#${CHANNEL}>`,
      `Drop in couldn’t post in <#${OTHER}>`,
    ]);
  });
});

describe("a section with values of its own", () => {
  it("has a store", () => {
    for (const section of SECTIONS)
      if (
        section.fields.some((f) => !f.path && f.kind !== "messages") &&
        !SECTION_STORES[section.id]
      )
        throw new Error(`${section.id} has no store`);
    expect(SECTION_STORES["ice-times"]).toBeDefined();
  });
});
