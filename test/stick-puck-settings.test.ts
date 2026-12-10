import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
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
  MODULE_OFF,
  SETTING_INVALID,
  SETTINGS_STALE,
  SLOT_CHANNEL_REFUSED,
} from "../src/copy";
import type { Core } from "../src/core/module";
import { setModule } from "../src/core/module-registry";
import { DEFAULT_SETTINGS } from "../src/settings";
import { stickPuckModule } from "../src/stick-puck/module";
import { SEATTLE } from "../src/stick-puck/packs";
import { saveSpSettings, spSettings } from "../src/stick-puck/settings";
import { stickPuckTick } from "../src/stick-puck/tick";
import type { Session } from "../src/stick-puck/types";
import {
  admin,
  channelId,
  guildId,
  nextId,
  verifyStored,
  workshop,
} from "./helpers";
import { expectLogs, outbound } from "./setup";
import { arenaWeek } from "./stick-puck-fixtures";
import { swapModule } from "./team-stub";

const CHANNEL = channelId;
const OTHER = "100000000000000777";
const RINKS = SEATTLE.rinks.map((r) => r.id);

/** The RinkFeed port, faked: every week has every rink loaded and no sessions. */
const rinks = {
  feed: () => ({
    week: async (from: string) => ({
      from,
      sessions: [],
      version: "v",
      rinks: RINKS.map((id) => ({
        id,
        fetchedAt: 1_700_000_000_000,
        stale: false,
      })),
    }),
  }),
};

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
    const alarm = await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.getAlarm(),
    );
    expect(alarm).not.toBeNull();
    expect(alarm as number).toBeLessThanOrEqual(Date.now() + 1000);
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
    const huge = Array.from({ length: 120 }, (_, i) => ({
      ...base,
      ref: `huge-${i}`,
    }));
    const snapshot = {
      from: "2026-12-14",
      sessions: [...sessions, ...huge],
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
