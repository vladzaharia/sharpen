import { runInDurableObject, SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { LEAGUE_NOT_OFFERED } from "../src/copy";
import {
  effectiveLogo,
  EMOJI_PLACES,
  LOGO_UPLOADS_PER_DAY,
  type LogoPorts,
  TEAM_LOGOS_PER_SERVER,
  teamLogoPrefix,
  uploadTeamLogo,
} from "../src/core/team-logos";
import type { Env } from "../src/env";
import type { Actor } from "../src/model";
import { storeImage } from "../src/team/league/images";
import { teamModule } from "../src/team/module";
import type { Workshop } from "../src/workshop";
import { admin, failure, guildId, userId, workshop } from "./helpers";
import { SCHEDULE_ONLY, withScheduleOnlySource } from "./schedule-only-source";
import { signedIn } from "./session";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

const png = (...tail: number[]) =>
  Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...tail]);
/** A league image with a real header (100 by 100): league bytes are checked before an upload. */
const leaguePng = (...tail: number[]) =>
  Uint8Array.from([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    0,
    0,
    0,
    13,
    0x49,
    0x48,
    0x44,
    0x52,
    0,
    0,
    0,
    100,
    0,
    0,
    0,
    100,
    8,
    6,
    0,
    0,
    0,
    ...tail,
  ]);
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const dataUrl = (bytes: Uint8Array) => `data:image/png;base64,${base64(bytes)}`;

/** A Discord that lists, creates and deletes application emojis and serves their images. */
async function discord() {
  vi.setSystemTime(Date.now() + 61_000);
  const items: { id: string; name: string }[] = [];
  const calls: string[] = [];
  let cdn = true;
  let next = 100000000000000500n;
  outbound.mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.endsWith(`/members/${userId}`))
      return Response.json({ roles: [], user: { username: "Skater" } });
    if (url.endsWith("/roles"))
      return Response.json([
        { id: guildId, name: "everyone", permissions: "32" },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    const cdnId = /cdn\.discordapp\.com\/emojis\/(\d+)\.png/.exec(url)?.[1];
    if (cdnId) {
      calls.push(`CDN ${cdnId}`);
      return cdn
        ? new Response(png(9, 9, 9))
        : new Response(null, { status: 404 });
    }
    const removed = /\/applications\/\d+\/emojis\/(\d+)$/.exec(url)?.[1];
    if (removed && method === "GET") {
      const item = items.find((candidate) => candidate.id === removed);
      return item ? Response.json(item) : new Response(null, { status: 404 });
    }
    if (removed && method === "DELETE") {
      calls.push(`DELETE ${removed}`);
      items.splice(
        items.findIndex((item) => item.id === removed),
        1,
      );
      return new Response(null, { status: 204 });
    }
    if (!url.endsWith("/emojis"))
      throw new Error(`Unexpected network request ${url}`);
    if (method === "GET") return Response.json({ items });
    const emoji = {
      id: String(next++),
      name: JSON.parse(String(init?.body)).name as string,
    };
    calls.push(`POST ${emoji.id}`);
    items.push(emoji);
    return Response.json(emoji);
  });
  const session = await signedIn({ id: userId, name: "Skater" });
  const headers = {
    Cookie: session.cookie,
    Origin: "https://sharpen.example",
    "Content-Type": "application/json",
    "X-CSRF-Token": session.csrf,
  };
  const post = (path: string, body: Record<string, unknown>) =>
    SELF.fetch(`https://sharpen.example${path}?guild=${guildId}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  return {
    items,
    calls,
    cdn: (on: boolean) => {
      cdn = on;
    },
    upload: (teamId: string | undefined, bytes: Uint8Array, name = "Owls") =>
      post("/api/team-logo", { teamId, teamName: name, image: dataUrl(bytes) }),
    act: (action: string, body: Record<string, unknown>) =>
      post("/api/profile-action", {
        action,
        requestId: crypto.randomUUID(),
        ...body,
      }),
    image: (teamId: string, source: string) =>
      SELF.fetch(
        `https://sharpen.example/api/logo-image?guild=${guildId}&team=${teamId}&source=${source}`,
        { headers: { Cookie: session.cookie } },
      ),
  };
}
async function team(name = "Owls", extra: Record<string, unknown> = {}) {
  await workshop().bootstrap(guildId);
  const result = await workshop().profileMutation(admin, {
    action: "team-save",
    name,
    requestId: crypto.randomUUID(),
    ...extra,
  });
  return (result as { teamId: string }).teamId;
}
/** The team follows the league that offers logos. */
const follow = (teamId: string) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.sql.exec(
      "INSERT OR REPLACE INTO team_league_sources (team_id, source, set_by, set_at) VALUES (?, 'khl', 'test', 0)",
      teamId,
    ),
  );
