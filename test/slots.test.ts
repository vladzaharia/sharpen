import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { slotHealth } from "../src/channel-permissions";
import type { Core } from "../src/core/module";
import {
  CHANNEL_SLOTS,
  type SlotId,
  setModule,
} from "../src/core/module-registry";
import { channelOf, resolveChannel } from "../src/core/slots";
import { validateSettings } from "../src/settings";
import { createAlert } from "../src/team/league/alerts";
import { admin, guildId, nextId, workshop } from "./helpers";
import { outbound } from "./setup";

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
        for (const slot of CHANNEL_SLOTS.filter((s) => s.scope === "server"))
          expect(channelOf(via(core, slot.id))).toBe(announce);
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
      return Response.json({ permission_overwrites: [] });
    });
  const set = (settings: Record<string, unknown>) =>
    workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings,
    });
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
      return channel?.() ?? Response.json({ permission_overwrites: [] });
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
    expect(await health("team.leagueAlerts")).toBe("missing");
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
