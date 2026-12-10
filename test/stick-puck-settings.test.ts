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
import type { Core } from "../src/core/module";
import { setModule } from "../src/core/module-registry";
import type { Message, ModalComponent } from "../src/protocol";
import { DEFAULT_SETTINGS } from "../src/settings";
import { stickPuckModule } from "../src/stick-puck/module";
import { SEATTLE } from "../src/stick-puck/packs";
import { saveSpSettings, spSettings } from "../src/stick-puck/settings";
import { stickPuckTick } from "../src/stick-puck/tick";
import type { Session } from "../src/stick-puck/types";
import { expectRich } from "./discord-expect";
import {
  admin,
  channelId,
  due,
  guildId,
  interaction,
  nextId,
  verifyStored,
  workshop,
} from "./helpers";
import { expectLogs, outbound } from "./setup";
import { arenaWeek } from "./stick-puck-fixtures";
import { swapModule } from "./team-stub";

/** The channel the form is submitted in: no channel check is needed. */
const CHANNEL = channelId;
const ELSEWHERE = "100000000000000777";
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
beforeEach(() => {
  vi.setSystemTime(new Date("2026-12-10T20:00:00Z"));
});

const as = (permissions: string, overrides = {}) => {
  const result = interaction(overrides);
  if (result.member) result.member.permissions = permissions;
  return result;
};
const press = (custom_id: string, permissions = "32") =>
  as(permissions, { type: 3, data: { custom_id } });
const field = (custom_id: string, values: string[]): ModalComponent => ({
  type: 18,
  component: { type: 3, custom_id, values },
});
const submit = (
  fields: Partial<Record<"area" | "channel" | "day" | "hour", string>> = {},
  permissions = "32",
  id = nextId(),
) => {
  const all = {
    area: "seattle",
    channel: CHANNEL,
    day: "7",
    hour: "18",
    ...fields,
  };
  return as(permissions, {
    id,
    type: 5,
    data: {
      custom_id: "sharpen:settings-submit:stick-puck",
      components: Object.entries(all).map(([key, value]) =>
        field(key, [value]),
      ),
    },
  });
};
const handled = async (input: ReturnType<typeof interaction>) =>
  (await workshop().handle(input)) as unknown as {
    type: number;
    data: Message & { title?: string; custom_id?: string };
  };
const words = (value: unknown) => JSON.stringify(value).replace(/\\n/g, "\n");
const stored = () =>
  runInDurableObject(workshop(), (_instance, state) =>
    spSettings(state.storage.sql),
  );
const configure = async () => {
  await runInDurableObject(workshop(), (_instance, state) =>
    saveSpSettings(
      state.storage.sql,
      { area: "seattle", channelId: CHANNEL },
      admin.id,
      Date.now(),
    ),
  );
  await verifyStored();
};

