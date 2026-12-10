import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signCookie } from "../src/auth";
import { healthReads, slotHealth } from "../src/channel-permissions";
import { SLOT_CHANNEL_REFUSED, SLOT_ROLE_REFUSED } from "../src/copy";
import type { Core, Post } from "../src/core/module";
import {
  CHANNEL_SLOTS,
  ROLE_SLOTS,
  SLOT_REGISTRY,
  type SlotId,
  setModule,
} from "../src/core/module-registry";
import { mayEdit } from "../src/core/sections";
import {
  candidates,
  channelOf,
  clearStoredChannel,
  recordVerified,
  resolveChannel,
  resolveRole,
  storedChannel,
  storedChannels,
  writeSlot,
} from "../src/core/slots";
import { validateSettings } from "../src/settings";
import { stickPuckModule } from "../src/stick-puck/module";
import {
  kindChannel,
  sharedChannel,
  spChannel,
} from "../src/stick-puck/settings";
import { createAlert } from "../src/team/league/alerts";
import { teamModule } from "../src/team/module";
import { candidates as gameCandidates } from "../src/team/posts";
import { validateTeamSettings } from "../src/team/settings";
import {
  admin,
  due,
  guildId,
  interaction,
  nextId,
  userId,
  workshop,
} from "./helpers";
import { expectLogs, outbound } from "./setup";
import { swapModule } from "./team-stub";

// Both modules own slots: run on the real ones in either mode.
let restore = () => {};
beforeAll(() => {
  const undo = [swapModule(teamModule), swapModule(stickPuckModule)];
  restore = () => {
    for (const run of undo.reverse()) run();
  };
});
afterAll(() => restore());

const SEND = 1n << 11n;
const VIEW = 1n << 10n;
const PIN = 1n << 51n;
const THREAD = (1n << 36n) | (1n << 38n);

const ids = [nextId(), nextId(), nextId(), nextId(), nextId(), nextId()];
const [announce, sessions, panel, games, captains, alerts] = ids as [
  string,
  string,
  string,
  string,
  string,
  string,
];

/** Runs inside the Workshop with these settings; the team table holds `teams` as (id, channel). */
async function within<T>(
  settings: Record<string, unknown>,
  body: (core: Core) => T | Promise<T>,
  teams: [string, string | null][] = [],
  verify = true,
): Promise<T> {
  return runInDurableObject(workshop(), async (_i, state) => {
    state.storage.kv.put("settings", settings);
    state.storage.kv.put("guild-id", guildId);
    for (const [id, channel] of teams)
      state.storage.sql.exec(
        "INSERT OR REPLACE INTO teams (id, name, channel_id, channel_confirmed_at) VALUES (?, ?, ?, ?)",
        id,
        id,
        channel,
        channel ? 1 : null,
      );
    // Seeded as a checked save stores them.
    if (verify)
      recordVerified(state.storage, [...storedChannels(state.storage)]);
    return body({
      storage: state.storage,
      env: env as unknown as NonNullable<Core["env"]>,
    });
  });
}
const via = (core: Core, slot: SlotId, team?: string, invoked?: string) =>
  resolveChannel(core, slot, team, invoked);
const all = {
  announcementsChannelId: announce,
  announcementChannelId: sessions,
  sharpening: { panelChannelId: panel },
  team: {
    gamesChannelId: games,
    captainsChannelId: captains,
    alertsChannelId: alerts,
  },
};

describe("channel slots: fallback chains", () => {
  it("each slot reads its own channel first", async () => {
    await within(all, (core) => {
      expect(via(core, "core.announcements")).toEqual({
        channelId: announce,
        via: "core.announcements",
      });
      expect(via(core, "sharpening.sessions")).toMatchObject({
        channelId: sessions,
      });
      expect(via(core, "sharpening.panel")).toMatchObject({ channelId: panel });
      expect(via(core, "team.games")).toMatchObject({ channelId: games });
      expect(via(core, "team.captains")).toMatchObject({ channelId: captains });
      expect(via(core, "team.leagueAlerts")).toMatchObject({
        channelId: alerts,
      });
    });
  });
  it("sessions fall to announcements, then the invoked channel", async () => {
    await within({ announcementsChannelId: announce }, (core) => {
      expect(via(core, "sharpening.sessions")).toEqual({
        channelId: announce,
        via: "core.announcements",
      });
    });
    await within({}, (core) => {
      expect(via(core, "sharpening.sessions", undefined, "77")).toEqual({
        channelId: "77",
        via: "invoked",
      });
      expect(via(core, "sharpening.sessions")).toEqual({ none: true });
    });
  });
  it("the panel falls to sessions, then announcements, then the invoked channel", async () => {
    await within({ announcementChannelId: sessions }, (core) =>
      expect(via(core, "sharpening.panel")).toMatchObject({
        channelId: sessions,
        via: "sharpening.sessions",
      }),
    );
    await within({ announcementsChannelId: announce }, (core) =>
      expect(via(core, "sharpening.panel")).toMatchObject({
        channelId: announce,
      }),
    );
    await within({}, (core) =>
      expect(via(core, "sharpening.panel", undefined, "77")).toMatchObject({
        via: "invoked",
      }),
    );
  });
  it("a team channel falls to game posts, then announcements, then none", async () => {
    const teams: [string, string | null][] = [
      ["t-own", panel],
      ["t-bare", null],
    ];
    await within(
      all,
      (core) => {
        expect(via(core, "team.channel", "t-own")).toMatchObject({
          channelId: panel,
          via: "team.channel",
        });
        expect(via(core, "team.channel", "t-bare")).toMatchObject({
          channelId: games,
          via: "team.games",
        });
      },
      teams,
    );
    await within(
      { announcementsChannelId: announce },
      (core) =>
        expect(via(core, "team.channel", "t-bare")).toMatchObject({
          channelId: announce,
        }),
      teams,
    );
    await within({}, (core) =>
      expect(via(core, "team.channel", "t-bare")).toEqual({ none: true }),
    );
  });
  it("an unconfirmed team channel is not used", async () => {
    await within(
      { team: { gamesChannelId: games } },
      (core) => {
        core.storage.sql.exec(
          "UPDATE teams SET channel_confirmed_at = NULL WHERE id = 't-own'",
        );
        expect(via(core, "team.channel", "t-own")).toMatchObject({
          channelId: games,
        });
      },
      [["t-own", panel]],
    );
  });
  it("captains use the team channel for a thread, then a DM; never game posts or announcements", async () => {
    await within(
      { announcementsChannelId: announce, team: { gamesChannelId: games } },
      (core) => {
        expect(via(core, "team.captains", "t-own")).toMatchObject({
          channelId: panel,
          via: "team.channel",
        });
        expect(via(core, "team.captains", "t-bare")).toEqual({ dm: true });
        expect(via(core, "team.captains")).toEqual({ dm: true });
      },
      [
        ["t-own", panel],
        ["t-bare", null],
      ],
    );
  });
  it("league alerts never fall back", async () => {
    await within(
      { announcementsChannelId: announce, announcementChannelId: sessions },
      (core) => expect(via(core, "team.leagueAlerts")).toEqual({ none: true }),
    );
  });
  it("one channel serves every slot", async () => {
    await within({ announcementsChannelId: announce }, (core) => {
      for (const slot of [
        "core.announcements",
        "sharpening.sessions",
        "sharpening.panel",
        "team.games",
      ] as const)
        expect(channelOf(via(core, slot))).toBe(announce);
      expect(channelOf(via(core, "team.channel", "none"))).toBe(announce);
    });
    await within(
      {
        announcementChannelId: announce,
        announcementsChannelId: announce,
        sharpening: { panelChannelId: announce },
        team: {
          gamesChannelId: announce,
          captainsChannelId: announce,
          alertsChannelId: announce,
        },
      },
      (core) => {
        // Ice times has no fallback: its slots read only their own channels.
        for (const slot of CHANNEL_SLOTS.filter(
          (s) => s.scope === "server" && s.module !== "stick-puck",
        ))
          expect(channelOf(via(core, slot.id))).toBe(announce);
        for (const slot of [
          "stick-puck.schedule",
          "stick-puck.dropIn",
        ] as const)
          expect(via(core, slot)).toEqual({ none: true });
      },
    );
  });
  it("a module that is off answers none for its slots and is skipped in chains", async () => {
    await within(all, (core) => {
      setModule(core.storage, "team", false, "t", 0);
      expect(via(core, "team.games")).toEqual({ none: true });
      expect(via(core, "team.leagueAlerts")).toEqual({ none: true });
      expect(via(core, "team.captains", "t-own")).toEqual({ none: true });
      setModule(core.storage, "sharpening", false, "t", 0);
      expect(via(core, "sharpening.panel")).toEqual({ none: true });
      expect(via(core, "core.announcements")).toMatchObject({
        channelId: announce,
      });
    });
  });
});

