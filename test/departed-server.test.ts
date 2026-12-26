import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ABSENCE_GRACE_MS } from "../src/core/platform";
import { TeamLogos, teamLogoPrefix } from "../src/core/team-logos";
import { DELETE_AFTER_MS } from "../src/server-deletion";
import { Workshop } from "../src/workshop";
import { guildId, interaction, namespace, workshop } from "./helpers";
import { expectLogs, outbound } from "./setup";

const alarmAt = () =>
  runInDurableObject(workshop(), (_, state) => state.storage.getAlarm());
const flag = (key: string) =>
  runInDurableObject(workshop(), (_, state) => state.storage.kv.get(key));
const put = (key: string, value: unknown) =>
  runInDurableObject(workshop(), (_, state) => {
    state.storage.kv.put(key, value);
  });
/** All that is left to do: the day before its records are due. */
const firstQuestion = async () =>
  Number(await flag("absent-since")) + DELETE_AFTER_MS - 86_400_000;
/** The bot left long enough ago; the next alarm sees it. */
async function leave(ago = ABSENCE_GRACE_MS + 1000) {
  await workshop().forgetServer();
  await put("absent-since", Date.now() - ago);
}

let calls: string[];
let emojis: { id: string; name: string }[];
beforeEach(async () => {
  calls = [];
  emojis = [];
  let next = 100000000000000700n;
  outbound.mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push(`${method} ${url}`);
    const one = /\/applications\/\d+\/emojis\/(\d+)$/.exec(url)?.[1];
    if (one && method === "DELETE") {
      emojis = emojis.filter((emoji) => emoji.id !== one);
      return new Response(null, { status: 204 });
    }
    if (url.endsWith("/emojis") && method === "GET")
      return Response.json({ items: emojis });
    if (url.endsWith("/emojis")) {
      const emoji = {
        id: String(next++),
        name: JSON.parse(String(init?.body)).name as string,
      };
      emojis.push(emoji);
      return Response.json(emoji);
    }
    if (url.includes("/members")) return Response.json([]);
    return Response.json([]);
  });
  await workshop().bootstrap(guildId, { name: "Club" });
});

describe("a server the bot has left", () => {
  it("keeps working through the grace period", async () => {
    await leave(0);
    await runDurableObjectAlarm(workshop());
    expect(calls.some((call) => call.includes("/members"))).toBe(true);
  });

  it("stops its work and resumes when the bot returns", async () => {
    await leave();
    await runDurableObjectAlarm(workshop());
    expect(calls.filter((call) => call.includes("/members"))).toEqual([]);
    expect(await alarmAt()).toBe(await firstQuestion());
    expect(await flag("member-sync")).toBeDefined();
    await workshop().bootstrap(guildId, { name: "Club" });
    expect(await flag("absent-since")).toBeUndefined();
    expect(await alarmAt()).not.toBeNull();
  });

  it("stays paused when it returns paused, and only a listing brings it back", async () => {
    await put("suspended", Date.now());
    await leave();
    await workshop().bootstrap(guildId);
    expect(await flag("absent-since")).toBeDefined();
    await workshop().bootstrap(guildId, { name: "Club" });
    expect(await flag("suspended")).toBeDefined();
  });

  it("resumes on a command, without waiting for the next listing", async () => {
    await leave();
    await runDurableObjectAlarm(workshop());
    expect(await alarmAt()).toBe(await firstQuestion());
    await workshop().handle(interaction({ data: { name: "sharpen" } }));
    expect(await flag("absent-since")).toBeUndefined();
    expect(await alarmAt()).not.toBeNull();
  });

  it("gives back logo emojis that no team row names", async () => {
    emojis = [
      {
        id: "100000000000000600",
        name: `${await teamLogoPrefix(guildId)}owls_00000000`,
      },
    ];
    await leave();
    await runDurableObjectAlarm(workshop());
    expect(emojis).toEqual([]);
  });

  it("gives its logo emojis back and makes them again", async () => {
    const teamId = crypto.randomUUID();
    const prefix = await teamLogoPrefix(guildId);
    emojis = [
      { id: "100000000000000600", name: `${prefix}owls_00000000` },
      { id: "100000000000000601", name: "another_servers" },
    ];
    await runInDurableObject(workshop(), (_, state) => {
      const logos = new TeamLogos(state.storage.sql);
      state.storage.sql.exec(
        "INSERT INTO teams (id, name, logo_source, upload_image, logo_emoji_id, logo_emoji_name) VALUES (?, 'Owls', 'upload', 'hash', ?, ?)",
        teamId,
        "100000000000000600",
        `${prefix}owls_00000000`,
      );
      logos.store(
        "hash",
        Uint8Array.of(0x89, 0x50, 0x4e, 0x47).buffer,
        "image/png",
        Date.now(),
      );
    });
    await leave();
    await runDurableObjectAlarm(workshop());
    expect(emojis.map((emoji) => emoji.name)).toEqual(["another_servers"]);
    const stored = () =>
      runInDurableObject(workshop(), (_, state) =>
        new TeamLogos(state.storage.sql).state(teamId),
      );
    expect((await stored())?.upload).toBe("hash");

    vi.setSystemTime(Date.now() + 61_000);
    await workshop().bootstrap(guildId, { name: "Club" });
    await runDurableObjectAlarm(workshop());
    const made = emojis.find((emoji) => emoji.name.startsWith(prefix));
    expect(made).toBeDefined();
    expect((await stored())?.emojiId).toBe(made?.id);
  });
});