const state = (teamId: string) => workshop().logoState(admin, teamId);
const leagueLogo = (bytes: Uint8Array) =>
  runInDurableObject(
    env.LEAGUE_FEEDS.getByName("khl"),
    (_, s) =>
      storeImage(s.storage.sql, "khl", "owls.png", bytes, undefined, 0)?.hash,
  );

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

describe("league image storage", () => {
  it("stores an image of a sensible size and refuses bytes with no size or a bad one", async () => {
    expect(await leagueLogo(leaguePng(1))).toBeTruthy();
    expect(await leagueLogo(png(1, 2, 3))).toBeUndefined();
    const tiny = leaguePng(2);
    tiny[19] = 8;
    tiny[23] = 8;
    expect(await leagueLogo(tiny)).toBeUndefined();
  });
});

describe("team logo tiles", () => {
  it("keeps one emoji per team and reclaims the old one when an upload is replaced", async () => {
    const d = await discord();
    const id = await team();
    const first = (await (await d.upload(id, png(1))).json()) as {
      emoji: { id: string };
    };
    expect(d.items.map((item) => item.id)).toEqual([first.emoji.id]);
    const second = (await (await d.upload(id, png(2))).json()) as {
      emoji: { id: string };
    };
    expect(second.emoji.id).not.toBe(first.emoji.id);
    expect(d.items.map((item) => item.id)).toEqual([second.emoji.id]);
    expect(d.calls).toContain(`DELETE ${first.emoji.id}`);
    const now = await state(id);
    expect(now?.source).toBe("upload");
    expect(now?.emojiId).toBe(second.emoji.id);
    expect(effectiveLogo(now ?? ({} as never)).hash).toBe(now?.upload);
    expect((await d.image(id, "upload")).status).toBe(200);
    expect(
      new Uint8Array(await (await d.image(id, "upload")).arrayBuffer()),
    ).toEqual(png(2));
  });

  it("refuses the league logo for a team whose league does not offer logos, and for one with no league", async () => {
    const id = await team("Hawks");
    await withScheduleOnlySource(async () => {
      for (const source of [null, SCHEDULE_ONLY]) {
        await runInDurableObject(workshop(), (_, s) => {
          s.storage.sql.exec(
            "DELETE FROM team_league_sources WHERE team_id = ?",
            id,
          );
          if (source)
            s.storage.sql.exec(
              "INSERT INTO team_league_sources (team_id, source, set_by, set_at) VALUES (?, ?, 'test', 0)",
              id,
              source,
            );
        });
        const d = await discord();
        expectLogs("request_failed:input");
        const response = await d.act("team-logo-source", {
          teamId: id,
          source: "league",
        });
        expect(response.status).toBe(400);
        expect(((await response.json()) as { error: string }).error).toBe(
          LEAGUE_NOT_OFFERED,
        );
      }
    });
  });

  it("copies a legacy upload before reclaiming it, creates the other emoji on demand, and switches back", async () => {
    const d = await discord();
    // An upload from before logo tiles: an emoji and no stored bytes.
    const legacy = (await (await d.upload(undefined, png(1))).json()) as {
      emoji: { id: string; name: string };
    };
    const id = await team("Owls", {
      logoEmojiId: legacy.emoji.id,
      logoEmojiName: legacy.emoji.name,
    });
    await follow(id);
    expect((await state(id))?.upload).toBeNull();
    const leagueHash = await leagueLogo(leaguePng(7, 7));
    await workshop().logoLeagueImage(id, leagueHash ?? "");
    d.calls.length = 0;
    const toLeague = await d.act("team-logo-source", {
      teamId: id,
      source: "league",
    });
    expect(toLeague.status).toBe(200);
    const afterLeague = await state(id);
    expect(afterLeague?.source).toBe("league");
    expect(afterLeague?.emojiId).not.toBe(legacy.emoji.id);
    // The image is copied from the CDN, then the old emoji is reclaimed.
    expect(d.calls.map((call) => call.split(" ")[0])).toEqual([
      "CDN",
      "POST",
      "DELETE",
    ]);
    expect(d.items).toHaveLength(1);
    expect(afterLeague?.upload).not.toBeNull();
    expect(
      new Uint8Array(await (await d.image(id, "upload")).arrayBuffer()),
    ).toEqual(png(9, 9, 9));
    // Back to the upload: its emoji is created again and the league emoji reclaimed.
    d.calls.length = 0;
    await d.act("team-logo-source", { teamId: id, source: "upload" });
    const back = await state(id);
    expect(back?.source).toBe("upload");
    expect(back?.league).toBe(leagueHash);
    expect(d.calls.map((call) => call.split(" ")[0])).toEqual([
      "POST",
      "DELETE",
    ]);
    expect(d.items.map((item) => item.id)).toEqual([back?.emojiId]);
  });

  it("keeps the logo choice when a sync records a new league image", async () => {
    const d = await discord();
    const id = await team();
    await d.upload(id, png(1));
    const before = await state(id);
    d.calls.length = 0;
    await workshop().logoLeagueImage(
      id,
      (await leagueLogo(leaguePng(5))) ?? "",
    );
    await workshop().logoLeagueImage(
      id,
      (await leagueLogo(leaguePng(6))) ?? "",
    );
    const after = await state(id);
    expect(after?.source).toBe("upload");
    expect(after?.emojiId).toBe(before?.emojiId);
    expect(after?.upload).toBe(before?.upload);
    expect(after?.league).not.toBeNull();
    expect(d.calls).toEqual([]);
    // Saving the team keeps the source and the images too.
    await workshop().profileMutation(admin, {
      action: "team-save",
      id,
      name: "Owls",
      logoEmojiId: before?.emojiId,
      logoEmojiName: before?.emojiName,
      requestId: crypto.randomUUID(),
    });
    expect(await state(id)).toEqual(after);
  });

  it("refuses a switch whose old image cannot be copied and reclaims nothing", async () => {
    expectLogs("request_failed:input");
    const d = await discord();
    const legacy = (await (await d.upload(undefined, png(1))).json()) as {
      emoji: { id: string; name: string };
    };
    const id = await team("Owls", {
      logoEmojiId: legacy.emoji.id,
      logoEmojiName: legacy.emoji.name,
    });
    await follow(id);
    await workshop().logoLeagueImage(
      id,
      (await leagueLogo(leaguePng(7))) ?? "",
    );
    d.cdn(false);
    d.calls.length = 0;
    const response = await d.act("team-logo-source", {
      teamId: id,
      source: "league",
    });
    expect(response.status).toBe(400);
    expect(d.calls).toEqual([`CDN ${legacy.emoji.id}`]);
    expect((await state(id))?.emojiId).toBe(legacy.emoji.id);
  });

  it("answers a missing source without touching Discord", async () => {
    expectLogs("request_failed:input");
    const d = await discord();
    const id = await team();
    await follow(id);
    await d.upload(id, png(1));
    d.calls.length = 0;
    const response = await d.act("team-logo-source", {
      teamId: id,
      source: "league",
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "No league logo to use." });
    expect(d.calls).toEqual([]);
  });

  it("removes an upload: the league logo takes over, or the team has none", async () => {
    const d = await discord();
    const withLeague = await team("Owls");
    await d.upload(withLeague, png(1));
    await workshop().logoLeagueImage(
      withLeague,
      (await leagueLogo(leaguePng(3))) ?? "",
    );
    await d.act("team-logo-remove", { teamId: withLeague });
    const swapped = await state(withLeague);
    expect(swapped?.source).toBe("league");
    expect(swapped?.upload).toBeNull();
    expect(swapped?.emojiId).not.toBeNull();
    const alone = await team("Herons");
    await d.upload(alone, png(4), "Herons");
    await d.act("team-logo-remove", { teamId: alone });
    const none = await state(alone);
    expect(none?.emojiId).toBeNull();
    // One emoji per team: Owls on league, none for Herons.
    expect(d.items).toHaveLength(1);
    expect(d.items[0]?.id).toBe(swapped?.emojiId);
  });

  it("refuses a write made against a logo that changed since it was read", async () => {
    const id = await team();
    expect(
      await failure((instance) =>
        instance.logoCommit(admin, id, "100000000000000777", {
          source: "upload",
          upload: null,
          emoji: null,
        }),
      ),
    ).toBe("The logo changed. Try again.");
  });

  it("preserves picked emoji whose Discord record belongs elsewhere", async () => {
    const d = await discord();
    const localName = (
      await (
        await d.upload(undefined, png(1))
      ).json<{ emoji: { name: string } }>()
    ).emoji.name;
    for (const [id, name] of [
      ["100000000000000991", "jersey_1"],
      ["100000000000000992", "t0000000000_other_00000000"],
    ] as const) {
      d.items.push({ id, name });
      const teamId = await team(name, {
        logoEmojiId: id,
        logoEmojiName: localName,
      });
      const response = await d.act("team-logo-remove", { teamId });
      expect(response.status).toBe(200);
      expect((await state(teamId))?.emojiId).toBeNull();
      expect(d.items).toContainEqual({ id, name });
    }
    expect(d.calls.some((call) => call.startsWith("DELETE"))).toBe(false);
  });

  it("does not reclaim an emoji another team holds", async () => {
    const d = await discord();
    const first = await team("Owls");
    const shared = (await (await d.upload(first, png(1))).json()) as {
      emoji: { id: string; name: string };
    };
    await team("Herons", {
      logoEmojiId: shared.emoji.id,
      logoEmojiName: shared.emoji.name,
    });
    await d.upload(first, png(2));
    expect(d.items.some((item) => item.id === shared.emoji.id)).toBe(true);
  });

  it("deletes the emoji a refused save created, so two concurrent saves leave one", async () => {
    const d = await discord();
    const id = await team();
    const results = await runInDurableObject(workshop(), (instance) => {
      const ports: LogoPorts = {
        state: async (teamId) => instance.logoState(admin, teamId),
        store: (hash, bytes, mime) =>
          instance.logoStore(admin, hash, bytes, mime),
        image: async (hash) => instance.logoImage(admin, hash),
        leagueImage: async () => null,
        used: async () => instance.logoUsed(admin),
        reserve: async () => instance.logoReserve(admin),
        release: async (id, created) => instance.logoRelease(id, created),
        commit: async (teamId, expected, next) =>
          instance.logoCommit(admin, teamId, expected, next),
      };
      const save = (bytes: Uint8Array) =>
        uploadTeamLogo(
          env as unknown as Env,
          guildId,
          ports,
          id,
          "Owls",
          dataUrl(bytes),
        );
      return Promise.allSettled([save(png(1)), save(png(2))]).then((all) =>
        all.map((r) => r.status).sort(),
      );
    });
    expect(results).toEqual(["fulfilled", "rejected"]);
    const now = await state(id);
    expect(d.items.map((item) => item.id)).toEqual([now?.emojiId]);
  });
});

