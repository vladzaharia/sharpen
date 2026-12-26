import {
  env,
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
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
import type { Core } from "../src/core/module";
import { recordVerified } from "../src/core/slots";
import {
  alertWakes,
  caThreadNote,
  caUnadded,
  checkThreadAgain,
  dispatchAlerts,
  raiseAlert,
} from "../src/team/alerts";
import { teamModule } from "../src/team/module";
import { admin, guildId, nextId, sentJson, workshop } from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const role = "100000000000000031";
const captainRole = "100000000000000051";
const alternateRole = "100000000000000052";
const teamChannel = "100000000000000003";
const captainsA = "100000000000000081";
const captainsB = "100000000000000082";
const foreign = "100000000000000999";
const [kim, raj, pat] = [
  "100000000000000061",
  "100000000000000062",
  "100000000000000063",
];
const HOUR = 3600;
const nowSeconds = () => Math.floor(Date.now() / 1000);
const text = (value: unknown) => JSON.stringify(value);

const inServer = <T>(run: (core: Core, sql: SqlStorage) => T | Promise<T>) =>
  runInDurableObject(workshop(), async (_, state) => {
    state.storage.kv.put("guild-id", guildId);
    return run(
      {
        storage: state.storage,
        env,
        league: { guildId },
      } as unknown as Core,
      state.storage.sql,
    );
  });

beforeEach(() => {
  vi.setSystemTime(new Date("2030-01-01T18:00:00Z"));
});

const NEEDED = (1n << 10n) | (1n << 11n) | (1n << 36n) | (1n << 38n);
const VIEW = 1n << 10n;

/** Team t1 with a channel, a Captain (Kim), an Alternate (Raj) and a player (Pat). */
const seed = async (options: { channel?: boolean } = {}) => {
  await inServer((core, sql) => {
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      role,
    );
    if (options.channel !== false) {
      sql.exec(
        "UPDATE teams SET channel_id = ?, channel_confirmed_at = 1 WHERE id = 't1'",
        teamChannel,
      );
      recordVerified(core.storage, [teamChannel]);
    }
    for (const [id, name, discord, roles] of [
      ["kim", "Kim", kim, [role, captainRole]],
      ["raj", "Raj", raj, [role, alternateRole]],
      ["pat", "Pat", pat, [role]],
    ] as const) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", id, name);
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        discord,
        id,
        JSON.stringify(roles),
      );
    }
    sql.exec(
      "UPDATE team_game_settings SET min_dressed = 0 WHERE team_id = '*'",
    );
    core.storage.kv.put("settings", {
      timeZone: "America/Los_Angeles",
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      team: { quietStart: "22:00", quietEnd: "08:00" },
    });
  });
};

/** The server's Captains channel: a checked channel, or none. */
const setCaptains = (channel: string) =>
  inServer((core) => {
    const settings = core.storage.kv.get<Record<string, unknown>>("settings");
    const team = (settings?.team ?? {}) as Record<string, unknown>;
    core.storage.kv.put("settings", {
      ...settings,
      team: { ...team, captainsChannelId: channel },
    });
    if (channel) recordVerified(core.storage, [channel]);
  });

let games = 0;
const alertFor = async () => {
  const gameId = `g${++games}`;
  const startsAt = nowSeconds() + 10 * HOUR;
  await inServer((_, sql) => {
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      gameId,
      startsAt,
      startsAt + HOUR,
    );
    sql.exec(
      `INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module, subject)
       VALUES (?, 'game-card', ?, 'm1', ?, 0, 0, 'team', ?)`,
      `game:${gameId}:card`,
      teamChannel,
      (startsAt + 86400) * 1000,
      `game:${gameId}:card`,
    );
  });
  return inServer((core) =>
    raiseAlert(core, {
      kind: "late-out",
      teamId: "t1",
      gameId,
      mention: true,
      title: "Late out",
      lines: ["Was now"],
      now: nowSeconds(),
    }),
  );
};

type Call = { method: string; path: string; body: unknown };
const calls: Call[] = [];
const path = (needle: string | RegExp, method?: string) =>
  calls.filter(
    (c) =>
      (!method || c.method === method) &&
      (typeof needle === "string"
        ? c.path.includes(needle)
        : needle.test(c.path)),
  );

