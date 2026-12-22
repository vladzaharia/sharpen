import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ABSENCE_GRACE_MS } from "../src/core/platform";
import { TeamLogos, teamLogoPrefix } from "../src/core/team-logos";
import { guildId, interaction, workshop } from "./helpers";
import { outbound } from "./setup";

const alarmAt = () =>
  runInDurableObject(workshop(), (_, state) => state.storage.getAlarm());
const flag = (key: string) =>
  runInDurableObject(workshop(), (_, state) => state.storage.kv.get(key));
const put = (key: string, value: unknown) =>
  runInDurableObject(workshop(), (_, state) => {
    state.storage.kv.put(key, value);
  });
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
    expect(await alarmAt()).toBeNull();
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
    expect(await alarmAt()).toBeNull();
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