describe("the directory and a server the bot has left", () => {
  const other = "100000000000000012";
  const directory = () => namespace().getByName("member-directory");
  let listed: string[];
  /** One whole pass over the servers Discord lists. */
  async function pass() {
    await directory().bootstrapGuildDirectory();
    await runInDurableObject(directory(), (_, state) => {
      state.storage.kv.put("guild-sync", { after: "", next: 0, error: null });
    });
    await runDurableObjectAlarm(directory());
  }
  beforeEach(async () => {
    const answer = outbound.getMockImplementation();
    outbound.mockImplementation(async (input, init) =>
      String(input).endsWith("/applications/@me")
        ? Response.json({ id: "100000000000000001" })
        : String(input).includes("/users/@me/guilds")
          ? Response.json(
              listed.map((id) => ({ id, name: "Club", icon: null })),
            )
          : (answer?.(input, init) ?? Response.json([])),
    );
    listed = [guildId, other];
    await pass();
    listed = [other];
    await pass();
  });

  it("pauses it again after a command reached it", async () => {
    await workshop().handle(interaction({ data: { name: "sharpen" } }));
    expect(await flag("absent-since")).toBeUndefined();
    await pass();
    expect(await flag("absent-since")).toBeDefined();
  });

  it("pauses one that was removed before it kept the time", async () => {
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.delete("absent-since");
    });
    await pass();
    expect(await flag("absent-since")).toBeDefined();
  });

  it("keeps the time it first heard", async () => {
    const first = await flag("absent-since");
    vi.setSystemTime(Date.now() + 60_000);
    await pass();
    expect(await flag("absent-since")).toBe(first);
  });

  it("finishes the pass when a server cannot be told, and tells it on the next", async () => {
    expectLogs("departed_server_not_told");
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.delete("absent-since");
    });
    const spy = vi
      .spyOn(Workshop.prototype, "forgetServer")
      .mockRejectedValue(new Error("Unreachable"));
    await pass();
    spy.mockRestore();
    expect(
      await runInDurableObject(directory(), (_, state) =>
        state.storage.kv.get<{ error: string | null }>("guild-sync"),
      ),
    ).toMatchObject({ error: null });
    expect(await flag("absent-since")).toBeUndefined();
    await pass();
    expect(await flag("absent-since")).toBeDefined();
  });

  it("resumes it as soon as it is listed again", async () => {
    listed = [guildId, other];
    await pass();
    expect(await flag("absent-since")).toBeUndefined();
  });
});