type World = {
  /** Every thread Discord holds, by id. */
  threads: Map<string, { parent: string; archived: boolean }>;
  /** Channels in another server. */
  otherServer: Set<string>;
  /** Channels where the bot cannot see anything. */
  hidden: Set<string>;
  /** `parent:user`: the person cannot see that channel, so Discord refuses to add them. */
  cannotSee: Set<string>;
  /** Channel types other than text, by id. */
  kinds: Map<string, number>;
  made: number;
};
let world: World;
const discord = () => {
  world = {
    threads: new Map(),
    otherServer: new Set([foreign]),
    hidden: new Set(),
    cannotSee: new Set(),
    kinds: new Map(),
    made: 0,
  };
  calls.length = 0;
  outbound.mockImplementation(async (url, init) => {
    const target = String(url).replace("https://discord.com/api/v10", "");
    const method = init?.method ?? "GET";
    const body = init?.body ? sentJson(init.body) : undefined;
    // The channel also gets each game's ticket (captain-ticket.test.ts); these tests follow the thread.
    if (!/ vs Wolves: /.test(JSON.stringify(body ?? "")))
      calls.push({ method, path: target, body });
    if (method === "GET" && /^\/guilds\/\d+\/members\//.test(target))
      return Response.json({ roles: [] });
    if (method === "GET" && target.endsWith("/roles"))
      return Response.json([{ id: guildId, permissions: String(NEEDED) }]);
    const channelId = /^\/channels\/(\d+)$/.exec(target)?.[1];
    if (method === "GET" && channelId) {
      const thread = world.threads.get(channelId);
      if (thread)
        return Response.json({
          id: channelId,
          guild_id: world.otherServer.has(channelId) ? foreign : guildId,
          owner_id: env.DISCORD_APPLICATION_ID,
          parent_id: thread.parent,
          thread_metadata: { archived: thread.archived },
        });
      return Response.json({
        guild_id: world.otherServer.has(channelId)
          ? "100000000000000998"
          : guildId,
        type: world.kinds.get(channelId) ?? 0,
        permission_overwrites: world.hidden.has(channelId)
          ? [{ id: guildId, type: 0, allow: "0", deny: String(VIEW) }]
          : [],
      });
    }
    const parent = /^\/channels\/(\d+)\/threads$/.exec(target)?.[1];
    if (method === "POST" && parent) {
      const id = `20000000000000000${++world.made}`;
      world.threads.set(id, { parent, archived: false });
      return Response.json({ id });
    }
    const member = /^\/channels\/(\d+)\/thread-members\/(\d+)$/.exec(target);
    if (member) {
      const thread = world.threads.get(member[1] as string);
      if (
        method === "PUT" &&
        thread &&
        world.cannotSee.has(`${thread.parent}:${member[2]}`)
      )
        return new Response("{}", { status: 403 });
      return new Response(null, { status: 204 });
    }
    if (method === "POST" && target.endsWith("/messages"))
      return Response.json({ id: nextId() });
    return Response.json({ id: nextId() });
  });
};
const thread1 = "200000000000000001";
const thread2 = "200000000000000002";
const thread3 = "200000000000000003";

const dispatch = () => inServer((core) => dispatchAlerts(core, nowSeconds()));
const alarm = async () => {
  await inServer((core) => core.storage.setAlarm(Date.now()));
  await runDurableObjectAlarm(workshop());
};
const sent = (thread: string) =>
  path(`/channels/${thread}/messages`, "POST").map((c) => text(c.body));

const threadRows = () =>
  inServer((_, sql) =>
    sql
      .exec<{ thread_id: string }>("SELECT thread_id FROM ca_threads")
      .toArray()
      .map((row) => row.thread_id),
  );
const members = () =>
  inServer((_, sql) =>
    sql
      .exec<{ user_id: string }>(
        "SELECT user_id FROM ca_thread_members WHERE team_id = 't1' ORDER BY user_id",
      )
      .toArray()
      .map((row) => row.user_id),
  );
const postsOf = (kind: string) =>
  inServer((_, sql) =>
    sql
      .exec<{
        id: string;
        channel_id: string;
        message_id: string | null;
        generation: number;
        active: number;
      }>(
        "SELECT id, channel_id, message_id, generation, active FROM posts WHERE kind = ? ORDER BY id",
        kind,
      )
      .toArray(),
  );
const notices = () =>
  inServer((_, sql) =>
    sql
      .exec<{ id: string; user_id: string }>(
        "SELECT id, user_id FROM notices WHERE module = 'team' AND id LIKE 'ca:%' AND id NOT LIKE '%:status:%' ORDER BY id",
      )
      .toArray(),
  );
const kv = <T>(key: string) =>
  inServer((core) => core.storage.kv.get<T>(key) ?? null);

/** Team t1 with a working thread in its own channel, the alert posted there. */
const withThreadInTeamChannel = async () => {
  await seed();
  await alertFor();
  discord();
  await dispatch();
  await alarm();
  expect(await threadRows()).toEqual([thread1]);
  expect(world.threads.get(thread1)?.parent).toBe(teamChannel);
  calls.length = 0;
};

describe("where the thread lives", () => {
  it("is in the team's channel while there is no Captains channel", async () => {
    await withThreadInTeamChannel();
    expect(await members()).toEqual([kim, raj]);
  });

  it("is in the Captains channel when one is set, even for a team without a channel", async () => {
    await seed({ channel: false });
    await setCaptains(captainsA);
    await alertFor();
    discord();
    await dispatch();
    expect(path("/threads", "POST").map((c) => c.path)).toEqual([
      `/channels/${captainsA}/threads`,
    ]);
    expect(path("/threads", "POST")[0]?.body).toMatchObject({
      type: 12,
      invitable: false,
      auto_archive_duration: 10080,
      name: "Blue Team C/A",
    });
    expect(await threadRows()).toEqual([thread1]);
    expect(await members()).toEqual([kim, raj]);
    expect((await postsOf("ca-alert"))[0]?.channel_id).toBe(thread1);
    expect(await notices()).toEqual([]);
  });

  it("is a direct message when there is no Captains channel and no team channel", async () => {
    await seed({ channel: false });
    await alertFor();
    discord();
    await dispatch();
    expect(calls).toEqual([]);
    expect((await notices()).map((n) => n.user_id)).toEqual([kim, raj]);
  });

  it("falls back to the team's channel when the bot cannot use the Captains channel", async () => {
    await seed();
    await setCaptains(captainsA);
    await alertFor();
    discord();
    world.hidden.add(captainsA);
    await dispatch();
    expect(path("/threads", "POST").map((c) => c.path)).toEqual([
      `/channels/${teamChannel}/threads`,
    ]);
    // Not asked again on every tick.
    calls.length = 0;
    await dispatch();
    expect(calls).toEqual([]);
    expect(await note()).toBeUndefined();
    // The failed place is looked at again in an hour, not on every wake.
    const wakes = await inServer((core) => alertWakes(core, nowSeconds()));
    expect(wakes.filter((at) => at <= Date.now())).toEqual([]);
    expect(wakes).toContain((nowSeconds() + HOUR) * 1000);
  });

  it("refuses a Captains channel that Discord places in another server", async () => {
    await seed();
    await setCaptains(foreign);
    await alertFor();
    discord();
    await dispatch();
    expect(path(`/channels/${foreign}/threads`, "POST")).toEqual([]);
    expect(path(`/channels/${foreign}/thread-members`)).toEqual([]);
    expect(path("/threads", "POST").map((c) => c.path)).toEqual([
      `/channels/${teamChannel}/threads`,
    ]);
  });

  it("makes no thread in a Captains channel that is not checked, though Discord places it in this server", async () => {
    await seed();
    await inServer((core) => {
      const settings = core.storage.kv.get<Record<string, unknown>>("settings");
      const team = (settings?.team ?? {}) as Record<string, unknown>;
      core.storage.kv.put("settings", {
        ...settings,
        team: { ...team, captainsChannelId: captainsA },
      });
    });
    await alertFor();
    discord();
    await dispatch();
    expect(path(`/channels/${captainsA}/threads`, "POST")).toEqual([]);
    expect(path("/threads", "POST").map((c) => c.path)).toEqual([
      `/channels/${teamChannel}/threads`,
    ]);
  });

  it("is a direct message when the only channel is in another server, and says so to a manager", async () => {
    await seed({ channel: false });
    await setCaptains(foreign);
    await alertFor();
    discord();
    await dispatch();
    expect(path("/threads", "POST")).toEqual([]);
    expect(path("/thread-members/")).toEqual([]);
    expect((await notices()).map((n) => n.user_id)).toEqual([kim, raj]);
    expect(await note()).toBe("channel");
  });
});

const unadded = () => inServer((core) => caUnadded(core, "t1"));
const note = () => inServer((core) => caThreadNote(core, "t1"));

describe("moving the thread", () => {
  it("moves into the Captains channel when it is set", async () => {
    await withThreadInTeamChannel();
    await setCaptains(captainsA);
    await dispatch();
    expect(path("/threads", "POST").map((c) => c.path)).toEqual([
      `/channels/${captainsA}/threads`,
    ]);
    expect(await threadRows()).toEqual([thread2]);
    expect(
      path("/thread-members/", "PUT")
        .map((c) => c.path)
        .sort(),
    ).toEqual([
      `/channels/${thread2}/thread-members/${kim}`,
      `/channels/${thread2}/thread-members/${raj}`,
    ]);
    // The open alert is posted again in the new thread, once.
    const [alert] = await postsOf("ca-alert");
    expect(alert).toMatchObject({
      channel_id: thread2,
      message_id: null,
      active: 1,
    });
    await alarm();
    expect(sent(thread2).filter((m) => m.includes("Late out"))).toHaveLength(1);
    // The old thread is told, with a link to the new one, and is not archived.
    const moved = sent(thread1);
    expect(moved).toHaveLength(1);
    expect(moved[0]).toContain("Captains' messages are in");
    expect(moved[0]).toContain(
      `https://discord.com/channels/${guildId}/${thread2}`,
    );
    expect(path(`/channels/${thread1}`, "PATCH")).toEqual([]);
    expect(await kv("ca-move:t1")).toBeNull();
    // Nothing more happens on later ticks.
    calls.length = 0;
    await dispatch();
    await alarm();
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("moves again when the Captains channel changes", async () => {
    await withThreadInTeamChannel();
    await setCaptains(captainsA);
    await dispatch();
    await alarm();
    expect(await threadRows()).toEqual([thread2]);
    await setCaptains(captainsB);
    await dispatch();
    await alarm();
    expect(await threadRows()).toEqual([thread3]);
    expect(world.threads.get(thread3)?.parent).toBe(captainsB);
    expect(await members()).toEqual([kim, raj]);
    expect(
      sent(thread2).filter((m) => m.includes("Captains' messages are in")),
    ).toHaveLength(1);
    expect(sent(thread3).filter((m) => m.includes("Late out"))).toHaveLength(1);
  });

  it("moves back to the team's channel when the Captains channel is cleared", async () => {
    await withThreadInTeamChannel();
    await setCaptains(captainsA);
    await dispatch();
    await alarm();
    await setCaptains("");
    await dispatch();
    await alarm();
    expect(await threadRows()).toEqual([thread3]);
    expect(world.threads.get(thread3)?.parent).toBe(teamChannel);
    expect(
      sent(thread2).filter((m) => m.includes("Captains' messages are in")),
    ).toHaveLength(1);
    expect(await members()).toEqual([kim, raj]);
  });

  it("empties and forgets the thread when the Captains channel is cleared and the team has no channel", async () => {
    await seed({ channel: false });
    await setCaptains(captainsA);
    const first = await alertFor();
    discord();
    await dispatch();
    expect(await members()).toEqual([kim, raj]);
    // Raj loses Alternate as the Captains channel is cleared.
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE person_id = 'raj'",
        JSON.stringify([role]),
      ),
    );
    await setCaptains("");
    calls.length = 0;
    await dispatch();
    expect(
      path("/thread-members/", "DELETE")
        .map((c) => c.path)
        .sort(),
    ).toEqual([
      `/channels/${thread1}/thread-members/${kim}`,
      `/channels/${thread1}/thread-members/${raj}`,
    ]);
    expect(await threadRows()).toEqual([]);
    expect(await members()).toEqual([]);
    // The alert that was waiting for the thread goes to the Captain by DM; Raj receives nothing.
    const second = await alertFor();
    await dispatch();
    expect((await notices()).map((n) => n.id)).toEqual([
      `ca:${first.id}:${kim}`,
      `ca:${second.id}:${kim}`,
    ]);
    await alarm();
    expect(path("/threads", "POST")).toEqual([]);
    expect(sent(thread1)).toEqual([]);
    const wakes = await inServer((core) => alertWakes(core, nowSeconds()));
    expect(wakes.filter((at) => at <= Date.now())).toEqual([]);
  });

  it("a duplicate tick makes one thread, also when two run together", async () => {
    await withThreadInTeamChannel();
    await setCaptains(captainsA);
    await Promise.all(
      [dispatch(), dispatch(), dispatch()].map((p) => p.catch(() => {})),
    );
    await dispatch();
    expect(path(`/channels/${captainsA}/threads`, "POST")).toHaveLength(1);
    expect(await threadRows()).toEqual([thread2]);
    await dispatch();
    await alarm();
    expect(path(`/channels/${captainsA}/threads`, "POST")).toHaveLength(1);
    expect(
      sent(thread1).filter((m) => m.includes("Captains' messages are in")),
    ).toHaveLength(1);
  });

  it("a thread the bot cannot make is left where it is", async () => {
    await withThreadInTeamChannel();
    await setCaptains(captainsA);
    const base = outbound.getMockImplementation();
    outbound.mockImplementation(async (url, init) => {
      if (
        init?.method === "POST" &&
        String(url).endsWith(`/channels/${captainsA}/threads`)
      )
        return new Response("{}", { status: 403 });
      return (base as typeof fetch)(url, init);
    });
    await dispatch();
    expect(await threadRows()).toEqual([thread1]);
    expect(await kv("ca-move:t1")).toBeNull();
    calls.length = 0;
    await dispatch();
    expect(calls).toEqual([]);
  });
});

describe("a move that was cut short", () => {
  /** What a crash leaves: the new thread exists, and the record says how far the move got. */
  const crashedAt = async (step: "members" | "switch" | "notice") => {
    await withThreadInTeamChannel();
    await setCaptains(captainsA);
    world.threads.set(thread2, { parent: captainsA, archived: false });
    world.made = 2;
    await inServer((core, sql) => {
      core.storage.kv.put("ca-move:t1", {
        from: teamChannel,
        to: captainsA,
        old: thread1,
        thread: thread2,
        step,
      });
      if (step === "notice") {
        sql.exec(
          "UPDATE ca_threads SET thread_id = ? WHERE team_id = 't1'",
          thread2,
        );
        sql.exec(
          "UPDATE posts SET channel_id = ?, message_id = NULL, generation = generation + 1, revision = revision + 1 WHERE kind = 'ca-alert'",
          thread2,
        );
      }
    });
    await evictDurableObject(workshop());
  };

  it.each(["members", "switch", "notice"] as const)(
    "continues from %s without a second thread",
    async (step) => {
      await crashedAt(step);
      const before = (await postsOf("ca-alert"))[0];
      await dispatch();
      await dispatch();
      await alarm();
      expect(path("/threads", "POST")).toEqual([]);
      expect(await threadRows()).toEqual([thread2]);
      expect(await members()).toEqual([kim, raj]);
      expect(await kv("ca-move:t1")).toBeNull();
      expect(await kv("ca-parent:t1")).toBe(captainsA);
      // The alert is in the new thread once, and the old thread is told once.
      expect(sent(thread2).filter((m) => m.includes("Late out"))).toHaveLength(
        1,
      );
      expect(
        sent(thread1).filter((m) => m.includes("Captains' messages are in")),
      ).toHaveLength(1);
      if (step === "notice")
        expect((await postsOf("ca-alert"))[0]?.generation).toBe(
          before?.generation,
        );
    },
  );

  it("asks again for a thread that was being made when the work stopped", async () => {
    await withThreadInTeamChannel();
    await setCaptains(captainsA);
    await inServer((core) =>
      core.storage.kv.put("ca-move:t1", {
        from: teamChannel,
        to: captainsA,
        old: thread1,
        step: "create",
        asked: nowSeconds() - 3600,
      }),
    );
    await dispatch();
    expect(path(`/channels/${captainsA}/threads`, "POST")).toHaveLength(1);
    expect(await threadRows()).toEqual([thread2]);
  });

  it("waits while another tick is still asking for the thread", async () => {
    await withThreadInTeamChannel();
    await setCaptains(captainsA);
    await inServer((core) =>
      core.storage.kv.put("ca-move:t1", {
        from: teamChannel,
        to: captainsA,
        old: thread1,
        step: "create",
        asked: nowSeconds(),
      }),
    );
    await dispatch();
    expect(path("/threads", "POST")).toEqual([]);
    expect(await threadRows()).toEqual([thread1]);
  });

  it("forgets a stored thread that Discord places in another server and makes a new one", async () => {
    await withThreadInTeamChannel();
    world.otherServer.add(thread1);
    await alertFor();
    await dispatch();
    expect(path(`/channels/${thread1}/messages`, "POST")).toEqual([]);
    expect(path(`/channels/${teamChannel}/threads`, "POST")).toHaveLength(1);
    expect(await threadRows()).toEqual([thread2]);
  });

  it("drops a move to a channel that is no longer checked in this server", async () => {
    await withThreadInTeamChannel();
    await inServer((core) =>
      core.storage.kv.put("ca-move:t1", {
        from: teamChannel,
        to: foreign,
        old: thread1,
        step: "create",
      }),
    );
    await dispatch();
    expect(path(`/channels/${foreign}/threads`, "POST")).toEqual([]);
    expect(await kv("ca-move:t1")).toBeNull();
  });
});

describe("who is in the thread", () => {
  it("is the team's current Captains and Alternates after a rank change", async () => {
    await withThreadInTeamChannel();
    await setCaptains(captainsA);
    await dispatch();
    expect(await members()).toEqual([kim, raj]);
    // Raj loses Alternate, Pat becomes Captain.
    await inServer((_, sql) => {
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE person_id = 'raj'",
        JSON.stringify([role]),
      );
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE person_id = 'pat'",
        JSON.stringify([role, captainRole]),
      );
    });
    calls.length = 0;
    await dispatch();
    expect(await members()).toEqual([kim, pat]);
    expect(path("/thread-members/", "PUT").map((c) => c.path)).toEqual([
      `/channels/${thread2}/thread-members/${pat}`,
    ]);
    // Raj leaves the new thread, and the old one the team left.
    expect(
      path("/thread-members/", "DELETE")
        .map((c) => c.path)
        .sort(),
    ).toEqual([
      `/channels/${thread1}/thread-members/${raj}`,
      `/channels/${thread2}/thread-members/${raj}`,
    ]);
  });

  it("leaves out someone who cannot see the Captains channel, who gets the alert by DM", async () => {
    await seed();
    await setCaptains(captainsA);
    const { id } = await alertFor();
    discord();
    world.cannotSee.add(`${captainsA}:${raj}`);
    await dispatch();
    expect(await members()).toEqual([kim]);
    expect((await notices()).map((n) => n.id)).toEqual([`ca:${id}:${raj}`]);
    expect(await unadded()).toEqual(["Raj"]);
    // The manager sees it on the team page.
    const link = (await workshop().teamLinks(admin)).links[0];
    expect(link).toMatchObject({ thread: null, unadded: ["Raj"] });
  });

  it("tries again when the person gains access, on Check again", async () => {
    await seed();
    await setCaptains(captainsA);
    await alertFor();
    discord();
    world.cannotSee.add(`${captainsA}:${raj}`);
    await dispatch();
    world.cannotSee.clear();
    await inServer((core) => checkThreadAgain(core, "t1", nowSeconds()));
    await dispatch();
    expect(await members()).toEqual([kim, raj]);
    expect(await unadded()).toEqual([]);
  });

  it("asks again in the new place after a move", async () => {
    await withThreadInTeamChannel();
    world.cannotSee.add(`${teamChannel}:${pat}`);
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE person_id = 'pat'",
        JSON.stringify([role, captainRole]),
      ),
    );
    await dispatch();
    await dispatch();
    expect(await unadded()).toEqual(["Pat"]);
    world.cannotSee.clear();
    world.cannotSee.add(`${captainsA}:${raj}`);
    await setCaptains(captainsA);
    await dispatch();
    expect(await members()).toEqual([kim, pat]);
    expect(await unadded()).toEqual(["Raj"]);
  });
});