describe("league alerts read the slot", () => {
  const posts = (core: Core) =>
    core.storage.sql
      .exec<{ channel_id: string }>(
        "SELECT channel_id FROM posts WHERE kind = 'league-alert' AND active = 1",
      )
      .toArray();
  it("posts nothing while the slot is unset, even with announcements set", async () => {
    await within({ announcementsChannelId: announce }, (core) => {
      expect(createAlert(core, "a:1", "stopped:x", 1_000)).toBe(false);
      expect(posts(core)).toHaveLength(0);
    });
  });
  it("posts once to the slot's channel; a duplicate delivery adds nothing", async () => {
    await within({ team: { alertsChannelId: alerts } }, (core) => {
      expect(createAlert(core, "a:1", "stopped:x", 1_000)).toBe(true);
      expect(createAlert(core, "a:1", "stopped:x", 1_000)).toBe(false);
      expect(createAlert(core, "a:2", "stopped:x", 2_000)).toBe(false);
      expect(posts(core)).toEqual([{ channel_id: alerts }]);
    });
  });
  it("a restart does not post the same alert again", async () => {
    const settings = { team: { alertsChannelId: alerts } };
    await within(settings, (core) =>
      expect(createAlert(core, "a:1", "stopped:y", 1_000)).toBe(true),
    );
    await evictDurableObject(workshop());
    await within(settings, (core) => {
      expect(createAlert(core, "a:1", "stopped:y", 1_000)).toBe(false);
      expect(posts(core)).toHaveLength(1);
    });
  });
  it("posts nothing while Teams is off", async () => {
    await within({ team: { alertsChannelId: alerts } }, (core) => {
      setModule(core.storage, "team", false, "t", 0);
      expect(createAlert(core, "a:1", "stopped:x", 1_000)).toBe(false);
    });
  });
});

describe("service panel and session posts read the slots", () => {
  const grant = (permissions: bigint, status = 200) =>
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/members/")) return Response.json({ roles: [] });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, permissions: String(permissions) },
        ]);
      if (status !== 200) return new Response("{}", { status });
      return Response.json({ guild_id: guildId, permission_overwrites: [] });
    });
  const set = (settings: Record<string, unknown>) =>
    workshop().mutate(
      admin,
      guildId,
      { requestId: crypto.randomUUID(), action: "settings", settings },
      ids,
    );
  it("posts the panel to the panel slot, and a replay does not post twice", async () => {
    grant(SEND | VIEW | PIN);
    await set({ sharpening: { panelChannelId: panel } });
    const requestId = crypto.randomUUID();
    for (let i = 0; i < 2; i++)
      await workshop().mutate(admin, guildId, { requestId, action: "panel" });
    const rows = await runInDurableObject(workshop(), (_i, s) =>
      s.storage.sql
        .exec<{ id: string }>("SELECT id FROM posts WHERE kind = 'panel'")
        .toArray(),
    );
    expect(rows).toEqual([{ id: `panel:${panel}` }]);
  });
  it("the panel falls to announcements; with none it asks for a channel", async () => {
    grant(SEND | VIEW | PIN);
    await set({});
    expect(
      await runInDurableObject(workshop(), async (instance) => {
        try {
          await instance.mutate(admin, guildId, {
            requestId: crypto.randomUUID(),
            action: "panel",
          });
          return "";
        } catch (error) {
          return (error as Error).message;
        }
      }),
    ).toBe("Choose a Discord channel.");
    await set({ announcementsChannelId: announce });
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "panel",
    });
    const rows = await runInDurableObject(workshop(), (_i, s) =>
      s.storage.sql
        .exec<{ id: string }>("SELECT id FROM posts WHERE kind = 'panel'")
        .toArray(),
    );
    expect(rows).toEqual([{ id: `panel:${announce}` }]);
  });
  it("schedules to announcements when no session channel is set", async () => {
    await set({ announcementsChannelId: announce });
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "schedule",
      sessions: [
        { date: "2030-01-08", time: "18:00", description: "Game", slots: 3 },
      ],
    });
    expect((await workshop().dashboard(admin)).sessions[0]).toMatchObject({
      channelId: announce,
    });
  });
  it("keeps the slot channels through an unrelated save, and refuses a bad one", async () => {
    await set({ announcementsChannelId: announce });
    const saved = await runInDurableObject(workshop(), (_i, s) =>
      s.storage.kv.get<Record<string, unknown>>("settings"),
    );
    expect(saved).toMatchObject({ announcementsChannelId: announce });
    expect(
      validateSettings(
        { timeZone: "America/Los_Angeles" },
        guildId,
        undefined,
        saved as never,
      ).announcementsChannelId,
    ).toBe(announce);
    expect(() =>
      validateSettings({ announcementsChannelId: "nope" }),
    ).toThrow();
    expect(() =>
      validateSettings({ sharpening: { panelChannelId: "nope" } }),
    ).toThrow();
    expect(() =>
      validateSettings({ team: { gamesChannelId: "nope" } }),
    ).toThrow();
    expect(() =>
      validateSettings({ team: { captainsChannelId: "nope" } }),
    ).toThrow();
  });
});

describe("slotHealth", () => {
  const reply = (
    permissions: bigint,
    channel: (() => Response) | null = null,
  ) =>
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/members/")) return Response.json({ roles: [] });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, permissions: String(permissions) },
        ]);
      return (
        channel?.() ??
        Response.json({ guild_id: guildId, type: 0, permission_overwrites: [] })
      );
    });
  const health = (slot: SlotId, settings: Record<string, unknown> = all) =>
    within(settings, (core) => slotHealth(core, slot));
  it("is unset without a channel, and asks Discord for nothing", async () => {
    expect(await health("team.leagueAlerts", {})).toBe("unset");
    expect(await health("team.captains", {})).toBe("unset");
    expect(outbound).not.toHaveBeenCalled();
  });
  it("is ok when the bot can post, and a working slot has no badge", async () => {
    reply(SEND | VIEW);
    expect(await health("sharpening.sessions")).toBe("ok");
  });
  it("is cant-post without the permission the slot needs", async () => {
    reply(SEND | VIEW);
    expect(await health("sharpening.panel")).toBe("cant-post");
    expect(await health("team.captains")).toBe("cant-post");
    reply(VIEW);
    expect(await health("sharpening.sessions")).toBe("cant-post");
    reply(SEND | VIEW | PIN);
    expect(await health("sharpening.panel")).toBe("ok");
    reply(VIEW | THREAD);
    expect(await health("team.captains")).toBe("ok");
  });
  it("is missing for a deleted or unreadable channel", async () => {
    reply(SEND | VIEW, () => new Response("{}", { status: 404 }));
    expect(await health("sharpening.sessions")).toBe("missing");
    reply(SEND | VIEW, () => new Response("{}", { status: 403 }));
    expect(await health("team.leagueAlerts")).toBe("cant-post");
    reply(SEND);
    expect(await health("sharpening.sessions")).toBe("missing");
  });
  it("judges the effective channel of a slot that falls back", async () => {
    reply(SEND | VIEW);
    expect(
      await health("team.games", { announcementsChannelId: announce }),
    ).toBe("ok");
    reply(0n);
    expect(
      await health("team.games", { announcementsChannelId: announce }),
    ).toBe("missing");
  });
});