describe("the Stick and Puck settings section", () => {
  it("is a button on the settings card", async () => {
    const open = await handled(
      as("32", { data: { name: "sharpen-settings" } }),
    );
    expect(words(open)).toContain('"label":"Stick and Puck"');
    expect(words(open)).toContain("sharpen:settings:stick-puck");
    expectRich(open.data);
  });

  it("shows Missing for an area and a channel that are not set", async () => {
    const card = await handled(press("sharpen:settings:stick-puck"));
    expect(card.type).toBe(7);
    expectRich(card.data);
    expect(words(card)).toContain("Area · Missing");
    expect(words(card)).toContain("Channel · Missing");
  });

  it("shows what the server receives once set", async () => {
    await configure();
    const card = await handled(press("sharpen:settings:stick-puck"));
    expectRich(card.data);
    expect(words(card)).toContain("Area · Seattle");
    expect(words(card)).toContain(`Posts Sunday at 6 PM in <#${CHANNEL}>`);
    expect(words(card)).not.toContain("Missing");
  });

  it("opens a four-field form with the current values", async () => {
    await configure();
    const form = await handled(press("sharpen:settings:stick-puck:edit"));
    expect(form.type).toBe(9);
    expect(form.data.custom_id).toBe("sharpen:settings-submit:stick-puck");
    const text = words(form);
    for (const id of ["area", "channel", "day", "hour"])
      expect(text).toContain(`"custom_id":"${id}"`);
    expect(text).toContain(CHANNEL);
    expect(text).toContain('"value":"seattle","default":true');
    expect(text).toContain('"value":"7","default":true');
    expect(text).toContain('"value":"18","default":true');
  });

  it("answers a save in place and keeps the choices", async () => {
    const saved = await handled(submit({ day: "5", hour: "20" }));
    expect(saved.type).toBe(7);
    expect(words(saved)).toContain(`Posts Friday at 8 PM in <#${CHANNEL}>`);
    expect(await stored()).toMatchObject({
      area: "seattle",
      channelId: CHANNEL,
      postDay: 5,
      postHour: 20,
    });
  });

  it("refuses everyone who cannot change the server's settings", async () => {
    const refused = await handled(submit({}, "0"));
    expect(words(refused)).toContain(
      "Only server managers can change settings",
    );
    expect(await stored()).toMatchObject({ area: null, channelId: null });
    const card = await handled(press("sharpen:settings:stick-puck", "0"));
    expect(words(card)).toContain("Only server managers can change settings");
    const form = await handled(press("sharpen:settings:stick-puck:edit", "0"));
    expect(form.type).not.toBe(9);
  });

  it("refuses an hour outside 6 AM to 11 PM and an unknown area", async () => {
    for (const bad of [{ hour: "5" }, { hour: "24" }, { area: "nowhere" }]) {
      const refused = await handled(submit(bad));
      expect(refused.type).not.toBe(7);
      expect(await stored()).toMatchObject({ area: null, channelId: null });
    }
  });

  it("still opens and saves while the module is off", async () => {
    await runInDurableObject(workshop(), (_instance, state) =>
      setModule(state.storage, "stick-puck", false, "test", 0),
    );
    const card = await handled(press("sharpen:settings:stick-puck"));
    expect(card.type).toBe(7);
    expect(words(card)).toContain("Area · Missing");
    const saved = await handled(submit());
    expect(saved.type).toBe(7);
    expect(await stored()).toMatchObject({ area: "seattle" });
  });

  it("saves once when Discord delivers a submit twice", async () => {
    const id = nextId();
    await handled(submit({ hour: "18" }, "32", id));
    await handled(submit({ hour: "20" }, "32", id));
    expect((await stored()).postHour).toBe(18);
  });

  it("posts the current week at once when saved mid-week", async () => {
    const calls: string[] = [];
    outbound.mockImplementation(async (url, init) => {
      calls.push(`${init?.method} ${url}`);
      return Response.json({ id: nextId() });
    });
    const saved = await handled(submit());
    expect(saved.type).toBe(7);
    for (let i = 0; i < 3; i++) {
      await runInDurableObject(workshop(), (_instance, state) =>
        state.storage.setAlarm(Date.now()),
      );
      await runDurableObjectAlarm(workshop());
    }
    const posts = calls.filter(
      (call) => call.startsWith("POST") && call.includes(CHANNEL),
    );
    expect(posts).toHaveLength(7);
  });
});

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
const sql = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_instance, state) => run(state.storage.sql));
const posted = (url: string) => url.includes(`/channels/${CHANNEL}/messages`);

describe("the channel a form names", () => {
  const reply = () =>
    outbound.mock.calls.find(([url]) => String(url).includes("/webhooks/"));

  it("is refused when the bot cannot see it", async () => {
    outbound.mockImplementation(async (url) =>
      String(url).includes("/webhooks/")
        ? Response.json({ id: nextId() })
        : new Response("{}", { status: 403 }),
    );
    await handled(submit({ channel: ELSEWHERE }));
    await due();
    await runDurableObjectAlarm(workshop());
    expect(String(reply()?.[1]?.body)).toContain(
      "Choose a text channel in this server",
    );
    expect(await stored()).toMatchObject({ area: null, channelId: null });
  });

  it("is refused in another server or when it is not a text channel", async () => {
    for (const body of [
      { id: ELSEWHERE, guild_id: nextId(), type: 0 },
      { id: ELSEWHERE, guild_id: guildId, type: 2 },
    ]) {
      outbound.mockReset();
      outbound.mockImplementation(async (url, init) =>
        init?.method === "GET" && String(url).endsWith(`/channels/${ELSEWHERE}`)
          ? Response.json(body)
          : Response.json({ id: nextId() }),
      );
      await handled(submit({ channel: ELSEWHERE }, "32", nextId()));
      await due();
      await runDurableObjectAlarm(workshop());
      expect(String(reply()?.[1]?.body)).toContain("Choose a text channel in");
      expect(await stored()).toMatchObject({ channelId: null });
    }
  });

  it("is saved once the bot has checked it", async () => {
    outbound.mockImplementation(async (url, init) =>
      init?.method === "GET" && String(url).endsWith(`/channels/${ELSEWHERE}`)
        ? Response.json({ id: ELSEWHERE, guild_id: guildId, type: 0 })
        : Response.json({ id: nextId() }),
    );
    await handled(submit({ channel: ELSEWHERE }));
    expect(await stored()).toMatchObject({ channelId: null });
    await due();
    await runDurableObjectAlarm(workshop());
    expect(await stored()).toMatchObject({ channelId: ELSEWHERE });
  });
});