describe("when something goes wrong", () => {
  const noLoop = async () => {
    const wakes = await inServer((core) => alertWakes(core, nowSeconds()));
    expect(wakes.filter((at) => at <= Date.now())).toEqual([]);
  };
  const refuse = (
    match: (method: string, url: string) => boolean,
    status: number,
  ) => {
    const base = outbound.getMockImplementation() as typeof fetch;
    outbound.mockImplementation(async (url, init) => {
      if (!match(init?.method ?? "GET", String(url))) return base(url, init);
      calls.push({
        method: init?.method ?? "GET",
        path: String(url).replace("https://discord.com/api/v10", ""),
        body: undefined,
      });
      return new Response("{}", { status });
    });
  };

  it("drops a deleted team's thread and move, and the alarm does not spin", async () => {
    await withThreadInTeamChannel();
    await setCaptains(captainsA);
    await inServer((core, sql) => {
      core.storage.kv.put("ca-move:t1", {
        from: teamChannel,
        to: captainsA,
        old: thread1,
        step: "create",
      });
      core.storage.kv.put(`ca-skip:t1:${teamChannel}`, {
        note: "channel",
        at: 0,
      });
      core.storage.kv.put("ca-fail:t1", { n: 1, at: 0 });
      sql.exec("UPDATE teams SET archived_at = 1 WHERE id = 't1'");
    });
    await noLoop();
    await alarm();
    expect(path("/threads", "POST")).toEqual([]);
    await noLoop();
  });

  it("deleting a team drops its thread, move and retry state", async () => {
    await withThreadInTeamChannel();
    await inServer((core, sql) => {
      core.storage.kv.put("ca-move:t1", { to: captainsA, step: "create" });
      core.storage.kv.put(`ca-skip:t1:${teamChannel}`, {
        note: "channel",
        at: 0,
      });
      core.storage.kv.put("ca-fail:t1", { n: 1, at: 0 });
      sql.exec("UPDATE games SET status = 'cancelled'");
    });
    await workshop().profileMutation(admin, {
      requestId: crypto.randomUUID(),
      action: "team-delete",
      id: "t1",
    });
    expect(await kv("ca-move:t1")).toBeNull();
    expect(await threadRows()).toEqual([]);
    expect(await kv("ca-fail:t1")).toBeNull();
    expect(await kv(`ca-skip:t1:${teamChannel}`)).toBeNull();
    // Its members are taken out of the thread, then nothing wakes for it.
    await dispatch();
    await noLoop();
  });

  it.each([400, 403, 404])(
    "tries the next place in the same tick when the Captains channel refuses with %i",
    async (status) => {
      await seed();
      await setCaptains(captainsA);
      const { id } = await alertFor();
      discord();
      refuse(
        (m, url) =>
          m === "POST" && url.endsWith(`/channels/${captainsA}/threads`),
        status,
      );
      await dispatch();
      expect(path("/threads", "POST").map((c) => c.path)).toEqual([
        `/channels/${captainsA}/threads`,
        `/channels/${teamChannel}/threads`,
      ]);
      expect(await threadRows()).toEqual([thread1]);
      expect((await postsOf("ca-alert"))[0]?.channel_id).toBe(thread1);
      expect((await notices()).map((n) => n.id)).not.toContain(
        `ca:${id}:${kim}`,
      );
      await noLoop();
    },
  );

  it("makes no thread in a channel that is not a text channel", async () => {
    await seed();
    await alertFor();
    discord();
    world.kinds.set(teamChannel, 5);
    await dispatch();
    expect(path("/threads", "POST")).toEqual([]);
    expect((await notices()).map((n) => n.user_id)).toEqual([kim, raj]);
    expect(await note()).toBe("channel");
  });

  it("keeps posting in the old thread while adding members keeps failing", async () => {
    await withThreadInTeamChannel();
    await setCaptains(captainsA);
    refuse(
      (m, url) => m === "PUT" && url.includes(`/channels/${thread2}/`),
      500,
    );
    await dispatch();
    expect(await threadRows()).toEqual([thread1]);
    expect(await kv("ca-move:t1")).toMatchObject({ step: "members" });
    const second = await alertFor();
    await dispatch();
    await alarm();
    expect(sent(thread1).filter((m) => m.includes("Late out"))).toHaveLength(1);
    expect(
      (await postsOf("ca-alert")).find((p) => p.id === `ca:${second.id}`)
        ?.channel_id,
    ).toBe(thread1);
    expect(sent(thread2)).toEqual([]);
    await noLoop();
  });

  it("removes people from the old thread who are no longer Captain or Alternate, for a week", async () => {
    await withThreadInTeamChannel();
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE person_id = 'raj'",
        JSON.stringify([role]),
      ),
    );
    await setCaptains(captainsA);
    await dispatch();
    expect(await threadRows()).toEqual([thread2]);
    expect(
      path(`/channels/${thread1}/thread-members/`, "DELETE").map((c) => c.path),
    ).toEqual([`/channels/${thread1}/thread-members/${raj}`]);
    // Kim loses Captain later: she leaves both threads.
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE person_id = 'kim'",
        JSON.stringify([role]),
      ),
    );
    calls.length = 0;
    await dispatch();
    expect(
      path("/thread-members/", "DELETE")
        .map((c) => c.path)
        .sort(),
    ).toEqual([
      `/channels/${thread1}/thread-members/${kim}`,
      `/channels/${thread2}/thread-members/${kim}`,
    ]);
    expect(await kv(`ca-old:t1:${thread1}`)).toBeNull();
  });

  it("lets the old thread go after a week", async () => {
    await withThreadInTeamChannel();
    await setCaptains(captainsA);
    await dispatch();
    expect(await kv(`ca-old:t1:${thread1}`)).toMatchObject({
      members: [kim, raj],
    });
    vi.setSystemTime(new Date(Date.now() + 8 * 24 * HOUR * 1000));
    await dispatch();
    expect(await kv(`ca-old:t1:${thread1}`)).toBeNull();
  });

  it("a slow thread request overtaken by a second tick leaves one live thread", async () => {
    await withThreadInTeamChannel();
    await setCaptains(captainsA);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first = true;
    const base = outbound.getMockImplementation() as typeof fetch;
    outbound.mockImplementation(async (url, init) => {
      if (
        init?.method === "POST" &&
        String(url).endsWith(`/channels/${captainsA}/threads`) &&
        first
      ) {
        first = false;
        await held;
      }
      return base(url, init);
    });
    const slow = dispatch();
    await vi.waitFor(() => expect(first).toBe(false));
    vi.setSystemTime(new Date(Date.now() + 5 * 60 * 1000));
    await dispatch();
    await alarm();
    release();
    await slow;
    await dispatch();
    await alarm();
    const live = await threadRows();
    expect(live).toHaveLength(1);
    const spare = [thread2, thread3].find((t) => t !== live[0]) as string;
    expect(path(`/channels/${spare}/thread-members/`, "PUT")).toEqual([]);
    expect(sent(spare)).toEqual([]);
    expect(
      sent(thread1).filter((m) => m.includes("Captains' messages are in")),
    ).toHaveLength(1);
    expect(await kv("ca-spare:t1")).toMatchObject({ thread: spare });
  });

  it("moves nothing while the server is paused, and carries on after", async () => {
    await withThreadInTeamChannel();
    await setCaptains(captainsA);
    await inServer((core) => core.storage.kv.put("suspended", Date.now()));
    await alarm();
    expect(calls).toEqual([]);
    await inServer((core) => core.storage.kv.delete("suspended"));
    await alarm();
    expect(path("/threads", "POST").map((c) => c.path)).toEqual([
      `/channels/${captainsA}/threads`,
    ]);
    expect(await threadRows()).toEqual([thread2]);
  });

  it("names who could not be added to managers only, also for a team without a channel", async () => {
    await seed({ channel: false });
    await setCaptains(captainsA);
    await alertFor();
    discord();
    world.cannotSee.add(`${captainsA}:${raj}`);
    await dispatch();
    const link = (await workshop().teamLinks(admin)).links[0];
    expect(link).toMatchObject({ channelId: null, unadded: ["Raj"] });
    // A Sharpener reads the Teams page too, but not who could not be added.
    const operatorRole = "100000000000000041";
    await inServer((core) => {
      const settings = core.storage.kv.get<Record<string, unknown>>("settings");
      core.storage.kv.put("settings", {
        ...settings,
        operatorRoleId: operatorRole,
      });
    });
    const sharpener = {
      id: "100000000000000071",
      name: "Sam",
      roles: [operatorRole],
      permissions: "0",
    };
    const theirs = (await workshop().teamLinks(sharpener)).links[0];
    expect(theirs?.unadded).toEqual([]);
  });

  it("names someone whose person was merged by their server name, never a made-up one", async () => {
    await seed({ channel: false });
    await setCaptains(captainsA);
    await inServer((_, sql) => {
      sql.exec("UPDATE people SET merged_into = 'pat' WHERE id = 'raj'");
      sql.exec("INSERT INTO members (id, name) VALUES (?, 'Raj R.')", raj);
    });
    await alertFor();
    discord();
    world.cannotSee.add(`${captainsA}:${raj}`);
    await dispatch();
    expect(await unadded()).toEqual(["Raj R."]);
    // Without a server name, nobody is named.
    await inServer((_, sql) => sql.exec("DELETE FROM members"));
    expect(await unadded()).toEqual([""]);
  });

  it.each([400, 500])(
    "a retired thread whose removal Discord answers with %i still sends the alerts by DM",
    async (status) => {
      await seed({ channel: false });
      await setCaptains(captainsA);
      const first = await alertFor();
      discord();
      await dispatch();
      let failing = true;
      refuse(
        (m, url) =>
          failing && m === "DELETE" && url.includes(`/channels/${thread1}/`),
        status,
      );
      await setCaptains("");
      calls.length = 0;
      const second = await alertFor();
      await dispatch();
      expect(await threadRows()).toEqual([]);
      expect((await notices()).map((n) => n.id)).toEqual([
        `ca:${first.id}:${kim}`,
        `ca:${first.id}:${raj}`,
        `ca:${second.id}:${kim}`,
        `ca:${second.id}:${raj}`,
      ]);
      await noLoop();
      if (status === 400) {
        // The thread is gone: nothing is asked again.
        expect(await kv(`ca-gone:${thread1}`)).toBeNull();
        return;
      }
      expect(await kv(`ca-gone:${thread1}`)).toMatchObject({
        retry: { n: 1 },
      });
      failing = false;
      vi.setSystemTime(new Date(Date.now() + 2 * 60 * 1000));
      calls.length = 0;
      await dispatch();
      expect(
        path("/thread-members/", "DELETE")
          .map((c) => c.path)
          .sort(),
      ).toEqual([
        `/channels/${thread1}/thread-members/${kim}`,
        `/channels/${thread1}/thread-members/${raj}`,
      ]);
      expect(await kv(`ca-gone:${thread1}`)).toBeNull();
      await noLoop();
    },
  );

  it.each([400, 500])(
    "a removal from the old thread that Discord answers with %i holds no alert back",
    async (status) => {
      await withThreadInTeamChannel();
      await inServer((_, sql) =>
        sql.exec(
          "UPDATE profiles SET roles = ? WHERE person_id = 'raj'",
          JSON.stringify([role]),
        ),
      );
      await setCaptains(captainsA);
      refuse(
        (m, url) => m === "DELETE" && url.includes(`/channels/${thread1}/`),
        status,
      );
      const second = await alertFor();
      await dispatch();
      expect(await threadRows()).toEqual([thread2]);
      expect(
        (await postsOf("ca-alert")).find((p) => p.id === `ca:${second.id}`)
          ?.channel_id,
      ).toBe(thread2);
      if (status === 400) expect(await kv(`ca-old:t1:${thread1}`)).toBeNull();
      else
        expect(await kv(`ca-old:t1:${thread1}`)).toMatchObject({
          members: [kim, raj],
          retry: { n: 1 },
        });
      await noLoop();
    },
  );

  it("removes everyone from a deleted team's thread", async () => {
    await withThreadInTeamChannel();
    await inServer((_, sql) =>
      sql.exec("UPDATE games SET status = 'cancelled'"),
    );
    await workshop().profileMutation(admin, {
      requestId: crypto.randomUUID(),
      action: "team-delete",
      id: "t1",
    });
    await alarm();
    expect(
      path("/thread-members/", "DELETE")
        .map((c) => c.path)
        .sort(),
    ).toEqual([
      `/channels/${thread1}/thread-members/${kim}`,
      `/channels/${thread1}/thread-members/${raj}`,
    ]);
    expect(await kv(`ca-gone:${thread1}`)).toBeNull();
    await noLoop();
  });

  it("a team deleted while its new thread is being made leaves nothing behind", async () => {
    await withThreadInTeamChannel();
    await setCaptains(captainsA);
    await inServer((_, sql) =>
      sql.exec("UPDATE games SET status = 'cancelled'"),
    );
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first = true;
    const base = outbound.getMockImplementation() as typeof fetch;
    outbound.mockImplementation(async (url, init) => {
      if (
        init?.method === "POST" &&
        String(url).endsWith(`/channels/${captainsA}/threads`) &&
        first
      ) {
        first = false;
        await held;
      }
      return base(url, init);
    });
    const slow = dispatch();
    await vi.waitFor(() => expect(first).toBe(false));
    await workshop().profileMutation(admin, {
      requestId: crypto.randomUUID(),
      action: "team-delete",
      id: "t1",
    });
    release();
    await slow;
    await dispatch();
    const left = await inServer((core) =>
      [...core.storage.kv.list({ prefix: "ca-" })]
        .map(([key]) => key)
        .filter((key) => key.includes("t1")),
    );
    expect(left).toEqual([]);
  });

  it("drops a half-made thread whose place is no longer usable", async () => {
    await withThreadInTeamChannel();
    await setCaptains(captainsA);
    refuse(
      (m, url) =>
        m === "PUT" &&
        url.endsWith(`/channels/${thread2}/thread-members/${raj}`),
      500,
    );
    await dispatch();
    expect(await kv("ca-move:t1")).toMatchObject({
      step: "members",
      members: [kim],
    });
    await setCaptains("");
    vi.setSystemTime(new Date(Date.now() + 2 * 60 * 1000));
    calls.length = 0;
    await dispatch();
    expect(await kv("ca-move:t1")).toBeNull();
    expect(await threadRows()).toEqual([thread1]);
    expect(path(`/channels/${thread2}/thread-members/`, "PUT")).toEqual([]);
    expect(
      path(`/channels/${thread2}/thread-members/`, "DELETE").map((c) => c.path),
    ).toEqual([`/channels/${thread2}/thread-members/${kim}`]);
    await noLoop();
  });

  it("sends by DM while a first thread cannot be made", async () => {
    await seed({ channel: false });
    await setCaptains(captainsA);
    await alertFor();
    discord();
    refuse(
      (m, url) =>
        m === "POST" && url.endsWith(`/channels/${captainsA}/threads`),
      500,
    );
    await dispatch();
    expect((await notices()).map((n) => n.user_id)).toEqual([kim, raj]);
    expect(await kv("ca-move:t1")).toMatchObject({ retry: { n: 1 } });
    await noLoop();
  });
});