const elsewhere = "100000000000000999";
const replyFor = (
  permissions: bigint,
  channel: (() => Response) | null = null,
) =>
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/members/")) return Response.json({ roles: [] });
    if (url.endsWith("/roles"))
      return Response.json([{ id: guildId, permissions: String(permissions) }]);
    return (
      channel?.() ??
      Response.json({ guild_id: guildId, type: 0, permission_overwrites: [] })
    );
  });
const healthOf = (slot: SlotId, settings: Record<string, unknown> = all) =>
  within(settings, (core) => slotHealth(core, slot));

describe("slotHealth: guild, cost and failures", () => {
  it("is missing for a channel in another server, which is then never posted to", async () => {
    replyFor(SEND | VIEW, () =>
      Response.json({
        guild_id: elsewhere,
        type: 0,
        permission_overwrites: [],
      }),
    );
    const settings = { team: { alertsChannelId: alerts } };
    expect(await healthOf("team.leagueAlerts", settings)).toBe("missing");
    await within(
      settings,
      (core) => {
        expect(resolveChannel(core, "team.leagueAlerts")).toEqual({
          none: true,
        });
        expect(createAlert(core, "a:f", "stopped:f", 1_000)).toBe(false);
      },
      [],
      false,
    );
  });
  it("reads the bot's roles once and each channel once for every slot of a render", async () => {
    replyFor(SEND | VIEW | PIN | THREAD);
    await within(all, async (core) => {
      const reads = healthReads();
      for (const slot of CHANNEL_SLOTS)
        await slotHealth(core, slot.id, undefined, reads);
    });
    const urls = outbound.mock.calls.map(([input]) => String(input));
    expect(urls.filter((url) => url.includes("/members/"))).toHaveLength(1);
    expect(urls.filter((url) => url.endsWith("/roles"))).toHaveLength(1);
    expect(urls.filter((url) => url.includes("/channels/"))).toHaveLength(6);
  });
  it("a rate limit reports the last known state, or unknown, without throwing", async () => {
    replyFor(SEND | VIEW, () => new Response("{}", { status: 429 }));
    expect(await healthOf("sharpening.sessions")).toBe("unknown");
    replyFor(SEND | VIEW);
    expect(await healthOf("sharpening.sessions")).toBe("ok");
    replyFor(SEND | VIEW, () => new Response("{}", { status: 503 }));
    expect(await healthOf("sharpening.sessions")).toBe("ok");
  });
  it("needs the server's bindings to judge a set slot", async () => {
    await expect(
      within(all, (core) =>
        slotHealth({ storage: core.storage }, "sharpening.sessions"),
      ),
    ).rejects.toThrow();
  });
});

describe("candidates", () => {
  it("lists a slot's channels in order with their source, then its end", async () => {
    await within(
      all,
      (core) => {
        expect(candidates(core, "team.captains", "t1")).toEqual([
          { channelId: captains, via: "team.captains" },
          { channelId: games, via: "team.channel" },
          { dm: true },
        ]);
        expect(candidates(core, "team.channel")).toEqual([
          { channelId: games, via: "team.games" },
          { channelId: announce, via: "core.announcements" },
        ]);
        expect(
          candidates(core, "sharpening.sessions", undefined, "inv"),
        ).toEqual([
          { channelId: sessions, via: "sharpening.sessions" },
          { channelId: announce, via: "core.announcements" },
          { channelId: "inv", via: "invoked" },
        ]);
        expect(resolveChannel(core, "team.captains", "t1")).toEqual(
          candidates(core, "team.captains", "t1")[0],
        );
      },
      [["t1", games]],
    );
  });
  it("a module that is off lists nothing, on every post path", async () => {
    await within(all, (core) => {
      setModule(core.storage, "sharpening", false, "test", 0);
      expect(candidates(core, "sharpening.sessions", undefined, "inv")).toEqual(
        [],
      );
      expect(candidates(core, "sharpening.panel")).toEqual([]);
      core.storage.sql.exec(
        "INSERT OR REPLACE INTO sp_settings (id, channel_id, post_day, post_hour) VALUES (1, ?, 7, 18)",
        games,
      );
      recordVerified(core.storage, [games]);
      expect(spChannel(core)).toBe(games);
      setModule(core.storage, "stick-puck", false, "test", 0);
      expect(spChannel(core)).toBeNull();
    });
  });
});

describe("Ice times slots", () => {
  it("Stick and Puck posts only to its own channel", async () => {
    await within({ announcementsChannelId: announce }, (core) => {
      core.storage.sql.exec("DELETE FROM sp_settings");
      expect(resolveChannel(core, "stick-puck.schedule")).toEqual({
        none: true,
      });
      expect(spChannel(core)).toBeNull();
      core.storage.sql.exec(
        "INSERT OR REPLACE INTO sp_settings (id, channel_id, post_day, post_hour) VALUES (1, ?, 7, 18)",
        games,
      );
      recordVerified(core.storage, [games]);
      expect(resolveChannel(core, "stick-puck.schedule")).toEqual({
        channelId: games,
        via: "stick-puck.schedule",
      });
      expect(spChannel(core)).toBe(games);
    });
    await within({}, (core) => {
      core.storage.sql.exec("DELETE FROM sp_settings");
      expect(spChannel(core)).toBeNull();
    });
  });

  it("both channels are for administrators: a manager who is not one may not set either", () => {
    const manager = {
      tier: "manager",
      administrator: false,
      manager: true,
      sharpener: false,
      organizer: false,
      captain: false,
      alternate: false,
    } as const;
    for (const id of ["stick-puck.schedule", "stick-puck.dropIn"] as const) {
      expect(SLOT_REGISTRY[id].editor).toBe("admin");
      expect(mayEdit(SLOT_REGISTRY[id].editor, manager)).toBe(false);
      expect(
        mayEdit(SLOT_REGISTRY[id].editor, {
          ...manager,
          tier: "administrator",
          administrator: true,
        }),
      ).toBe(true);
    }
  });

  it("Drop in never uses the Stick and Puck channel", async () => {
    await within({ announcementsChannelId: announce }, (core) => {
      core.storage.sql.exec(
        "INSERT OR REPLACE INTO sp_settings (id, channel_id, post_day, post_hour) VALUES (1, ?, 7, 18)",
        games,
      );
      recordVerified(core.storage, [games]);
      expect(resolveChannel(core, "stick-puck.dropIn")).toEqual({ none: true });
      expect(kindChannel(core, "drop-in")).toBeNull();
      expect(sharedChannel(core)).toBe(false);
      core.storage.sql.exec(
        "UPDATE sp_settings SET drop_in_channel_id = ? WHERE id = 1",
        captains,
      );
      recordVerified(core.storage, [captains]);
      expect(resolveChannel(core, "stick-puck.dropIn")).toEqual({
        channelId: captains,
        via: "stick-puck.dropIn",
      });
      expect(kindChannel(core, "drop-in")).toBe(captains);
      expect(kindChannel(core, "stick-puck")).toBe(games);
      expect(sharedChannel(core)).toBe(false);
      core.storage.sql.exec(
        "UPDATE sp_settings SET drop_in_channel_id = ? WHERE id = 1",
        games,
      );
      expect(sharedChannel(core)).toBe(true);
    });
  });

  it("the Drop in channel is stored, listed and cleared like the Stick and Puck one", async () => {
    await within({}, (core) => {
      core.storage.sql.exec(
        "INSERT OR REPLACE INTO sp_settings (id, drop_in_channel_id, post_day, post_hour) VALUES (1, ?, 7, 18)",
        alerts,
      );
      expect(storedChannels(core.storage).has(alerts)).toBe(true);
      expect(storedChannel(core, "stick-puck.dropIn")).toBe(alerts);
      clearStoredChannel(core.storage, alerts);
      expect(storedChannels(core.storage).has(alerts)).toBe(false);
      expect(
        core.storage.sql
          .exec<{ drop_in_channel_id: string | null }>(
            "SELECT drop_in_channel_id FROM sp_settings WHERE id = 1",
          )
          .one().drop_in_channel_id,
      ).toBeNull();
    });
  });
});

