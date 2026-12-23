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
import type { Access } from "../src/core/access";
import { postNonce } from "../src/core/delivery";
import type { Core } from "../src/core/module";
import { recordVerified, teamPostChannel } from "../src/core/slots";
import type { Settings } from "../src/settings";
import { teamModule } from "../src/team/module";
import { cardPostId, followChannels, planGamePosts } from "../src/team/posts";
import { planResultPosts, resultPostId } from "../src/team/result";
import { teamLinks } from "../src/team-links";
import { admin, channelId, sentJson, workshop } from "./helpers";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

// By day: at night a message waits for the morning.
beforeEach(() => vi.setSystemTime(new Date("2030-01-01T20:00:00Z")));

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const DAY = 86400;
const own = channelId;
const gamesSlot = "100000000000000091";
const announce = "100000000000000092";
const role = "100000000000000031";
const nowSeconds = () => Math.floor(Date.now() / 1000);

const inServer = <T>(run: (core: Core, sql: SqlStorage) => T | Promise<T>) =>
  runInDurableObject(workshop(), async (_, state) =>
    run({ storage: state.storage } as Core, state.storage.sql),
  );

/** Two teams with roles and a game each; settings name the slots given. */
async function seed(slots: { games?: string; announce?: string } = {}) {
  await inServer((core, sql) => {
    for (const [id, name] of [
      ["t1", "Blue Team"],
      ["t2", "Red Team"],
    ]) {
      sql.exec("INSERT INTO teams (id, name) VALUES (?, ?)", id, name);
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        id,
        `${role}${id}`,
      );
      sql.exec(
        `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
        `g-${id}`,
        id,
        nowSeconds() + DAY,
        nowSeconds() + DAY + 3600,
      );
    }
    recordVerified(core.storage, [own, gamesSlot, announce]);
  });
  await slotSettings(slots);
}

const slotSettings = (slots: { games?: string; announce?: string }) =>
  runInDurableObject(workshop(), (_, state) => {
    const stored = state.storage.kv.get<Record<string, unknown>>("settings");
    state.storage.kv.put("settings", {
      ...stored,
      timeZone: "America/Los_Angeles",
      captainRoleId: "",
      alternateRoleId: "",
      announcementsChannelId: slots.announce ?? "",
      team: {
        quietStart: "22:00",
        quietEnd: "08:00",
        gamesChannelId: slots.games ?? "",
      },
    });
    state.storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
  });

const setOwn = (teamId: string, channel: string | null) =>
  inServer((_, sql) =>
    sql.exec(
      "UPDATE teams SET channel_id = ?, channel_confirmed_at = ? WHERE id = ?",
      channel,
      channel ? 1 : null,
      teamId,
    ),
  );
const plan = () => inServer((core) => planGamePosts(core, nowSeconds()));
const post = (teamId: string) =>
  inServer(
    (_, sql) =>
      sql
        .exec<{ channel_id: string; active: number; revision: number }>(
          "SELECT channel_id, active, revision FROM posts WHERE id = ?",
          cardPostId(`g-${teamId}`),
        )
        .toArray()[0],
  );

describe("game posts fall back to the Games channel", () => {
  it("a team's own channel first, then Game posts, then Announcements, else nowhere", async () => {
    await seed({ games: gamesSlot, announce });
    await setOwn("t1", own);
    expect(await plan()).toBe(2);
    expect((await post("t1"))?.channel_id).toBe(own);
    expect((await post("t2"))?.channel_id).toBe(gamesSlot);
    await slotSettings({ announce });
    await plan();
    expect((await post("t2"))?.channel_id).toBe(announce);
    await slotSettings({});
    await plan();
    expect((await post("t2"))?.active).toBe(0);
    expect((await post("t1"))?.channel_id).toBe(own);
    const dashboard = await workshop().dashboard(admin);
    expect(dashboard.teamModule.noChannel).toEqual(["Red Team"]);
  });

  it("with nothing set, nothing is posted", async () => {
    await seed();
    expect(await plan()).toBe(0);
    expect(await post("t1")).toBeUndefined();
    expect(await inServer((core) => teamPostChannel(core, "t1"))).toBeNull();
  });

  it("the page and the sender read the same channel and say where it came from", async () => {
    await seed({ games: gamesSlot });
    await setOwn("t1", own);
    expect(await inServer((core) => teamPostChannel(core, "t1"))).toEqual({
      channelId: own,
      via: "team.channel",
    });
    expect(await inServer((core) => teamPostChannel(core, "t2"))).toEqual({
      channelId: gamesSlot,
      via: "team.games",
    });
    const links = (await workshop().teamLinks(admin)).links;
    expect(links.find((link) => link.id === "t2")?.effective).toEqual({
      channelId: gamesSlot,
      via: "team.games",
    });
  });
});

describe("teams sharing a channel", () => {
  it("two teams in the Games channel post there and clearing one leaves the other alone", async () => {
    await seed({ games: gamesSlot });
    await plan();
    expect((await post("t1"))?.channel_id).toBe(gamesSlot);
    expect((await post("t2"))?.channel_id).toBe(gamesSlot);
    await setOwn("t1", own);
    await plan();
    const other = await post("t2");
    expect((await post("t1"))?.channel_id).toBe(own);
    // Clearing t1's channel sends only t1's post back; t2's post is untouched.
    await setOwn("t1", null);
    await plan();
    expect((await post("t1"))?.channel_id).toBe(gamesSlot);
    expect(await post("t2")).toEqual(other);
  });

  it("a sent post stays where it was sent", async () => {
    await seed({ games: gamesSlot });
    await plan();
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE posts SET message_id = 'm1' WHERE id = ?",
        cardPostId("g-t1"),
      ),
    );
    await setOwn("t1", own);
    await plan();
    expect((await post("t1"))?.channel_id).toBe(gamesSlot);
  });

  it("a duplicate tick posts once, and a restart resumes with the same rows", async () => {
    await seed({ games: gamesSlot });
    expect(await plan()).toBe(2);
    expect(await plan()).toBe(0);
    await inServer((_, sql) =>
      sql.exec("UPDATE posts SET active = 0 WHERE id = ?", cardPostId("g-t2")),
    );
    await slotSettings({ announce });
    await plan();
    const resumed = await post("t2");
    expect(resumed?.active).toBe(1);
    expect(resumed?.channel_id).toBe(announce);
    expect(
      await inServer(
        (_, sql) =>
          sql
            .exec("SELECT COUNT(*) AS n FROM posts WHERE module = 'team'")
            .one().n,
      ),
    ).toBe(2);
  });
});

describe("a post in flight when its channel changes", () => {
  const STRAY = "20000000000000099";
  /** The first POST to the games channel moves the team to its own channel while it is out. `onDelete` answers DELETEs. */
  async function moveWhileSending(onDelete: () => Response) {
    await seed({ games: gamesSlot });
    await plan();
    await inServer((_, sql) => sql.exec("UPDATE posts SET publish_at = 0"));
    let storage: DurableObjectStorage | undefined;
    await runInDurableObject(workshop(), (_, state) => {
      storage = state.storage;
      state.storage.setAlarm(Date.now());
    });
    const calls: string[] = [];
    let sent = 0;
    let moved = false;
    outbound.mockReset().mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname.replace("/api/v10", "");
      calls.push(`${init?.method ?? "GET"} ${path}`);
      if (init?.method === "POST" && path.endsWith("/messages")) {
        if (path.includes(gamesSlot) && !moved) {
          moved = true;
          storage?.sql.exec(
            "UPDATE teams SET channel_id = ?, channel_confirmed_at = 1 WHERE id = 't1'",
            own,
          );
          followChannels({ storage } as Core);
          return Response.json({ id: STRAY });
        }
        return Response.json({ id: `2000000000000001${++sent}` });
      }
      if (init?.method === "DELETE") return onDelete();
      return Response.json({ id: "1" });
    });
    return calls;
  }
  const tick = async () => {
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.setAlarm(Date.now()),
    );
    await runDurableObjectAlarm(workshop());
  };
  const state = () =>
    inServer((_, sql) => ({
      post: sql
        .exec<{
          active: number;
          channel_id: string;
          message_id: string | null;
          send_channel: string | null;
        }>(
          "SELECT active, channel_id, message_id, send_channel FROM posts WHERE id = ?",
          cardPostId("g-t1"),
        )
        .one(),
      strays: sql
        .exec<{ message_id: string; channel_id: string; attempts: number }>(
          "SELECT message_id, channel_id, attempts FROM post_strays",
        )
        .toArray(),
    }));

  it("records the stray in the same step, then deletes it and posts in the new channel", async () => {
    const calls = await moveWhileSending(() => Response.json({}));
    await runDurableObjectAlarm(workshop());
    const first = await state();
    expect(first.strays).toEqual([
      { message_id: STRAY, channel_id: gamesSlot, attempts: 0 },
    ]);
    expect(first.post.message_id).toBeNull();
    expect(first.post.active).toBe(1);
    await tick();
    const after = await state();
    expect(calls).toContain(`DELETE /channels/${gamesSlot}/messages/${STRAY}`);
    expect(after.strays).toEqual([]);
    expect(after.post.channel_id).toBe(own);
    expect(after.post.message_id).toMatch(/^2000000000000001/);
    expect(after.post.send_channel).toBeNull();
    expect(calls).toContain(`POST /channels/${own}/messages`);
  });

  it("keeps the stray for another try when the delete fails, and the post still goes out", async () => {
    expectLogs("discord_delivery_retry");
    const calls = await moveWhileSending(
      () => new Response("{}", { status: 500 }),
    );
    await runDurableObjectAlarm(workshop());
    await tick();
    const after = await state();
    expect(after.strays).toHaveLength(1);
    expect(after.strays[0]?.attempts).toBe(1);
    expect(after.post.active).toBe(1);
    expect(after.post.channel_id).toBe(own);
    expect(after.post.message_id).toMatch(/^2000000000000001/);
    expect(calls.filter((c) => c.startsWith("DELETE"))).toHaveLength(1);
  });

  it("clears the stray when the message is already gone", async () => {
    await moveWhileSending(() => new Response("{}", { status: 404 }));
    await runDurableObjectAlarm(workshop());
    await tick();
    const after = await state();
    expect(after.strays).toEqual([]);
    expect(after.post.message_id).toMatch(/^2000000000000001/);
  });

  it("drops a stray at once on a permanent refusal, and the post is unaffected", async () => {
    expectLogs("post_stray_dropped");
    const calls = await moveWhileSending(
      () => new Response("{}", { status: 403 }),
    );
    await runDurableObjectAlarm(workshop());
    await tick();
    const after = await state();
    expect(after.strays).toEqual([]);
    expect(after.post.active).toBe(1);
    expect(after.post.message_id).toMatch(/^2000000000000001/);
    await tick();
    expect(calls.filter((c) => c.startsWith("DELETE"))).toHaveLength(1);
  });

  it("drops a stray after 20 failed tries", async () => {
    expectLogs("discord_delivery_retry", "post_stray_dropped");
    const calls = await moveWhileSending(
      () => new Response("{}", { status: 500 }),
    );
    await runDurableObjectAlarm(workshop());
    for (let i = 0; i < 25; i++) {
      await inServer((_, sql) =>
        sql.exec("UPDATE post_strays SET next_attempt = 0"),
      );
      await tick();
    }
    expect((await state()).strays).toEqual([]);
    expect(calls.filter((c) => c.startsWith("DELETE"))).toHaveLength(20);
  });

  it("a tick delivered twice posts once", async () => {
    const calls = await moveWhileSending(() => Response.json({}));
    await runDurableObjectAlarm(workshop());
    await tick();
    await tick();
    expect(
      calls.filter((c) => c === `POST /channels/${own}/messages`),
    ).toHaveLength(1);
    expect(calls.filter((c) => c.startsWith("DELETE"))).toHaveLength(1);
  });

  describe("restart mid-send to a channel the post has left", () => {
    const BOT = "100000000000000001";
    const setup = async () => {
      await seed({ games: gamesSlot });
      await plan();
      await inServer((_, sql) => {
        sql.exec(
          "UPDATE teams SET channel_id = ?, channel_confirmed_at = 1 WHERE id = 't1'",
          own,
        );
        sql.exec(
          "UPDATE posts SET publish_at = 0, send_channel = ? WHERE id = ?",
          gamesSlot,
          cardPostId("g-t1"),
        );
      });
      await inServer((core) => followChannels(core));
      return postNonce(cardPostId("g-t1"), 0, gamesSlot);
    };
    const sendChannel = () =>
      inServer(
        (_, sql) =>
          sql
            .exec<{ send_channel: string | null }>(
              "SELECT send_channel FROM posts WHERE id = ?",
              cardPostId("g-t1"),
            )
            .one().send_channel,
      );
    const card = (customId: string) => [
      { type: 1, components: [{ type: 2, custom_id: customId }] },
    ];
    /** A mock of Discord: the old channel's history is `history`; reads of it answer with `read`. */
    const discord = (
      history: Record<string, unknown>[],
      read: () => Response | Promise<Response> = () => Response.json(history),
    ) => {
      const calls: string[] = [];
      const bodies: Record<string, unknown>[] = [];
      outbound.mockReset().mockImplementation(async (url, init) => {
        const path = new URL(String(url)).pathname.replace("/api/v10", "");
        calls.push(`${init?.method ?? "GET"} ${path}`);
        if (
          init?.method === "GET" &&
          path === `/channels/${gamesSlot}/messages`
        )
          return read();
        if (init?.method === "POST") {
          bodies.push(sentJson(init.body));
          return Response.json({
            id: "20000000000000100",
            channel_id: path.split("/")[2],
          });
        }
        return Response.json({});
      });
      return { calls, bodies };
    };
    const reads = (calls: string[]) =>
      calls.filter((c) => c === `GET /channels/${gamesSlot}/messages`);

    it("finds the bot's own message by nonce, takes it down, and sends nothing else", async () => {
      const nonce = await setup();
      const { calls, bodies } = discord([
        { id: "1", nonce: "other", author: { id: BOT } },
        { id: STRAY, nonce, author: { id: BOT } },
      ]);
      await tick();
      await tick();
      const after = await state();
      expect(reads(calls)).toHaveLength(1);
      expect(calls).toContain(
        `DELETE /channels/${gamesSlot}/messages/${STRAY}`,
      );
      // By day the other team's card is due too: it is the only other send.
      expect(bodies.map((body) => body.nonce)).toEqual([
        await postNonce(cardPostId("g-t1"), 0, own),
        expect.any(String),
      ]);
      expect(JSON.stringify(bodies[1])).toContain("tm:game:g-t2:in");
      expect(after.strays).toEqual([]);
      expect(after.post.message_id).toBe("20000000000000100");
      expect(await sendChannel()).toBeNull();
    });

    it("finds it by the post's own control ids when the nonce is not returned", async () => {
      await setup();
      const { calls } = discord([
        { id: STRAY, author: { id: BOT }, components: card("tm:game:g-t1:in") },
      ]);
      await tick();
      await tick();
      expect(calls).toContain(
        `DELETE /channels/${gamesSlot}/messages/${STRAY}`,
      );
    });

    it("never takes down another author's message or another post's live one", async () => {
      expectLogs("post_stray_unknown");
      const nonce = await setup();
      await inServer((_, sql) =>
        sql.exec(
          "INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, message_id, active) VALUES ('keep', 'game', ?, ?, 0, 0, 'team', ?, 0)",
          gamesSlot,
          Date.now() + 1e9,
          "3",
        ),
      );
      const { calls } = discord([
        { id: "2", nonce, author: { id: "100000000000000999" } },
        { id: "3", author: { id: BOT }, components: card("tm:game:g-t1:in") },
      ]);
      await tick();
      await tick();
      expect(calls.some((c) => c.startsWith("DELETE"))).toBe(false);
      expect((await state()).strays).toEqual([]);
    });

    it("keeps the intent until the outcome, and a nonce is per channel", async () => {
      const nonce = await setup();
      let during: string | null = "unread";
      discord([{ id: STRAY, nonce, author: { id: BOT } }], async () => {
        during = await sendChannel();
        return Response.json([{ id: STRAY, nonce, author: { id: BOT } }]);
      });
      await tick();
      expect(during).toBe(gamesSlot);
      expect(await sendChannel()).toBeNull();
      expect(nonce).not.toBe(await postNonce(cardPostId("g-t1"), 0, own));
    });

    it("waits while the old channel is held, and finds the message once it is free", async () => {
      const nonce = await setup();
      await inServer((core) => {
        core.storage.kv.put(`channelHold:${gamesSlot}`, Date.now() + 60_000);
      });
      const { calls } = discord([{ id: STRAY, nonce, author: { id: BOT } }]);
      await tick();
      expect(reads(calls)).toEqual([]);
      expect(await sendChannel()).toBe(gamesSlot);
      await inServer((core) => {
        core.storage.kv.delete(`channelHold:${gamesSlot}`);
        core.storage.sql.exec("UPDATE posts SET next_attempt = 0");
      });
      await tick();
      await tick();
      expect(calls).toContain(
        `DELETE /channels/${gamesSlot}/messages/${STRAY}`,
      );
    });

    it("a 429 on the old channel holds it and keeps the intent", async () => {
      await setup();
      const { calls } = discord([], () =>
        Response.json(
          { retry_after: 30, global: false },
          { status: 429, headers: { "retry-after": "30" } },
        ),
      );
      await tick();
      expect(await sendChannel()).toBe(gamesSlot);
      expect((await state()).post.message_id).toBeNull();
      await tick();
      expect(reads(calls)).toHaveLength(1);
    });

    it("a deleted old channel, or no match, leaves the post to go out", async () => {
      expectLogs("post_stray_unknown");
      await setup();
      discord([], () => new Response("{}", { status: 404 }));
      await tick();
      await tick();
      const after = await state();
      expect(after.strays).toEqual([]);
      expect(after.post.message_id).toBe("20000000000000100");
      expect(await sendChannel()).toBeNull();
    });

    it("a post whose send failed outright, then moved, is not looked for", async () => {
      expectLogs("picture_refused", "post_unavailable");
      await seed({ games: gamesSlot });
      await plan();
      const { calls } = discord([]);
      // The card with its picture, and then the words alone.
      const refused = async () => new Response("{}", { status: 400 });
      outbound.mockImplementationOnce(refused).mockImplementationOnce(refused);
      await inServer((_, sql) =>
        sql.exec("UPDATE posts SET publish_at = 0, next_attempt = 0"),
      );
      await tick();
      expect(await sendChannel()).toBeNull();
      await setOwn("t1", own);
      await inServer((core) => followChannels(core));
      await inServer((_, sql) => sql.exec("UPDATE posts SET next_attempt = 0"));
      await tick();
      expect(reads(calls)).toHaveLength(0);
    });

    it("a message that lands in another channel is a stray, never the post", async () => {
      await seed({ games: gamesSlot });
      await plan();
      outbound.mockReset().mockImplementation(async (url, init) => {
        void url;
        if (init?.method === "POST")
          return Response.json({ id: STRAY, channel_id: "100000000000000099" });
        return Response.json({});
      });
      await inServer((_, sql) => sql.exec("UPDATE posts SET publish_at = 0"));
      await tick();
      const after = await state();
      expect(after.post.message_id).toBeNull();
      expect(after.strays).toEqual([
        { message_id: STRAY, channel_id: "100000000000000099", attempts: 0 },
      ]);
    });

    it("a tick delivered twice reads once", async () => {
      const nonce = await setup();
      const { calls } = discord([{ id: STRAY, nonce, author: { id: BOT } }]);
      await tick();
      await tick();
      await tick();
      expect(reads(calls)).toHaveLength(1);
    });
  });
});

describe("a stopped result post", () => {
  it("comes back in the fallback channel when the team has somewhere to post", async () => {
    await seed();
    await inServer((_, sql) => {
      sql.exec(
        "UPDATE games SET status = 'final', final_at = ? WHERE id = 'g-t1'",
        nowSeconds() - 60,
      );
      sql.exec(
        "INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject, active) VALUES (?, 'game', ?, ?, 0, 0, 'team', 'g-t1', 0)",
        resultPostId("g-t1"),
        own,
        Date.now() + 1e9,
      );
    });
    const row = () =>
      inServer((_, sql) =>
        sql
          .exec<{ active: number; channel_id: string }>(
            "SELECT active, channel_id FROM posts WHERE id = ?",
            resultPostId("g-t1"),
          )
          .one(),
      );
    // Nowhere to post: it stays stopped. Then Game posts is set and the planner brings it back there.
    await inServer((core) => planResultPosts(core, nowSeconds()));
    expect((await row()).active).toBe(0);
    await slotSettings({ games: gamesSlot });
    await inServer((core) => planResultPosts(core, nowSeconds()));
    expect(await row()).toEqual({ active: 1, channel_id: gamesSlot });
  });
});

describe("Teams off", () => {
  it("creates no post, and the page shows no effective channel", async () => {
    await seed({ games: gamesSlot });
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("modules", { team: { on: false, at: 0, by: "t" } }),
    );
    await runDurableObjectAlarm(workshop());
    expect(
      await inServer(
        (_, sql) =>
          sql.exec("SELECT COUNT(*) n FROM posts WHERE module = 'team'").one()
            .n,
      ),
    ).toBe(0);
    const links = (await workshop().teamLinks(admin)).links;
    expect(links.every((link) => link.effective === null)).toBe(true);
  });
});

describe("a server without team tables", () => {
  it("the channel write and the team links read cleanly", async () => {
    await inServer((core, sql) => {
      sql.exec("DROP TABLE IF EXISTS games");
      expect(() => followChannels(core)).not.toThrow();
      const settings = {
        administratorRoleIds: [],
        managerRoleIds: [],
      } as unknown as Settings;
      expect(() =>
        teamLinks(sql, { manager: true } as Access, settings, []),
      ).not.toThrow();
    });
  });
});
