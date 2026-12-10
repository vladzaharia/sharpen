import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { recordVerified, teamPostChannel } from "../src/core/slots";
import { teamModule } from "../src/team/module";
import { cardPostId, followChannels, planGamePosts } from "../src/team/posts";
import { planResultPosts, resultPostId } from "../src/team/result";
import { admin, channelId, workshop } from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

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
  it("the message sent to the old channel is deleted and the post goes to the new one", async () => {
    await seed({ games: gamesSlot });
    await plan();
    await inServer((_, sql) => sql.exec("UPDATE posts SET publish_at = 0"));
    let storage: DurableObjectStorage | undefined;
    await runInDurableObject(workshop(), (_, state) => {
      storage = state.storage;
      state.storage.setAlarm(Date.now());
    });
    const calls: string[] = [];
    let n = 0;
    outbound.mockReset().mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname.replace("/api/v10", "");
      calls.push(`${init?.method ?? "GET"} ${path}`);
      if (init?.method === "POST" && path.endsWith("/messages")) {
        // The team picks its own channel while the POST is out.
        if (path.includes(gamesSlot) && n++ === 0) {
          storage?.sql.exec(
            "UPDATE teams SET channel_id = ?, channel_confirmed_at = 1 WHERE id = 't1'",
            own,
          );
          followChannels({ storage } as Core);
        }
        return Response.json({ id: `2000000000000000${++n}` });
      }
      return Response.json({ id: "1" });
    });
    await runDurableObjectAlarm(workshop());
    const rows = await inServer((_, sql) =>
      sql
        .exec<{ id: string; channel_id: string; message_id: string | null }>(
          "SELECT id, channel_id, message_id FROM posts WHERE id = ?",
          cardPostId("g-t1"),
        )
        .toArray(),
    );
    // No message is recorded against a channel it was not sent to.
    expect(rows[0]?.channel_id).toBe(own);
    expect(
      calls.some((c) => c.startsWith("DELETE") && c.includes(gamesSlot)),
    ).toBe(true);
    if (rows[0]?.message_id)
      expect(calls.some((c) => c.includes(`${own}/messages`))).toBe(true);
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