describe("one unset and one validation", () => {
  it("reads null and empty alike, and writes empty", async () => {
    await within(
      { announcementsChannelId: null, team: { gamesChannelId: null } },
      (core) => {
        expect(resolveChannel(core, "team.games")).toEqual({ none: true });
      },
    );
    const team = validateTeamSettings({ alertsChannelId: null });
    expect([
      team.alertsChannelId,
      team.captainsChannelId,
      team.gamesChannelId,
    ]).toEqual(["", "", ""]);
    expect(writeSlot({}, "sharpening.panel", null)).toEqual({
      sharpening: { panelChannelId: "" },
    });
    expect(writeSlot({}, "team.captains", captains)).toEqual({
      team: { captainsChannelId: captains },
    });
    for (const input of [
      { announcementsChannelId: "nope" },
      { announcementChannelId: "nope" },
      { sharpening: { panelChannelId: "nope" } },
      { team: { alertsChannelId: "nope" } },
    ])
      expect(() => validateSettings(input)).toThrow("Choose a channel.");
  });
});

describe("role slots", () => {
  it("declares every role slot of the design", () => {
    expect(ROLE_SLOTS.map((slot) => slot.id)).toEqual([
      "core.managers",
      "sharpening.sharpeners",
      "sharpening.organizers",
      "sharpening.reserve",
      "sharpening.priority",
      "team.captains",
      "team.alternates",
      "team.role",
    ]);
  });
  it("resolves the stored roles, and nothing for a module that is off", async () => {
    const [manager, sharpener, role] = [nextId(), nextId(), nextId()];
    await within(
      { managerRoleIds: [manager], operatorRoleId: sharpener },
      (core) => {
        core.storage.sql.exec(
          "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'x', 1)",
          role,
        );
        expect(resolveRole(core, "core.managers")).toEqual([manager]);
        expect(resolveRole(core, "sharpening.sharpeners")).toEqual([sharpener]);
        expect(resolveRole(core, "sharpening.priority")).toEqual([]);
        expect(resolveRole(core, "team.role", "t1")).toEqual([role]);
        setModule(core.storage, "sharpening", false, "test", 0);
        expect(resolveRole(core, "sharpening.sharpeners")).toEqual([]);
      },
      [["t1", null]],
    );
  });
});

describe("the posts behind the slots", () => {
  const set = (settings: Record<string, unknown>) =>
    workshop().mutate(
      admin,
      guildId,
      { requestId: crypto.randomUUID(), action: "settings", settings },
      ids,
    );
  const posts = () =>
    runInDurableObject(workshop(), (_i, s) =>
      s.storage.sql
        .exec<{ id: string; kind: string; channel_id: string }>(
          "SELECT id, kind, channel_id FROM posts ORDER BY id",
        )
        .toArray(),
    );
  const schedule = (requestId: string) =>
    workshop().mutate(admin, guildId, {
      requestId,
      action: "schedule",
      sessions: [
        { date: "2030-01-08", time: "18:00", description: "Game", slots: 3 },
      ],
    });
  const sessionChannels = async () =>
    (await posts())
      .filter((p) => p.kind === "session")
      .map((p) => p.channel_id);
  it("the panel prefers sessions to announcements", async () => {
    replyFor(SEND | VIEW | PIN);
    await set({
      announcementsChannelId: announce,
      announcementChannelId: sessions,
    });
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "panel",
    });
    expect((await posts()).filter((p) => p.kind === "panel")).toEqual([
      { id: `panel:${sessions}`, kind: "panel", channel_id: sessions },
    ]);
  });
  it("a session post delivered twice is posted once", async () => {
    await set({ announcementsChannelId: announce });
    const requestId = crypto.randomUUID();
    await schedule(requestId);
    await schedule(requestId);
    expect((await workshop().dashboard(admin)).sessions).toHaveLength(1);
    expect(await sessionChannels()).toEqual([announce]);
  });
  it("a restart between resolving and posting keeps the resolved channel", async () => {
    await set({ announcementsChannelId: announce });
    const requestId = crypto.randomUUID();
    await schedule(requestId);
    await evictDurableObject(workshop());
    await set({ announcementsChannelId: games });
    await schedule(requestId);
    expect(await sessionChannels()).toEqual([announce]);
  });
});