describe("the section's lines", () => {
  const card = async () =>
    words(await handled(press("sharpen:settings:stick-puck")));
  const save = async (patch: Parameters<typeof saveSpSettings>[1]) => {
    await sql((db) => saveSpSettings(db, patch, admin.id, Date.now()));
    await verifyStored();
  };

  it("shows only what is set when one of area and channel is missing", async () => {
    await save({ channelId: CHANNEL });
    let text = await card();
    expect(text).toContain("Area · Missing");
    expect(text).toContain(`Channel · <#${CHANNEL}>`);
    expect(text).not.toContain("Posts ");
    await sql((db) => db.exec("DELETE FROM sp_settings"));
    await save({ area: "seattle" });
    text = await card();
    expect(text).toContain("Area · Seattle");
    expect(text).toContain("Channel · Missing");
    expect(text).not.toContain("Posts ");
  });

  const announce = async () => {
    await sql((db) => db.exec("DELETE FROM sp_settings"));
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.kv.put("settings", {
        ...DEFAULT_SETTINGS,
        announcementsChannelId: ELSEWHERE,
      }),
    );
    await verifyStored();
  };

  it("names the Announcements channel the posts go to when Stick and Puck has none", async () => {
    await announce();
    await save({ area: "seattle" });
    const text = await card();
    expect(text).toContain(`Posts Sunday at 6 PM in <#${ELSEWHERE}>`);
    expect(text).not.toContain("Missing");
  });

  it("shows Channel · Missing when no channel resolves", async () => {
    await save({ area: "seattle" });
    const text = await card();
    expect(text).toContain("Channel · Missing");
    expect(text).not.toContain("Posts ");
  });

  it("names the fallback channel of a post that gave up", async () => {
    await announce();
    await save({ area: "seattle" });
    await sql((db) =>
      db.exec(
        `INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject, active, last_error)
         VALUES ('sp-fallback', 'stick-puck', '${ELSEWHERE}', 0, 0, 0, 'stick-puck', '2026-12-07', 0, 'Discord denied access to the channel.')`,
      ),
    );
    const text = await card();
    expect(text).toContain(`Couldn’t post in <#${ELSEWHERE}>`);
    expect(text).not.toContain("Posts Sunday");
  });

  it("says where it posts, before and after the first post, and never that it posted", async () => {
    discord();
    await configure();
    expect(await card()).toContain(`Posts Sunday at 6 PM in <#${CHANNEL}>`);
    await handled(submit());
    await pass();
    const after = await card();
    expect(after).toContain(`Posts Sunday at 6 PM in <#${CHANNEL}>`);
    expect(after).not.toContain("Posted this week");
  });

  it("names the channel of a week's post that gave up in place of the Posts line, until one does, and ignores last week", async () => {
    expectLogs("post_unavailable");
    discord(403);
    await handled(submit());
    await pass();
    const failed = await card();
    expect(failed).toContain(`Couldn’t post in <#${CHANNEL}>`);
    expect(failed).not.toContain("Posts Sunday");
    expect(failed).not.toMatch(/Repost|Announcement|denied|Posted this week/);
    discord();
    await handled(submit());
    await pass();
    const fixed = await card();
    expect(fixed).not.toContain("Couldn’t post");
    expect(fixed).toContain(`Posts Sunday at 6 PM in <#${CHANNEL}>`);
    await sql((db) =>
      db.exec(
        "UPDATE posts SET active = 0, last_error = 'Discord denied access to the channel.' WHERE id = (SELECT id FROM posts WHERE module = 'stick-puck' LIMIT 1)",
      ),
    );
    expect(await card()).toContain("Couldn’t post");
    await sql((db) =>
      db.exec(
        "UPDATE posts SET subject = '2026-11-30' WHERE last_error IS NOT NULL",
      ),
    );
    expect(await card()).not.toContain("Couldn’t post");
  });

  it("shows no warning while an error is still being retried", async () => {
    discord();
    await handled(submit());
    await pass();
    await sql((db) =>
      db.exec(
        "UPDATE posts SET last_error = 'Discord kept failing. Repost to try again.' WHERE module = 'stick-puck'",
      ),
    );
    const text = await card();
    expect(text).not.toContain("Couldn’t post");
    expect(text).toContain(`Posts Sunday at 6 PM in <#${CHANNEL}>`);
  });

  it("posts a new message after a moderator deleted the old one and the settings are saved", async () => {
    expectLogs("post_unavailable");
    discord();
    await handled(submit());
    await pass();
    const ids = () =>
      sql((db) =>
        db
          .exec<{ id: string; message_id: string | null }>(
            "SELECT id, message_id FROM posts WHERE module = 'stick-puck' ORDER BY id",
          )
          .toArray(),
      );
    const before = await ids();
    expect(before.every((r) => r.message_id)).toBe(true);
    // The next edit finds the message gone.
    outbound.mockImplementation(async (url, init) => {
      calls.push({ method: String(init?.method), url: String(url) });
      return init?.method === "PATCH"
        ? new Response("{}", { status: 404 })
        : init?.method === "DELETE"
          ? new Response(null, { status: 204 })
          : Response.json({ id: nextId() });
    });
    await sql((db) =>
      db.exec(
        "UPDATE posts SET revision = revision + 1 WHERE module = 'stick-puck'",
      ),
    );
    await pass();
    expect(await card()).toContain(`Couldn’t post in <#${CHANNEL}>`);
    // A post that gave up keeps its message until it is re-armed; nothing deletes it.
    expect((await ids()).map((r) => r.message_id)).toEqual(
      before.map((r) => r.message_id),
    );
    expect(calls.filter((c) => c.method === "DELETE")).toHaveLength(0);
    discord();
    await handled(submit());
    await pass();
    const after = await ids();
    expect(after.every((r) => r.message_id)).toBe(true);
    expect(after.map((r) => r.message_id)).not.toEqual(
      before.map((r) => r.message_id),
    );
    expect(
      calls.filter((c) => c.method === "POST" && posted(c.url)),
    ).toHaveLength(7);
    expect(await card()).not.toContain("Couldn’t post");
  });

  it("posts a week a refusal had stopped after the same channel is saved again, and not before", async () => {
    expectLogs("post_unavailable");
    discord(403);
    await handled(submit());
    await pass();
    const attempts = calls.filter((c) => c.method === "POST" && posted(c.url));
    expect(attempts).toHaveLength(7);
    await pass(3);
    expect(
      calls.filter((c) => c.method === "POST" && posted(c.url)),
    ).toHaveLength(7);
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
    await handled(submit());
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
});

describe("a save and the clock", () => {
  it("arms the alarm for the posts it creates", async () => {
    discord();
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.deleteAlarm(),
    );
    await handled(submit());
    const alarm = await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.getAlarm(),
    );
    expect(alarm).not.toBeNull();
    expect(alarm as number).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it("posts at the post time in a server zone that is not the pack's", async () => {
    discord();
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.kv.put("settings", {
        ...DEFAULT_SETTINGS,
        timeZone: "America/New_York",
      }),
    );
    await configure();
    expect(
      words(await handled(press("sharpen:settings:stick-puck:edit"))),
    ).toContain("Post time (Eastern)");
    // Sunday 6 PM in New York is 23:00 UTC; the week starts Monday in Seattle.
    vi.setSystemTime(new Date("2026-12-13T22:59:00Z"));
    await pass(2);
    const early = calls.filter(
      (c) => c.method === "POST" && posted(c.url),
    ).length;
    expect(early).toBe(7);
    calls.length = 0;
    vi.setSystemTime(new Date("2026-12-13T23:00:00Z"));
    await pass(2);
    expect(
      calls.filter((c) => c.method === "POST" && posted(c.url)),
    ).toHaveLength(7);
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
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql.exec(
        "INSERT INTO sp_weeks (pack_id, week_start, snapshot, version, fetched_at) VALUES ('seattle', '2026-12-14', ?, 'huge', 0)",
        JSON.stringify(snapshot),
      ),
    );
    expect((await handled(submit())).type).toBe(7);
    const rows = await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql
        .exec<{ id: string }>(
          "SELECT id FROM posts WHERE module = 'stick-puck' AND subject = '2026-12-14'",
        )
        .toArray(),
    );
    expect(rows.map((r) => r.id)).not.toContain("sp:2026-12-14:snoking-renton");
    expect(rows).toHaveLength(6);
  });
});