describe("logo places", () => {
  const ports = (
    instance: Workshop,
    actor: Actor = admin,
  ): LogoPorts => ({
    state: async (teamId) => instance.logoState(actor, teamId),
    store: (hash, bytes, mime) =>
      instance.logoStore(actor, hash, bytes, mime),
    image: async (hash) => instance.logoImage(actor, hash),
    leagueImage: async () => null,
    used: async () => instance.logoUsed(actor),
    reserve: async () => instance.logoReserve(actor),
    release: async (id, created) => instance.logoRelease(id, created),
    commit: async (teamId, expected, next) =>
      instance.logoCommit(actor, teamId, expected, next),
  });
  const save = (using: LogoPorts, byte: number) =>
    uploadTeamLogo(
      env as unknown as Env,
      guildId,
      using,
      undefined,
      "Owls",
      dataUrl(png(byte)),
    );
  /** Emojis of this server, too new to reclaim. */
  const fill = async (
    items: { id: string; name: string }[],
    count: number,
    prefix: string,
  ) => {
    const newest = BigInt(Date.now() - 1_420_070_400_000) << 22n;
    for (let i = 0; i < count; i++)
      items.push({ id: String(newest + BigInt(i)), name: `${prefix}x_${i}` });
  };

  it("asks Discord nothing for someone who may not save a logo", async () => {
    const d = await discord();
    await team();
    await runInDurableObject(workshop(), async (instance) => {
      await expect(
        save(ports(instance, { ...admin, permissions: "0" }), 1),
      ).rejects.toThrow();
    });
    expect(d.items).toEqual([]);
  });

  it("counts an upload in progress against the server's cap", async () => {
    const d = await discord();
    await team();
    await fill(
      d.items,
      TEAM_LOGOS_PER_SERVER - 1,
      await teamLogoPrefix(guildId),
    );
    await runInDurableObject(workshop(), async (instance) => {
      const results = await Promise.allSettled([
        save(ports(instance), 1),
        save(ports(instance), 2),
      ]);
      expect(results.filter((r) => r.status === "fulfilled").length).toBe(1);
    });
    expect(d.items.length).toBe(TEAM_LOGOS_PER_SERVER);
  });

  it("stops at the day's limit", async () => {
    const d = await discord();
    await team();
    await runInDurableObject(workshop(), async (instance, state) => {
      state.storage.kv.put(
        "logo-made",
        Array(LOGO_UPLOADS_PER_DAY).fill(Date.now()),
      );
      await expect(save(ports(instance), 1)).rejects.toThrow("tomorrow");
    });
    expect(d.items).toEqual([]);
  });

  it("leaves the application's last places free", async () => {
    const d = await discord();
    await team();
    await fill(d.items, EMOJI_PLACES, "built_in_");
    await runInDurableObject(workshop(), async (instance) => {
      await expect(save(ports(instance), 1)).rejects.toThrow("unavailable");
    });
    expect(d.items.length).toBe(EMOJI_PLACES);
  });

  it("deletes the emoji it made when the image cannot be kept", async () => {
    const d = await discord();
    await team();
    await runInDurableObject(workshop(), async (instance) => {
      await expect(
        save(
          {
            ...ports(instance),
            store: async () => {
              throw new Error("no room");
            },
          },
          1,
        ),
      ).rejects.toThrow("no room");
    });
    expect(d.items).toEqual([]);
  });
});