describe("a channel from another server is refused where a slot is saved", () => {
  const secret = "test-session-secret-at-least-32-characters";
  const csrf = "test-csrf-token";
  const ownRole = nextId();
  const [own, news, foreign, voice, gone] = [
    nextId(),
    nextId(),
    nextId(),
    nextId(),
    nextId(),
  ];
  const discord = () =>
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/users/@me/guilds"))
        return Response.json([{ id: guildId, name: "First team" }]);
      if (url.endsWith(`/members/${userId}`))
        return Response.json({ roles: [], user: { username: "Operator" } });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, name: "everyone", permissions: "8" },
          { id: ownRole, name: "Sharpeners", permissions: "0" },
        ]);
      if (url.endsWith(`/guilds/${guildId}`))
        return Response.json({ owner_id: "100000000000000099" });
      if (url.endsWith(`/channels/${foreign}`))
        return Response.json({ id: foreign, guild_id: elsewhere, type: 0 });
      if (url.endsWith(`/channels/${voice}`))
        return Response.json({ id: voice, guild_id: guildId, type: 2 });
      if (url.endsWith(`/channels/${news}`))
        return Response.json({ id: news, guild_id: guildId, type: 5 });
      if (url.endsWith(`/channels/${gone}`))
        return new Response("{}", { status: 404 });
      if (url.endsWith(`/channels/${own}`))
        return Response.json({ id: own, guild_id: guildId, type: 0 });
      return Response.json({ id: nextId() });
    });
  const post = async (path: string, body: object) =>
    SELF.fetch(`https://sharpen.example${path}`, {
      method: "POST",
      headers: {
        Cookie: `sharpen_session=${await signCookie({ id: userId, name: "Operator", csrf, expires: Date.now() + 600000 }, secret)}`,
        "X-Sharpen-Guild": guildId,
        Origin: "https://sharpen.example",
        "X-CSRF-Token": csrf,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ requestId: crypto.randomUUID(), ...body }),
    });
  const slotOf = (slot: SlotId) =>
    runInDurableObject(workshop(), (_i, state) =>
      channelOf(resolveChannel({ storage: state.storage }, slot)),
    );
  const saves: [SlotId, (id: string) => Record<string, unknown>][] = [
    ["sharpening.sessions", (id) => ({ announcementChannelId: id })],
    ["core.announcements", (id) => ({ announcementsChannelId: id })],
    ["sharpening.panel", (id) => ({ sharpening: { panelChannelId: id } })],
    ["team.games", (id) => ({ team: { gamesChannelId: id } })],
    ["team.captains", (id) => ({ team: { captainsChannelId: id } })],
    ["team.leagueAlerts", (id) => ({ team: { alertsChannelId: id } })],
  ];
  it("on the web settings save, for every slot", async () => {
    discord();
    for (const [slot, settings] of saves) {
      for (const bad of [foreign, voice, gone]) {
        const response = await post("/api/action", {
          action: "settings",
          settings: settings(bad),
        });
        expect(response.status).toBe(400);
        const body = settings(bad);
        const nested = Object.values(body)[0];
        expect(await response.json()).toEqual({
          error: SLOT_CHANNEL_REFUSED,
          field: Object.keys(
            typeof nested === "object" ? (nested as object) : body,
          )[0],
        });
        expect(await slotOf(slot)).not.toBe(bad);
      }
      const saved = await post("/api/action", {
        action: "settings",
        settings: settings(own),
      });
      expect(saved.status).toBe(200);
      expect(await slotOf(slot)).toBe(own);
    }
  });
  it("Captains needs a channel that can hold private threads", async () => {
    discord();
    const response = await post("/api/action", {
      action: "settings",
      settings: { team: { captainsChannelId: news } },
    });
    expect(response.status).toBe(400);
    const panel = await post("/api/action", {
      action: "settings",
      settings: { sharpening: { panelChannelId: news } },
    });
    expect(panel.status).toBe(200);
  });
  it("on the league alerts save", async () => {
    expectLogs("request_failed:input");
    discord();
    const response = await post("/api/settings", {
      action: "settings-section",
      section: "channels",
      values: { alertsChannelId: foreign },
    });
    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).toContain(
      SLOT_CHANNEL_REFUSED,
    );
    expect(await slotOf("team.leagueAlerts")).toBe("");
    await post("/api/settings", {
      action: "settings-section",
      section: "channels",
      values: { alertsChannelId: own },
    });
    expect(await slotOf("team.leagueAlerts")).toBe(own);
  });
  const scheduleBody = (channelId: string) => ({
    action: "schedule",
    channelId,
    sessions: [
      { date: "2030-01-09", time: "18:00", description: "Game", slots: 3 },
    ],
  });
  const written = async () => ({
    sessions: (await workshop().dashboard(admin)).sessions.map(
      (session) => session.channelId,
    ),
    posts: await runInDurableObject(workshop(), (_i, state) =>
      state.storage.sql
        .exec("SELECT id, channel_id FROM posts ORDER BY id")
        .toArray(),
    ),
  });
  const refusals: [string, (sessionId: string) => Record<string, unknown>][] = [
    ["schedule", () => scheduleBody(foreign)],
    ["panel", () => ({ action: "panel", channelId: foreign })],
    [
      "post-channel",
      (sessionId) => ({
        action: "post-channel",
        sessionId,
        channelId: foreign,
      }),
    ],
    [
      "session-edit",
      (sessionId) => ({
        action: "session-edit",
        sessionId,
        channelId: foreign,
      }),
    ],
  ];
  for (const [action, body] of refusals)
    it(`on ${action}, at the route and in the Workshop`, async () => {
      discord();
      expect((await post("/api/action", scheduleBody(own))).status).toBe(200);
      const sessionId = String(
        (await workshop().dashboard(admin)).sessions[0]?.id,
      );
      const before = await written();
      const response = await post("/api/action", body(sessionId));
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: SLOT_CHANNEL_REFUSED });
      const refused = await runInDurableObject(workshop(), async (instance) => {
        try {
          await instance.mutate(admin, guildId, {
            requestId: crypto.randomUUID(),
            ...body(sessionId),
          });
          return "";
        } catch (error) {
          return (error as Error).message;
        }
      });
      expect(refused).toBe(SLOT_CHANNEL_REFUSED);
      expect(await written()).toEqual(before);
      expect(
        outbound.mock.calls.some(([input]) =>
          String(input).includes(`/channels/${foreign}/messages`),
        ),
      ).toBe(false);
    });
  it("a role from another server is refused on the web settings save", async () => {
    discord();
    for (const settings of [
      { operatorRoleId: nextId() },
      { managerRoleIds: [ownRole, nextId()] },
      { team: {}, captainRoleId: guildId },
    ]) {
      const response = await post("/api/action", {
        action: "settings",
        settings,
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: SLOT_ROLE_REFUSED,
        field: Object.keys(settings).at(-1),
      });
    }
    const saved = await post("/api/action", {
      action: "settings",
      settings: { operatorRoleId: ownRole },
    });
    expect(saved.status).toBe(200);
    expect(
      await runInDurableObject(workshop(), (_i, state) =>
        resolveRole({ storage: state.storage }, "sharpening.sharpeners"),
      ),
    ).toEqual([ownRole]);
  });
  it("a stored role or channel Discord no longer has never blocks a save; a new one is refused on its field", async () => {
    discord();
    const deleted = nextId();
    await runInDurableObject(workshop(), (_i, state) =>
      state.storage.kv.put("settings", {
        ...state.storage.kv.get<Record<string, unknown>>("settings"),
        managerRoleIds: [ownRole, deleted],
        announcementsChannelId: gone,
      }),
    );
    const saved = await post("/api/action", {
      action: "settings",
      settings: {
        managerRoleIds: [ownRole, deleted],
        announcementsChannelId: gone,
        operatorRoleId: ownRole,
      },
    });
    expect(saved.status).toBe(200);
    expect(
      await runInDurableObject(workshop(), (_i, state) =>
        resolveRole({ storage: state.storage }, "sharpening.sharpeners"),
      ),
    ).toEqual([ownRole]);
    const role = await post("/api/action", {
      action: "settings",
      settings: { managerRoleIds: [ownRole, deleted, nextId()] },
    });
    expect(role.status).toBe(400);
    expect(await role.json()).toEqual({
      error: SLOT_ROLE_REFUSED,
      field: "managerRoleIds",
    });
    const channel = await post("/api/action", {
      action: "settings",
      settings: { announcementsChannelId: foreign },
    });
    expect(channel.status).toBe(400);
    expect(await channel.json()).toEqual({
      error: SLOT_CHANNEL_REFUSED,
      field: "announcementsChannelId",
    });
  });
  it("on the Discord sessions form", async () => {
    discord();
    const submit = interaction({
      id: nextId(),
      type: 5,
      data: {
        custom_id: "sharpen:settings-submit:announcements",
        components: [
          {
            type: 18,
            component: { type: 8, custom_id: "channel", values: [foreign] },
          },
          {
            type: 18,
            component: { type: 3, custom_id: "days", values: ["3"] },
          },
        ],
      },
    } as never);
    if (submit.member) submit.member.permissions = "8";
    await workshop().handle(submit);
    await due();
    await runDurableObjectAlarm(workshop());
    expect(await slotOf("sharpening.sessions")).not.toBe(foreign);
  });
  it("on the Discord channels form: one foreign channel refuses the whole save", async () => {
    discord();
    const submit = interaction({
      id: nextId(),
      type: 5,
      data: {
        custom_id: "sharpen:settings-submit:channels",
        components: [
          {
            type: 18,
            component: { type: 8, custom_id: "announcements", values: [own] },
          },
          {
            type: 18,
            component: { type: 8, custom_id: "sessions", values: [foreign] },
          },
        ],
      },
    } as never);
    if (submit.member) submit.member.permissions = "8";
    await workshop().handle(submit);
    await due();
    await runDurableObjectAlarm(workshop());
    expect(await slotOf("sharpening.sessions")).not.toBe(foreign);
    expect(await slotOf("core.announcements")).not.toBe(own);
    // The same form with only this server's channel saves once Discord confirms it.
    const again = interaction({
      id: nextId(),
      type: 5,
      data: {
        custom_id: "sharpen:settings-submit:channels",
        components: [
          {
            type: 18,
            component: { type: 8, custom_id: "announcements", values: [own] },
          },
        ],
      },
    } as never);
    if (again.member) again.member.permissions = "8";
    await workshop().handle(again);
    await due();
    await runDurableObjectAlarm(workshop());
    expect(await slotOf("core.announcements")).toBe(own);
  });
});

describe("channels stored before saves were checked", () => {
  const foreign = nextId();
  const own = nextId();
  const suggested = nextId();
  /** Seeds storage as an older Worker left it: nothing recorded as checked. */
  const legacy = (
    settings: Record<string, unknown>,
    teams: string[] = [],
    alarm = true,
  ) =>
    runInDurableObject(workshop(), async (_i, state) => {
      state.storage.kv.put("settings", settings);
      state.storage.kv.put("guild-id", guildId);
      // An older Worker never ran the scrub nor took its snapshot.
      state.storage.kv.delete("slot-scrub");
      state.storage.kv.delete("slot-pending");
      for (const [n, channel] of teams.entries())
        state.storage.sql.exec(
          "INSERT INTO teams (id, name, channel_id, channel_confirmed_at) VALUES (?, ?, ?, 1)",
          `t${n}`,
          `t${n}`,
          channel,
        );
      if (alarm) await state.storage.setAlarm(Date.now());
      else await state.storage.deleteAlarm();
    });
  const channelReads = () =>
    outbound.mock.calls.filter(([input]) =>
      /\/channels\/\d+$/.test(String(input)),
    ).length;
  const answer = (statusOf: (id: string) => number = () => 200) =>
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      const id = /\/channels\/(\d+)$/.exec(url)?.[1];
      if (url.includes("/users/@me/guilds"))
        return Response.json([{ id: guildId, name: "First team" }]);
      if (url.includes(`/guilds/${guildId}/members/`))
        return Response.json({ roles: [], user: { username: "Operator" } });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, name: "everyone", permissions: "8" },
        ]);
      if (url.endsWith(`/guilds/${guildId}/channels`))
        return Response.json([{ id: suggested, type: 0 }]);
      if (url.endsWith(`/guilds/${guildId}`))
        return Response.json({ owner_id: "100000000000000099" });
      if (!id) return Response.json({ id: nextId() });
      const status = statusOf(id);
      if (status !== 200) return Response.json({ retry_after: 1 }, { status });
      return Response.json({
        id,
        type: 0,
        guild_id: id === foreign ? elsewhere : guildId,
      });
    });
  const alertPosts = (core: Core) =>
    core.storage.sql
      .exec<{ channel_id: string }>(
        "SELECT channel_id FROM posts WHERE kind = 'league-alert'",
      )
      .toArray();
  const inside = <T>(body: (core: Core) => T) =>
    runInDurableObject(workshop(), (_i, state) =>
      body({ storage: state.storage }),
    );
  const stored = () =>
    inside((core) => ({
      settings: core.storage.kv.get<Record<string, unknown>>("settings"),
      teams: core.storage.sql
        .exec("SELECT id, channel_id FROM teams ORDER BY id")
        .toArray(),
      scrub: core.storage.kv.get("slot-scrub"),
      verified: [
        ...(core.storage.kv.get<string[]>("slot-verified") ?? []),
      ].sort(),
    }));

  /** League alerts queued (and, with `sent`, one published) for a channel by an older Worker. */
  const queued = (channel: string, sent = false) =>
    inside((core) => {
      core.storage.kv.put("slot-verified", [channel]);
      createAlert(
        core,
        `league:stopped:khl:refused:${nextId()}`,
        "stopped:khl:refused",
        Date.now(),
      );
      if (sent)
        createAlert(
          core,
          `league:stopped:khl:budget:${nextId()}`,
          "stopped:khl:budget",
          Date.now(),
        );
      core.storage.kv.delete("slot-verified");
      core.storage.sql.exec(
        "UPDATE posts SET publish_at = 0, next_attempt = 0, expires_at = ?",
        Date.now() + 86_400_000,
      );
      if (sent)
        core.storage.sql.exec(
          "UPDATE posts SET message_id = ?, published_revision = revision - 1 WHERE rowid = (SELECT MAX(rowid) FROM posts)",
          nextId(),
        );
    });
  const sends = (channel: string) =>
    outbound.mock.calls.filter(([input]) =>
      String(input).includes(`/channels/${channel}/messages`),
    );
  const activeIn = (channel: string) =>
    inside((core) =>
      core.storage.sql
        .exec(
          "SELECT id FROM posts WHERE active = 1 AND channel_id = ?",
          channel,
        )
        .toArray(),
    );
  it("a post queued or sent before the scrub in another server's channel is never sent or edited, and the scrub turns it off", async () => {
    await legacy({ team: { alertsChannelId: foreign } });
    await queued(foreign, true);
    expect(await activeIn(foreign)).toHaveLength(2);
    answer(() => 503);
    await runDurableObjectAlarm(workshop());
    expect(sends(foreign)).toEqual([]);
    answer();
    vi.setSystemTime(Date.now() + 61_000);
    await runInDurableObject(workshop(), (instance) => instance.alarm());
    expect(await activeIn(foreign)).toEqual([]);
    expect(sends(foreign)).toEqual([]);
  });
  it("a post queued before the scrub in an own channel is sent once it is verified, once", async () => {
    await legacy({ team: { alertsChannelId: own } });
    await queued(own);
    answer(() => 503);
    await runDurableObjectAlarm(workshop());
    expect(sends(own)).toEqual([]);
    answer();
    vi.setSystemTime(Date.now() + 61_000);
    await runInDurableObject(workshop(), (instance) => instance.alarm());
    await runInDurableObject(workshop(), (instance) => instance.alarm());
    await evictDurableObject(workshop());
    await runInDurableObject(workshop(), (instance) => instance.alarm());
    expect(sends(own)).toHaveLength(1);
  });
  it("a channel Discord refuses stays stored, gets nothing, reads Can't post, and is verified and sent once when Discord shows it again", async () => {
    await legacy({ team: { alertsChannelId: own } });
    await queued(own);
    answer((id) => (id === own ? 403 : 200));
    await runDurableObjectAlarm(workshop());
    expect(sends(own)).toEqual([]);
    expect((await stored()).settings).toMatchObject({
      team: { alertsChannelId: own },
    });
    expect((await stored()).verified).toEqual([]);
    expect(await activeIn(own)).toHaveLength(1);
    expect(
      await runInDurableObject(workshop(), (_i, state) =>
        slotHealth(
          {
            storage: state.storage,
            env: env as unknown as NonNullable<Core["env"]>,
          },
          "team.leagueAlerts",
        ),
      ),
    ).toBe("cant-post");
    // Within the day it is not read again.
    const reads = channelReads();
    answer();
    vi.setSystemTime(Date.now() + 3_600_000);
    await runInDurableObject(workshop(), (instance) => instance.alarm());
    expect(channelReads()).toBe(reads);
    expect(sends(own)).toEqual([]);
    // After the day Discord shows it: verified, the queued post goes out once.
    vi.setSystemTime(Date.now() + 86_400_000);
    await runInDurableObject(workshop(), (instance) => instance.alarm());
    await runInDurableObject(workshop(), (instance) => instance.alarm());
    expect((await stored()).verified).toEqual([own]);
    expect(sends(own)).toHaveLength(1);
  });
  it("a settings save reads a refused channel again at once, not only after a day", async () => {
    await legacy({ team: { alertsChannelId: own } });
    await queued(own);
    answer((id) => (id === own ? 403 : 200));
    await runDurableObjectAlarm(workshop());
    const reads = channelReads();
    await runInDurableObject(workshop(), (instance) => instance.alarm());
    expect(channelReads()).toBe(reads);
    await workshop().mutate(
      admin,
      guildId,
      {
        requestId: crypto.randomUUID(),
        action: "settings",
        settings: { timeZone: "America/Los_Angeles" },
      },
      ids,
    );
    await runInDurableObject(workshop(), (instance) => instance.alarm());
    expect(channelReads()).toBeGreaterThan(reads);
  });
  it("a quiet server checks its channels on its first wake after the deploy, and a due post goes out", async () => {
    await legacy({ team: { alertsChannelId: own } }, [], false);
    await queued(own);
    await evictDurableObject(workshop());
    answer();
    expect(await runDurableObjectAlarm(workshop())).toBe(true);
    expect(sends(own)).toHaveLength(1);
  });
  it("game cards and result posts read a team's channel through the resolver", async () => {
    await legacy({}, [own]);
    const start = Math.floor(Date.now() / 1000) + 36_000;
    const channels = () =>
      inside((core) => {
        core.storage.sql.exec(
          `INSERT OR IGNORE INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
           VALUES ('g1', 't0', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
          start,
          start + 3600,
        );
        return gameCandidates(core, Math.floor(Date.now() / 1000)).map(
          (game) => game.channel_id,
        );
      });
    expect(await channels()).toEqual([null]);
    answer();
    await runDurableObjectAlarm(workshop());
    expect(await channels()).toEqual([own]);
  });
  it("never posts to another server's alerts channel, and the scrub clears it", async () => {
    await legacy({ team: { alertsChannelId: foreign } });
    await inside((core) => {
      expect(resolveChannel(core, "team.leagueAlerts")).toEqual({ none: true });
      expect(createAlert(core, "a:1", "stopped:x", 1_000)).toBe(false);
    });
    answer();
    await runDurableObjectAlarm(workshop());
    await inside((core) => {
      expect(
        core.storage.kv.get<{ team: Record<string, unknown> }>("settings")?.team
          .alertsChannelId,
      ).toBe("");
      expect(createAlert(core, "a:2", "stopped:x", 2_000)).toBe(false);
      expect(alertPosts(core)).toEqual([]);
    });
    expect(
      outbound.mock.calls.some(([input]) =>
        String(input).includes(`/channels/${foreign}/messages`),
      ),
    ).toBe(false);
  });
  it("an own channel waits for the scrub, then posts again", async () => {
    await legacy({ team: { alertsChannelId: own } });
    await inside((core) =>
      expect(createAlert(core, "a:1", "stopped:x", 1_000)).toBe(false),
    );
    answer();
    await runDurableObjectAlarm(workshop());
    await inside((core) => {
      expect(resolveChannel(core, "team.leagueAlerts")).toMatchObject({
        channelId: own,
      });
      expect(createAlert(core, "a:2", "stopped:y", 2_000)).toBe(true);
      expect(alertPosts(core)).toEqual([{ channel_id: own }]);
    });
  });
  it("reads five channels a tick; a restart and a duplicate alarm end in the same state", async () => {
    const teams = [own, nextId(), nextId(), nextId(), nextId(), foreign];
    await legacy(
      { announcementsChannelId: own, team: { gamesChannelId: foreign } },
      teams,
    );
    answer();
    await runDurableObjectAlarm(workshop());
    expect(channelReads()).toBe(5);
    await evictDurableObject(workshop());
    vi.setSystemTime(Date.now() + 2_000);
    for (let i = 0; i < 2; i++)
      await runInDurableObject(workshop(), (instance) => instance.alarm());
    const end = await stored();
    expect(end.scrub).toBe("done");
    expect(end.settings).toMatchObject({
      announcementsChannelId: own,
      team: { gamesChannelId: "" },
    });
    expect(end.teams).toEqual(
      teams.map((channel, n) => ({
        id: `t${n}`,
        channel_id: channel === foreign ? null : channel,
      })),
    );
    await inside((core) => {
      for (const n of [0, 1, 2, 3, 4])
        expect(channelOf(resolveChannel(core, "team.channel", `t${n}`))).toBe(
          teams[n],
        );
      expect(channelOf(resolveChannel(core, "team.channel", "t5"))).toBe(own);
    });
    expect(channelReads()).toBe(teams.length);
    await runInDurableObject(workshop(), (instance) => instance.alarm());
    expect(await stored()).toEqual(end);
    expect(channelReads()).toBe(teams.length);
  });
  it("a rate limit leaves the channel unchecked and stored, and retries later", async () => {
    await legacy({ team: { alertsChannelId: own } });
    answer(() => 429);
    await runDurableObjectAlarm(workshop());
    await inside((core) => {
      expect(resolveChannel(core, "team.leagueAlerts")).toEqual({ none: true });
      expect(
        core.storage.kv.get<{ team: Record<string, unknown> }>("settings")?.team
          .alertsChannelId,
      ).toBe(own);
      expect(
        core.storage.kv.get<{ next: number }>("slot-scrub")?.next,
      ).toBeGreaterThanOrEqual(Date.now() + 60_000);
    });
    answer(() => 503);
    vi.setSystemTime(Date.now() + 61_000);
    await runInDurableObject(workshop(), (instance) => instance.alarm());
    await inside((core) =>
      expect(resolveChannel(core, "team.leagueAlerts")).toEqual({ none: true }),
    );
    answer();
    vi.setSystemTime(Date.now() + 61_000);
    await runInDurableObject(workshop(), (instance) => instance.alarm());
    await inside((core) =>
      expect(resolveChannel(core, "team.leagueAlerts")).toMatchObject({
        channelId: own,
      }),
    );
  });

  const csrf = "test-csrf-token";
  const post = async (path: string, body: object) =>
    SELF.fetch(`https://sharpen.example${path}`, {
      method: "POST",
      headers: {
        Cookie: `sharpen_session=${await signCookie({ id: userId, name: "Operator", csrf, expires: Date.now() + 600000 }, "test-session-secret-at-least-32-characters")}`,
        "X-Sharpen-Guild": guildId,
        Origin: "https://sharpen.example",
        "X-CSRF-Token": csrf,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ requestId: crypto.randomUUID(), ...body }),
    });
  /** Every request that would post, edit or pin in a channel (the scrub's read is not one). */
  const writesTo = (channel: string) =>
    outbound.mock.calls.filter(([input]) =>
      String(input).includes(`/channels/${channel}/`),
    );
  /** Main left League alerts in another server's channel, with one alert queued and one posted. */
  const mainShaped = async () => {
    await legacy({ team: { alertsChannelId: foreign } }, [], false);
    await queued(foreign, true);
    expect(await activeIn(foreign)).toHaveLength(2);
    // The deploy: the next wake runs the new constructor.
    await evictDurableObject(workshop());
  };
  const replaceWithOwn = async () => {
    answer();
    const saved = await post("/api/settings", {
      action: "settings-section",
      section: "channels",
      values: { alertsChannelId: own },
    });
    expect(saved.status).toBe(200);
  };
  const ownAlertGoesOut = async () => {
    await inside((core) =>
      expect(
        createAlert(
          core,
          `league:stopped:khl:refused:${nextId()}`,
          "stopped:khl:refused",
          Date.now(),
        ),
      ).toBe(true),
    );
    await inside((core) =>
      core.storage.sql.exec(
        "UPDATE posts SET publish_at = 0, next_attempt = 0 WHERE active = 1",
      ),
    );
    vi.setSystemTime(Date.now() + 61_000);
    await runInDurableObject(workshop(), (instance) => instance.alarm());
    expect(
      sends(own).filter(([, init]) => init?.method === "POST"),
    ).toHaveLength(1);
  };
  it("a foreign channel replaced by the first request after the deploy never gets a post or an edit, and the scrub turns its posts off", async () => {
    await mainShaped();
    await replaceWithOwn();
    expect(writesTo(foreign)).toEqual([]);
    await runDurableObjectAlarm(workshop());
    vi.setSystemTime(Date.now() + 61_000);
    await runInDurableObject(workshop(), (instance) => instance.alarm());
    expect(writesTo(foreign)).toEqual([]);
    expect(await activeIn(foreign)).toEqual([]);
    await ownAlertGoesOut();
    expect(writesTo(foreign)).toEqual([]);
  });
  it("the same when the alarm is the first wake after the deploy", async () => {
    await mainShaped();
    answer(() => 503);
    await runDurableObjectAlarm(workshop());
    await replaceWithOwn();
    vi.setSystemTime(Date.now() + 61_000);
    await runInDurableObject(workshop(), (instance) => instance.alarm());
    expect(writesTo(foreign)).toEqual([]);
    expect(await activeIn(foreign)).toEqual([]);
    await ownAlertGoesOut();
    expect(writesTo(foreign)).toEqual([]);
  });
  it("a restart between the snapshot and the scrub, and a duplicate alarm, end in the same state", async () => {
    await mainShaped();
    await replaceWithOwn();
    await evictDurableObject(workshop());
    vi.setSystemTime(Date.now() + 61_000);
    for (let i = 0; i < 2; i++)
      await runInDurableObject(workshop(), (instance) => instance.alarm());
    const end = await stored();
    const pending = () => inside((core) => core.storage.kv.get("slot-pending"));
    const left = await pending();
    expect(left).toEqual([]);
    await evictDurableObject(workshop());
    await runInDurableObject(workshop(), (instance) => instance.alarm());
    expect(await stored()).toEqual(end);
    expect(await pending()).toEqual(left);
    expect(writesTo(foreign)).toEqual([]);
    expect(await activeIn(foreign)).toEqual([]);
  });
  it("an accepted team-channel suggestion is verified, and a game card posts there", async () => {
    await legacy({}, [], false);
    await inside((core) => {
      core.storage.sql.exec("INSERT INTO teams (id, name) VALUES ('t0', 't0')");
      core.storage.sql.exec(
        "INSERT INTO link_suggestions (kind, subject_id, target_ref, confidence, evidence, source, created_at) VALUES ('team-channel', 't0', ?, 1, '[\"name\"]', 'system', 0)",
        suggested,
      );
    });
    answer();
    const accepted = await post("/api/profile-action", {
      action: "team-suggestions-accept",
      items: [{ kind: "team-channel", teamId: "t0", targetRef: suggested }],
    });
    expect(await accepted.json()).toMatchObject({ applied: 1 });
    const start = Math.floor(Date.now() / 1000) + 36_000;
    await inside((core) => {
      core.storage.sql.exec(
        `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
         VALUES ('g1', 't0', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
        start,
        start + 3600,
      );
      expect(
        gameCandidates(core, Math.floor(Date.now() / 1000)).map(
          (game) => game.channel_id,
        ),
      ).toEqual([suggested]);
    });
  });
  it("a suggested channel that is not in this server is not accepted", async () => {
    await legacy({}, [], false);
    await inside((core) => {
      core.storage.sql.exec("INSERT INTO teams (id, name) VALUES ('t0', 't0')");
      core.storage.sql.exec(
        "INSERT INTO link_suggestions (kind, subject_id, target_ref, confidence, evidence, source, created_at) VALUES ('team-channel', 't0', ?, 1, '[\"name\"]', 'system', 0)",
        foreign,
      );
    });
    answer();
    const accepted = await post("/api/profile-action", {
      action: "team-suggestions-accept",
      ownChannels: [foreign],
      items: [{ kind: "team-channel", teamId: "t0", targetRef: foreign }],
    });
    expect(await accepted.json()).toMatchObject({ applied: 0 });
  });

  /** The scrub has finished and nothing is verified: only the sender's own check stands. */
  const scrubbed = () =>
    inside((core) => {
      core.storage.kv.put("settings", {});
      core.storage.kv.put("slot-pending", []);
      core.storage.kv.put("slot-scrub", "done");
      core.storage.kv.delete("slot-verified");
    });
  /** Queued posts in a channel no slot stores, as a row an older Worker left. */
  const unlisted = async (channel: string, sent = false) => {
    await legacy({ team: { alertsChannelId: channel } }, [], false);
    await queued(channel, sent);
    if (sent)
      await inside((core) =>
        core.storage.sql.exec(
          "UPDATE posts SET pin = 1 WHERE message_id IS NOT NULL",
        ),
      );
    await scrubbed();
  };
  const tick = async () => {
    vi.setSystemTime(Date.now() + 61_000);
    await runInDurableObject(workshop(), (instance) => instance.alarm());
  };
  const posted = (channel: string) =>
    sends(channel).filter(([, init]) => init?.method === "POST");
  it("a session made before checks, whose channel is in another server, is never reposted there", async () => {
    await legacy({ announcementsChannelId: own }, [], false);
    await inside((core) => {
      core.storage.kv.put("slot-pending", []);
      core.storage.kv.put("slot-scrub", "done");
      core.storage.kv.put("slot-verified", [own]);
    });
    answer();
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "schedule",
      sessions: [
        { date: "2030-01-08", time: "18:00", description: "Game", slots: 3 },
      ],
    });
    const sessionId = await inside((core) => {
      core.storage.sql.exec(
        "UPDATE sessions SET config = json_set(config, '$.channelId', ?)",
        foreign,
      );
      core.storage.sql.exec(
        "UPDATE posts SET channel_id = ?, active = 0, message_id = NULL, publish_at = 0 WHERE kind = 'session'",
        foreign,
      );
      return core.storage.sql
        .exec<{ id: string }>("SELECT id FROM sessions")
        .one().id;
    });
    const repost = () =>
      workshop().mutate(admin, guildId, {
        requestId: crypto.randomUUID(),
        action: "post-repost",
        sessionId,
      });
    await repost();
    await tick();
    await tick();
    expect(writesTo(foreign)).toEqual([]);
    expect(await activeIn(foreign)).toEqual([]);
    expect(
      await inside(
        (core) =>
          core.storage.sql
            .exec<{ channel: string }>(
              "SELECT json_extract(config, '$.channelId') AS channel FROM sessions",
            )
            .one().channel,
      ),
    ).toBe("");
    expect(
      await runInDurableObject(workshop(), (instance) =>
        instance
          .mutate(admin, guildId, {
            requestId: crypto.randomUUID(),
            action: "post-repost",
            sessionId,
          })
          .then(
            () => "",
            (error: Error) => error.message,
          ),
      ),
    ).toBe("Choose a Discord channel.");
    await tick();
    expect(writesTo(foreign)).toEqual([]);
  });
  it("a post in an unchecked own channel is checked once on its first send and sent once", async () => {
    expectLogs("discord_delivery_retry");
    await unlisted(own);
    let failed = false;
    outbound.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith(`/channels/${own}`))
        return Response.json({ id: own, type: 0, guild_id: guildId });
      if (init?.method === "POST" && !failed) {
        failed = true;
        return Response.json({ retry_after: 1 }, { status: 503 });
      }
      return Response.json({ id: nextId() });
    });
    await runInDurableObject(workshop(), (instance) => instance.alarm());
    expect(channelReads()).toBe(1);
    expect(posted(own)).toHaveLength(1);
    await evictDurableObject(workshop());
    await tick();
    await tick();
    await evictDurableObject(workshop());
    await tick();
    expect(channelReads()).toBe(1);
    expect(posted(own)).toHaveLength(2);
    expect(await activeIn(own)).toHaveLength(1);
  });
  it("a post in an unchecked channel of another server is never sent, edited or pinned", async () => {
    await unlisted(foreign, true);
    expect(await activeIn(foreign)).toHaveLength(2);
    answer();
    await runInDurableObject(workshop(), (instance) => instance.alarm());
    await tick();
    expect(writesTo(foreign)).toEqual([]);
    expect(await activeIn(foreign)).toEqual([]);
  });
  it("the sender itself writes nothing to an unverified channel when reached without the delivery check", async () => {
    await unlisted(foreign, true);
    answer();
    outbound.mockClear();
    await runInDurableObject(workshop(), async (instance, state) => {
      const rows = state.storage.sql
        .exec<Post>("SELECT * FROM posts WHERE active = 1")
        .toArray();
      expect(rows).toHaveLength(2);
      for (const row of rows)
        await (
          instance as unknown as { publish(post: Post): Promise<void> }
        ).publish(row);
    });
    expect(writesTo(foreign)).toEqual([]);
  });
  it("a rate limit on the check leaves the post queued, and it is sent later", async () => {
    await unlisted(own);
    answer(() => 429);
    await runInDurableObject(workshop(), (instance) => instance.alarm());
    expect(posted(own)).toEqual([]);
    expect(await activeIn(own)).toHaveLength(1);
    answer();
    await tick();
    expect(posted(own)).toHaveLength(1);
    await tick();
    expect(posted(own)).toHaveLength(1);
  });
});
