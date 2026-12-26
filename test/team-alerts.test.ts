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
import type { Core, Post } from "../src/core/module";
import { recordVerified } from "../src/core/slots";
import { textEmoji } from "../src/emojis";
import { signServer } from "../src/server-link";
import {
  ALERT_KINDS,
  ALERT_POSTS,
  alertManage,
  alertNoticeReady,
  alertRef,
  alertRetry,
  alertSheet,
  alertTitle,
  caThreadNote,
  checkThreadAgain,
  claimAlert,
  currentCa,
  detectAlerts,
  dispatchAlerts,
  forgetTeamThreads,
  raiseAlert,
  resolveAlert,
} from "../src/team/alerts";
import { moveSeats } from "../src/team/captain/first-evening";
import type { TeamContext } from "../src/team/discord";
import { joinPress } from "../src/team/join-press";
import { teamModule } from "../src/team/module";
import { forgetKeptFor } from "../src/team/nudges";
import { guildId, interaction, nextId, sentJson, workshop } from "./helpers";
import { chooseBook } from "./helpers/team-rulebook";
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
const channel = "100000000000000003";
const thread = "200000000000000001";
const [kim, raj, pat] = [
  "100000000000000061",
  "100000000000000062",
  "100000000000000063",
];
const HOUR = 3600;
const nowSeconds = () => Math.floor(Date.now() / 1000);
const text = (value: unknown) => JSON.stringify(value);

type Sql = SqlStorage;
const inServer = <T>(run: (core: Core, sql: Sql) => T | Promise<T>) =>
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

// Ten in the morning in Los Angeles: outside quiet hours.
beforeEach(() => {
  vi.setSystemTime(new Date("2030-01-01T18:00:00Z"));
});

/** Team t1 with a confirmed channel, a Captain (Kim), an Alternate (Raj) and a player (Pat). */
const seed = (options: { channel?: boolean; verified?: boolean } = {}) =>
  inServer((core, sql) => {
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      role,
    );
    if (options.channel !== false)
      sql.exec(
        "UPDATE teams SET channel_id = ?, channel_confirmed_at = 1 WHERE id = 't1'",
        channel,
      );
    if (options.verified !== false) recordVerified(core.storage, [channel]);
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
  }).then(() =>
    runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.put("settings", {
        timeZone: "America/Los_Angeles",
        captainRoleId: captainRole,
        alternateRoleId: alternateRole,
        team: { quietStart: "22:00", quietEnd: "08:00" },
      });
    }),
  );

let games = 0;
/** A scheduled game with a published card. */
const game = (
  startsAt: number,
  extra: { moved?: number; status?: string } = {},
) =>
  inServer((_, sql) => {
    const id = `g${++games}`;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, moved_at, previous_starts_at, created_at, updated_at)
       VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', ?, ?, ?, 0, 0)`,
      id,
      startsAt,
      startsAt + HOUR,
      extra.status ?? "scheduled",
      extra.moved ?? null,
      extra.moved ? startsAt - 2 * HOUR : null,
    );
    sql.exec(
      `INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module, subject)
       VALUES (?, 'game-card', ?, 'm1', ?, 0, 0, 'team', ?)`,
      `game:${id}:card`,
      channel,
      (startsAt + 86400) * 1000,
      `game:${id}:card`,
    );
    return id;
  });

const answer = (gameId: string, person: string, status: string) =>
  inServer((_, sql) => {
    sql.exec(
      `INSERT OR REPLACE INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at)
       VALUES (?, ?, ?, 'card', ?, ?, ?)`,
      gameId,
      person,
      status,
      person,
      nowSeconds(),
      nowSeconds(),
    );
    sql.exec(
      "INSERT INTO availability_log (game_id, person_id, status, timing, source, set_by, at) VALUES (?, ?, ?, 'on_time', 'card', ?, ?)",
      gameId,
      person,
      status,
      person,
      nowSeconds(),
    );
  });

const NEEDED = (1n << 10n) | (1n << 11n) | (1n << 36n) | (1n << 38n);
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

type Behaviour = {
  permissions?: bigint;
  threadStatus?: number;
  threadOwner?: string;
  archived?: boolean;
  active?: { id: string; parent_id: string; name: string; type: number }[];
  postStatus?: number;
  channelGuild?: string;
};
let behaviour: Behaviour = {};
const discord = (next: Behaviour = {}) => {
  behaviour = next;
  calls.length = 0;
  outbound.mockImplementation(async (url, init) => {
    const target = String(url).replace("https://discord.com/api/v10", "");
    const method = init?.method ?? "GET";
    calls.push({
      method,
      path: target,
      body: init?.body ? sentJson(init.body) : undefined,
    });
    if (method === "GET" && /^\/guilds\/\d+\/members\//.test(target))
      return Response.json({ roles: [] });
    if (method === "GET" && target.endsWith("/roles"))
      return Response.json([
        { id: guildId, permissions: String(behaviour.permissions ?? NEEDED) },
      ]);
    if (method === "GET" && target === `/channels/${channel}`)
      return Response.json({
        guild_id: behaviour.channelGuild ?? guildId,
        type: 0,
        permission_overwrites: [],
      });
    if (method === "GET" && target === `/channels/${thread}`)
      return behaviour.threadStatus
        ? new Response("{}", { status: behaviour.threadStatus })
        : Response.json({
            id: thread,
            guild_id: guildId,
            owner_id: behaviour.threadOwner ?? env.DISCORD_APPLICATION_ID,
            thread_metadata: { archived: behaviour.archived ?? false },
          });
    if (method === "PATCH" && target === `/channels/${thread}`)
      return Response.json({ id: thread });
    if (method === "GET" && target.endsWith("/threads/active"))
      return Response.json({ threads: behaviour.active ?? [] });
    if (method === "POST" && target === `/channels/${channel}/threads`)
      return Response.json({ id: thread });
    if (target.includes("/thread-members/"))
      return new Response(null, { status: 204 });
    if (method === "POST" && target.endsWith("/messages")) {
      if (behaviour.postStatus)
        return new Response("{}", { status: behaviour.postStatus });
      return Response.json({ id: nextId() });
    }
    return Response.json({ id: nextId() });
  });
};

const notices = () =>
  inServer((_, sql) =>
    sql
      .exec<{ id: string; user_id: string; next_attempt: number }>(
        "SELECT id, user_id, next_attempt FROM notices WHERE module = 'team' AND id LIKE 'ca:%' ORDER BY id",
      )
      .toArray(),
  );
const caPosts = () =>
  inServer((_, sql) =>
    sql
      .exec<{
        id: string;
        channel_id: string;
        publish_at: number;
        active: number;
        message_id: string | null;
      }>(
        "SELECT id, channel_id, publish_at, active, message_id FROM posts WHERE kind IN ('ca-alert','ca-status') ORDER BY id",
      )
      .toArray(),
  );
const alerts = () =>
  inServer((_, sql) =>
    sql
      .exec<{
        id: string;
        kind: string;
        claimed_by: string | null;
        resolved_at: number | null;
        detail: string;
      }>(
        "SELECT id, kind, claimed_by, resolved_at, detail FROM ca_alerts ORDER BY id",
      )
      .toArray(),
  );
const alarm = async () => {
  await inServer((core) => {
    // The Captains thread is a channel the loop already checked.
    const known = core.storage.kv.get<string[]>("slot-verified") ?? [];
    core.storage.kv.put("slot-verified", [...new Set([...known, thread])]);
    return core.storage.setAlarm(Date.now());
  });
  await runDurableObjectAlarm(workshop());
};
const dispatch = () => inServer((core) => dispatchAlerts(core, nowSeconds()));

describe("migration and raising", () => {
  it("creates the tables and refuses an unknown kind", async () => {
    await seed();
    await inServer((_, sql) => {
      for (const table of ["ca_threads", "ca_thread_members", "ca_alerts"])
        expect(
          sql
            .exec("SELECT 1 FROM sqlite_master WHERE name = ?", table)
            .toArray().length,
        ).toBe(1);
      expect(() =>
        sql.exec(
          "INSERT INTO ca_alerts (id, team_id, kind, detail, mention, created_at) VALUES ('x', 't1', 'nope', '{}', 0, 0)",
        ),
      ).toThrow();
      for (const kind of ALERT_KINDS)
        sql.exec(
          "INSERT INTO ca_alerts (id, team_id, kind, detail, mention, created_at) VALUES (?, 't1', ?, '{}', 0, 0)",
          `${kind}::1`,
          kind,
        );
    });
  });

  it("raises once per cause, updates its text, and clears when the cause is gone", async () => {
    await seed();
    const g = await game(nowSeconds() + 10 * HOUR);
    const input = {
      kind: "below-min" as const,
      teamId: "t1",
      gameId: g,
      mention: true,
      title: "Below 10 players · vs Wolves",
      lines: ["In 9"],
      now: nowSeconds(),
    };
    const first = await inServer((core) => raiseAlert(core, input));
    const again = await inServer((core) => raiseAlert(core, input));
    expect(first.created).toBe(true);
    expect(again).toEqual({ id: first.id, created: false });
    expect(first.id).toBe(`below-min:${g}:1`);
    await inServer((core) => raiseAlert(core, { ...input, lines: ["In 8"] }));
    expect(text(await alerts())).toContain("In 8");
    expect((await alerts()).length).toBe(1);
    await inServer((core) => resolveAlert(core, first.id, nowSeconds()));
    await inServer((core) => resolveAlert(core, first.id, nowSeconds() + 5));
    const rows = await alerts();
    expect(rows[0]?.resolved_at).toBe(nowSeconds());
    const next = await inServer((core) => raiseAlert(core, input));
    expect(next).toEqual({ id: `below-min:${g}:2`, created: true });
  });

  it("raises and numbers alerts for a game with a long id", async () => {
    await seed();
    const g = await game(nowSeconds() + 10 * HOUR);
    const long = `league:${"season-2143-division-5033-".repeat(3)}game_100%`;
    await inServer((_, sql) => {
      sql.exec("UPDATE games SET id = ? WHERE id = ?", long, g);
    });
    const input = {
      kind: "below-min" as const,
      teamId: "t1",
      gameId: long,
      mention: true,
      title: "Below 10 players · vs Wolves",
      lines: ["In 9"],
      now: nowSeconds(),
    };
    const first = await inServer((core) => raiseAlert(core, input));
    expect(first).toEqual({ id: `below-min:${long}:1`, created: true });
    await inServer((core) => resolveAlert(core, first.id, nowSeconds()));
    const next = await inServer((core) => raiseAlert(core, input));
    expect(next).toEqual({ id: `below-min:${long}:2`, created: true });
  });

  it("does not raise a keyed cause again after it was dealt with", async () => {
    await seed();
    const g = await game(nowSeconds() + 10 * HOUR);
    const input = {
      kind: "moved" as const,
      teamId: "t1",
      gameId: g,
      key: "100",
      mention: true,
      title: "Moved",
      lines: [],
      now: nowSeconds(),
    };
    const one = await inServer((core) => raiseAlert(core, input));
    await inServer((core) => resolveAlert(core, one.id, nowSeconds()));
    const two = await inServer((core) => raiseAlert(core, input));
    expect(two).toEqual({ id: one.id, created: false });
    const other = await inServer((core) =>
      raiseAlert(core, { ...input, key: "200" }),
    );
    expect(other.created).toBe(true);
  });
});

describe("detection", () => {
  it("raises below-min once across ticks, edits its count, and clears it when enough are In", async () => {
    await seed();
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE team_game_settings SET min_dressed = 10 WHERE team_id = '*'",
      ),
    );
    const g = await game(nowSeconds() + 30 * HOUR);
    await answer(g, "pat", "in");
    await inServer((core) => detectAlerts(core, nowSeconds()));
    await inServer((core) => detectAlerts(core, nowSeconds()));
    expect(await alerts()).toHaveLength(1);
    expect(text(await alerts())).toContain("In 1");
    await answer(g, "kim", "in");
    await inServer((core) => detectAlerts(core, nowSeconds()));
    expect(await alerts()).toHaveLength(1);
    expect(text(await alerts())).toContain("In 2");
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE team_game_settings SET min_dressed = 2 WHERE team_id = '*'",
      ),
    );
    await inServer((core) => detectAlerts(core, nowSeconds()));
    expect((await alerts())[0]?.resolved_at).not.toBeNull();
  });

  it("does not count a suspended In toward the minimum", async () => {
    await seed();
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE team_game_settings SET min_dressed = 10 WHERE team_id = '*'",
      ),
    );
    const g = await game(nowSeconds() + 30 * HOUR);
    await answer(g, "pat", "in");
    await answer(g, "kim", "in");
    await inServer((_, sql) =>
      sql.exec(
        `INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, entered_by, created_at)
         VALUES ('s1', 'pat', 't1', 'entered', 'active', '2029-12-31', 1, 'test', 1)`,
      ),
    );
    await inServer((core) => detectAlerts(core, nowSeconds()));
    expect(text(await alerts())).toContain("In 1");
    expect(text(await alerts())).not.toContain("In 2");
  });

  it("names the rink and the locker room on the alert once they are known", async () => {
    await seed();
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE team_game_settings SET min_dressed = 10 WHERE team_id = '*'",
      ),
    );
    const g = await game(nowSeconds() + 30 * HOUR);
    await inServer((core) => detectAlerts(core, nowSeconds()));
    expect(text(await alerts())).not.toContain("Locker room");
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE games SET rink = 'Kraken Iceplex', locker_room = 'LR5' WHERE id = ?",
        g,
      ),
    );
    await inServer((core) => detectAlerts(core, nowSeconds()));
    expect(text(await alerts())).toContain("Kraken Iceplex");
    expect(text(await alerts())).toContain("Locker room 5");
  });

  it("raises goalie-out when the last In goalie goes Out, and clears it when a goalie is In", async () => {
    await seed();
    const g = await game(nowSeconds() + 30 * HOUR);
    await inServer((_, sql) => {
      sql.exec("UPDATE games SET opponent = '*Wolves*' WHERE id = ?", g);
      sql.exec(
        "INSERT INTO player_kinds (person_id, team_id, kind, source, updated_by, updated_at) VALUES ('pat', '', 'goalie', 'self', 'pat', 0)",
      );
    });
    await answer(g, "pat", "in");
    await inServer((core) => detectAlerts(core, nowSeconds()));
    expect(
      (await alerts()).filter((a) => a.kind === "goalie-out"),
    ).toHaveLength(0);
    await answer(g, "pat", "out");
    await inServer((core) => detectAlerts(core, nowSeconds()));
    await inServer((core) => detectAlerts(core, nowSeconds()));
    expect(
      (await alerts()).filter((a) => a.kind === "goalie-out"),
    ).toHaveLength(1);
    // The league's name for the other team is text, never formatting.
    expect(
      (await alerts()).find((a) => a.kind === "goalie-out")?.detail,
    ).toContain(JSON.stringify("Goalie out · vs \\*Wolves\\*").slice(1, -1));
    await answer(g, "pat", "in");
    await inServer((core) => detectAlerts(core, nowSeconds()));
    expect(
      (await alerts()).find((a) => a.kind === "goalie-out")?.resolved_at,
    ).not.toBeNull();
  });

  it("says a moved game's old time, with its day only when that changed", async () => {
    await seed();
    const g = await game(Date.parse("2030-01-02T20:00:00-08:00") / 1000, {
      moved: nowSeconds() - 60,
    });
    vi.setSystemTime(new Date("2030-01-01T12:00:00-08:00"));
    await inServer((core) => detectAlerts(core, nowSeconds()));
    expect(text(await alerts())).toContain("Now Wed Jan 2, 8:00 PM");
    expect(text(await alerts())).toContain("Was 6:00 PM");
    await inServer((core, sql) => {
      sql.exec(
        "UPDATE games SET previous_starts_at = starts_at - 86400, moved_at = ? WHERE id = ?",
        nowSeconds(),
        g,
      );
      detectAlerts(core, nowSeconds());
    });
    expect(text(await alerts())).toContain("Was Tue Jan 1, 8:00 PM");
  });

  it("raises moved and cancelled for a game with a card, and cant-post when the card was refused", async () => {
    await seed();
    const moved = await game(nowSeconds() + 30 * HOUR, {
      moved: nowSeconds() - 60,
    });
    const cancelled = await game(nowSeconds() + 30 * HOUR, {
      status: "cancelled",
    });
    const refused = await game(nowSeconds() + 50 * HOUR);
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE posts SET active = 0, last_error = 'Discord denied access to the channel.' WHERE id = ?",
        `game:${refused}:card`,
      ),
    );
    await inServer((core) => detectAlerts(core, nowSeconds()));
    await inServer((core) => detectAlerts(core, nowSeconds()));
    const kinds = (await alerts()).map(
      (a) => `${a.kind}:${a.id.split(":")[1]}`,
    );
    expect(kinds.sort()).toEqual(
      [
        `cancelled:${cancelled}`,
        `cant-post:${refused}`,
        `moved:${moved}`,
      ].sort(),
    );
    // A Captain's alert opens the game in Game Day, never on a dashboard page.
    for (const row of await alerts()) {
      const message = await inServer((core) =>
        text(
          ALERT_POSTS["ca-alert"].render(core, { id: `ca:${row.id}` } as Post),
        ),
      );
      if (message.includes('"url"'))
        expect(message, row.kind).toContain("/apps/gameday");
      expect(message, row.kind).not.toMatch(/\/games\/|\/teams\/|\/league/);
    }
    // The card posts again: the cant-post alert clears.
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE posts SET active = 1, last_error = NULL WHERE id = ?",
        `game:${refused}:card`,
      ),
    );
    await inServer((core) => detectAlerts(core, nowSeconds()));
    expect(
      (await alerts()).find((a) => a.kind === "cant-post")?.resolved_at,
    ).not.toBeNull();
  });

  it("a postponed game raises the cancelled alert under the card's word", async () => {
    await seed();
    const postponed = await game(nowSeconds() + 30 * HOUR, {
      status: "postponed",
    });
    await inServer((core) => detectAlerts(core, nowSeconds()));
    const found = (await alerts()).find((a) => a.kind === "cancelled");
    expect(found?.id.split(":")[1]).toBe(postponed);
    expect(found?.detail).toContain("Postponed");
    expect(found?.detail).not.toContain("Cancelled");
  });
});

describe("alert titles", () => {
  it("only a warning kind gets the warning emoji", () => {
    const warning = textEmoji("warning");
    expect(alertTitle("goalie-out", "Goalie out · vs Wolves", false)).toBe(
      `${warning} Goalie out · vs Wolves`,
    );
    expect(alertTitle("goalie-out", "Goalie out · vs Wolves", true)).toBe(
      "Goalie out · vs Wolves",
    );
    expect(alertTitle("cancelled", "Postponed · vs Wolves", false)).toBe(
      "Postponed · vs Wolves",
    );
    const moved = `${textEmoji("game_moved")} Moved · vs Wolves`;
    expect(alertTitle("moved", moved, false)).toBe(moved);
  });
});

describe("claim", () => {
  it("a claim says who is on it; a later one takes it over", async () => {
    await seed();
    const g = await game(nowSeconds() + 10 * HOUR);
    const { id } = await inServer((core) =>
      raiseAlert(core, {
        kind: "late-out",
        teamId: "t1",
        gameId: g,
        mention: true,
        title: "Late out",
        lines: [],
        now: nowSeconds(),
      }),
    );
    const results = await inServer((core) => [
      claimAlert(core, id, "kim", nowSeconds()),
      claimAlert(core, id, "raj", nowSeconds()),
    ]);
    expect(results[0]).toMatchObject({ previous: null });
    expect(results[1]).toMatchObject({ previous: "kim" });
    expect((await alerts())[0]?.claimed_by).toBe("raj");
  });

  const press = (
    who: string,
    roles: string[],
    ref: string,
    interactionId?: string,
  ) =>
    inServer(
      (core) =>
        alertManage({
          core,
          i: interaction({ id: interactionId ?? nextId() }),
          actor: { id: who, name: who, roles, permissions: "0" },
          access: {} as never,
          dm: false,
          target: { scope: "alert", subject: ref, action: "manage" },
        } as TeamContext) as object,
    );

  it("opens the game panel for each Captain or Alternate, who takes the claim over, refuses a player, and replays a redelivery", async () => {
    await seed();
    const g = await game(nowSeconds() + 10 * HOUR);
    const { id } = await inServer((core) =>
      raiseAlert(core, {
        kind: "late-out",
        teamId: "t1",
        gameId: g,
        mention: true,
        title: "Late out",
        lines: [],
        now: nowSeconds(),
      }),
    );
    const ref = alertRef(id);
    const won = (await press(kim, [role, captainRole], ref, "i-1")) as {
      type: number;
      data: { flags: number };
    };
    expect(won.type).toBe(4);
    expect(won.data.flags & 64).toBe(64);
    expect(text(won)).toContain(`tm:game:${g}:part`);
    expect((await alerts())[0]?.claimed_by).toBe("kim");
    const second = (await press(raj, [role, alternateRole], ref)) as {
      type: number;
    };
    expect(second.type).toBe(4);
    expect(text(second)).toContain(`tm:game:${g}:part`);
    expect((await alerts())[0]?.claimed_by).toBe("raj");
    const refused = await press(pat, [role], ref);
    expect(text(refused)).toContain("Captains and Alternates only");
    // The same interaction delivered twice: the first reply, nothing written again.
    expect(text(await press(kim, [role, captainRole], ref, "i-1"))).toBe(
      text(won),
    );
    const replay = await press(raj, [role, alternateRole], ref, "i-2");
    expect(text(await press(raj, [role, alternateRole], ref, "i-2"))).toBe(
      text(replay),
    );
  });

  it("leaves a way on under an answered sheet alert and a retried card", async () => {
    await seed();
    const g = await game(nowSeconds() + 10 * HOUR);
    const { id } = await inServer((core, sql) => {
      sql.exec(
        "INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at, disagreement) VALUES (?, 'pat', 'here', 'confirm', 'x', 0, 'sheet-absent')",
        g,
      );
      sql.exec(
        "INSERT OR REPLACE INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject, active, attempts, last_error) VALUES (?, 'game-card', ?, 4102444800000, 0, 0, 'team', ?, 0, 5, 'Discord 403')",
        `game:${g}:card`,
        channel,
        g,
      );
      return raiseAlert(core, {
        kind: "sheet-differs",
        teamId: "t1",
        gameId: g,
        key: "pat:sheet-absent",
        mention: false,
        title: "Game sheet differs",
        lines: [],
        now: nowSeconds(),
      });
    });
    const answer = (
      handler: typeof alertSheet,
      action: string,
      { who = kim, roles = [role, captainRole], interactionId = nextId() } = {},
    ) =>
      inServer((core) =>
        text(
          handler({
            core,
            i: interaction({ id: interactionId }),
            actor: { id: who, name: who, roles, permissions: "0" },
            access: {} as never,
            dm: false,
            target: { scope: "alert", subject: alertRef(id), action },
          } as TeamContext),
        ),
      );
    const manage = `"custom_id":"tm:game:${g}:manage"`;
    const player = { who: pat, roles: [role] };
    for (const [handler, action, words] of [
      [alertSheet, "keep-mine", "Mark kept"],
      [alertRetry, "retry", "card again"],
    ] as const) {
      expect(await answer(handler, action, player)).toContain(
        "Captains and Alternates only",
      );
      const first = await answer(handler, action, { interactionId: action });
      expect(first).toContain(words);
      expect(first).toContain(manage);
      expect(first).toContain('"label":"Who\'s in"');
      expect(await answer(handler, action, { interactionId: action })).toBe(
        first,
      );
    }
  });
});

describe("the Captains thread", () => {
  const raiseOne = async (
    startsIn = 10 * HOUR,
    kind: "late-out" | "moved" = "late-out",
  ) => {
    const g = await game(nowSeconds() + startsIn);
    const { id } = await inServer((core) =>
      raiseAlert(core, {
        kind,
        teamId: "t1",
        gameId: g,
        mention: true,
        title: "Late out",
        lines: ["Was now"],
        now: nowSeconds(),
      }),
    );
    return { g, id };
  };

  it("creates no thread under a stored team channel that was never verified", async () => {
    await seed({ verified: false });
    await raiseOne();
    discord();
    await dispatch();
    expect(path(`/channels/${channel}/threads`, "POST")).toEqual([]);
  });

  const noThreadWrites = () => {
    expect(path(`/channels/${channel}/threads`, "POST")).toEqual([]);
    expect(path("/thread-members/")).toEqual([]);
    expect(path("", "PATCH")).toEqual([]);
  };

  it("makes no thread, adds no one and patches nothing in a team channel not yet verified, for a due alert and Check again; Captains get DMs", async () => {
    await seed({ verified: false });
    const { id } = await raiseOne();
    discord();
    await dispatch();
    await inServer((core) => checkThreadAgain(core, "t1", nowSeconds()));
    noThreadWrites();
    expect((await notices()).map((n) => n.id)).toContain(`ca:${id}:${kim}`);
  });

  it("makes no thread and adds no one when Discord says the stored channel is in another server", async () => {
    await seed();
    const { id } = await raiseOne();
    discord({ channelGuild: "100000000000000999" });
    await dispatch();
    await inServer((core) => checkThreadAgain(core, "t1", nowSeconds() + 3600));
    noThreadWrites();
    expect((await notices()).map((n) => n.id)).toContain(`ca:${id}:${kim}`);
  });

  it("creates one private thread, adds the Captain and the Alternate, and posts into it", async () => {
    await seed();
    const { id, g } = await raiseOne();
    discord();
    await dispatch();
    expect(path(`/channels/${channel}/threads`, "POST")).toHaveLength(1);
    expect(path(`/channels/${channel}/threads`, "POST")[0]?.body).toMatchObject(
      {
        type: 12,
        invitable: false,
        auto_archive_duration: 10080,
        name: "Blue Team C/A",
      },
    );
    expect(
      path("/thread-members/", "PUT")
        .map((c) => c.path)
        .sort(),
    ).toEqual([
      `/channels/${thread}/thread-members/${kim}`,
      `/channels/${thread}/thread-members/${raj}`,
    ]);
    const posts = await caPosts();
    expect(posts.map((p) => [p.id, p.channel_id]).sort()).toEqual([
      [`ca:${g}:status`, thread],
      [`ca:${id}`, thread],
    ]);
    expect(await notices()).toEqual([]);
    // Again, and after a restart: nothing new is created or sent.
    discord();
    await dispatch();
    await evictDurableObject(workshop());
    await dispatch();
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
    expect(await caPosts()).toHaveLength(2);
  });

  it("publishes the alert into the thread through the alarm and mentions the Captain and Alternate on the first post only", async () => {
    await seed();
    await raiseOne();
    discord();
    await dispatch();
    await alarm();
    const sent = path(`/channels/${thread}/messages`, "POST");
    expect(sent.length).toBeGreaterThanOrEqual(1);
    const alertSend = sent.find((c) => text(c.body).includes("Late out"));
    expect(alertSend).toBeDefined();
    expect(
      (
        (alertSend?.body ?? {}) as { allowed_mentions: { users: string[] } }
      ).allowed_mentions?.users.sort(),
    ).toEqual([kim, raj]);
    expect(text(alertSend?.body)).toContain(`<@${kim}>`);
    expect(text(alertSend?.body)).toContain("Who's in");
  });

  it("links every post the loop publishes into its own server", async () => {
    await seed();
    await inServer((core) =>
      raiseAlert(core, {
        kind: "suspension",
        teamId: "t1",
        mention: false,
        title: "Suspended",
        lines: ["Sit out"],
        now: nowSeconds(),
      }),
    );
    discord();
    await dispatch();
    await alarm();
    const links = path(`/channels/${thread}/messages`, "POST").flatMap(
      (c) => text(c.body).match(/https:\/\/[a-z.]*sharpen\.here\/[^"]*/g) ?? [],
    );
    expect(links).toEqual([
      `https://rally.sharpen.here/?guild=${guildId}&sig=${signServer(env.SESSION_SECRET, guildId)}`,
    ]);
  });

  it("never adopts a thread that merely has the right name, and makes its own", async () => {
    await seed();
    await raiseOne();
    const stranger = "200000000000000009";
    discord({
      active: [
        { id: stranger, parent_id: channel, name: "Blue Team C/A", type: 12 },
      ],
    });
    await dispatch();
    expect(path(`/channels/${channel}/threads`, "POST")).toHaveLength(1);
    expect(path(stranger)).toHaveLength(0);
    expect(
      await inServer(
        (_, sql) =>
          sql
            .exec<{ thread_id: string }>("SELECT thread_id FROM ca_threads")
            .one().thread_id,
      ),
    ).toBe(thread);
  });

  it("stops using a stored thread the bot did not create and makes its own", async () => {
    await seed();
    await raiseOne();
    discord();
    await dispatch();
    discord({ threadOwner: "100000000000000099" });
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE posts SET active = 0, last_error = 'Discord channel not found.' WHERE kind = 'ca-alert'",
      ),
    );
    await dispatch();
    expect(path(`/channels/${channel}/threads`, "POST")).toHaveLength(1);
    expect(path("/thread-members/", "PUT")).toHaveLength(2);
  });

  it("calls Discord a bounded number of times for a Captain who cannot be added, and DMs that person", async () => {
    await seed();
    await raiseOne();
    discord();
    outbound.mockImplementation(async (url, init) => {
      const target = String(url).replace("https://discord.com/api/v10", "");
      const method = init?.method ?? "GET";
      calls.push({ method, path: target, body: undefined });
      if (target.endsWith(`/thread-members/${raj}`))
        return new Response("{}", { status: 404 });
      if (/\/members\//.test(target) && method === "GET")
        return Response.json({ roles: [] });
      if (target.endsWith("/roles"))
        return Response.json([{ id: guildId, permissions: String(NEEDED) }]);
      if (target === `/channels/${channel}`)
        return Response.json({
          guild_id: guildId,
          type: 0,
          permission_overwrites: [],
        });
      if (target === `/channels/${thread}`)
        return Response.json({
          id: thread,
          guild_id: guildId,
          owner_id: env.DISCORD_APPLICATION_ID,
          thread_metadata: { archived: false },
        });
      if (target === `/channels/${channel}/threads`)
        return Response.json({ id: thread });
      return new Response(null, { status: 204 });
    });
    const start = nowSeconds();
    for (let minute = 0; minute < 180; minute++)
      await inServer((core) => dispatchAlerts(core, start + minute * 60));
    expect(path(`/thread-members/${raj}`, "PUT").length).toBeLessThanOrEqual(3);
    expect(calls.length).toBeLessThanOrEqual(15);
    expect((await notices()).map((n) => n.user_id).sort()).toEqual([raj, raj]);
    // The direct messages open the server too, though no interaction is running.
    const dms = await inServer((_, sql) =>
      sql
        .exec<{ message: string }>("SELECT message FROM notices")
        .toArray()
        .map((row) => row.message),
    );
    expect(dms.join()).toContain(
      `?guild=${guildId}&sig=${signServer(env.SESSION_SECRET, guildId)}`,
    );
  });

  it("falls back to DMs when removing a member is forbidden", async () => {
    await seed();
    await raiseOne();
    discord();
    await dispatch();
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE person_id = 'raj'",
        JSON.stringify([role]),
      ),
    );
    outbound.mockImplementation(async (url, init) => {
      const target = String(url).replace("https://discord.com/api/v10", "");
      const method = init?.method ?? "GET";
      calls.push({ method, path: target, body: undefined });
      if (method === "DELETE") return new Response("{}", { status: 403 });
      return Response.json({
        id: thread,
        guild_id: guildId,
        owner_id: env.DISCORD_APPLICATION_ID,
        thread_metadata: { archived: false },
      });
    });
    await dispatch();
    expect(await inServer((core) => caThreadNote(core, "t1"))).toBe(
      "permission",
    );
  });

  it("keeps serving one team when another team's Discord call fails", async () => {
    await seed();
    const channel2 = "100000000000000004";
    const thread2 = "200000000000000002";
    const role2 = "100000000000000032";
    await inServer((core, sql) => {
      sql.exec("INSERT INTO teams (id, name) VALUES ('t2', 'Red Team')");
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t2', ?, 'test', 0)",
        role2,
      );
      sql.exec(
        "UPDATE teams SET channel_id = ?, channel_confirmed_at = 1 WHERE id = 't2'",
        channel2,
      );
      recordVerified(core.storage, [channel2]);
      sql.exec("INSERT INTO people (id, name) VALUES ('zed', 'Zed')");
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES ('100000000000000064', 'zed', ?)",
        JSON.stringify([role2, captainRole]),
      );
    });
    const g1 = await game(nowSeconds() + 10 * HOUR);
    const g2 = await inServer(async (_, sql) => {
      sql.exec(
        `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
         VALUES ('r1', 't2', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
        nowSeconds() + 10 * HOUR,
        nowSeconds() + 11 * HOUR,
      );
      return "r1";
    });
    for (const [teamId, gameId] of [
      ["t1", g1],
      ["t2", g2],
    ] as const)
      await inServer((core) =>
        raiseAlert(core, {
          kind: "late-out",
          teamId,
          gameId,
          mention: true,
          title: "Late",
          lines: [],
          now: nowSeconds(),
        }),
      );
    discord();
    outbound.mockImplementation(async (url, init) => {
      const target = String(url).replace("https://discord.com/api/v10", "");
      const method = init?.method ?? "GET";
      calls.push({ method, path: target, body: undefined });
      if (target === `/channels/${channel}`)
        return new Response("{}", { status: 500 });
      if (/\/members\//.test(target) && method === "GET")
        return Response.json({ roles: [] });
      if (target.endsWith("/roles"))
        return Response.json([{ id: guildId, permissions: String(NEEDED) }]);
      if (target === `/channels/${channel2}`)
        return Response.json({
          guild_id: guildId,
          type: 0,
          permission_overwrites: [],
        });
      if (target === `/channels/${channel2}/threads`)
        return Response.json({ id: thread2 });
      return new Response(null, { status: 204 });
    });
    await dispatch();
    expect(path(`/channels/${channel2}/threads`, "POST")).toHaveLength(1);
    // The failing team is left alone for a while instead of being called every minute.
    const tries = path(`/channels/${channel}`, "GET").length;
    await dispatch();
    await dispatch();
    expect(path(`/channels/${channel}`, "GET")).toHaveLength(tries);
  });

  it("makes a new thread and moves the messages when the thread was deleted", async () => {
    await seed();
    await raiseOne();
    discord();
    await dispatch();
    discord({ threadStatus: 404 });
    const moved = "200000000000000002";
    outbound.mockImplementation(async (url, init) => {
      const target = String(url).replace("https://discord.com/api/v10", "");
      const method = init?.method ?? "GET";
      calls.push({ method, path: target, body: undefined });
      if (target === `/channels/${thread}`)
        return new Response("{}", { status: 404 });
      if (method === "GET" && /\/members\//.test(target))
        return Response.json({ roles: [] });
      if (target.endsWith("/roles"))
        return Response.json([{ id: guildId, permissions: String(NEEDED) }]);
      if (target === `/channels/${channel}`)
        return Response.json({
          guild_id: guildId,
          type: 0,
          permission_overwrites: [],
        });
      if (target.endsWith("/threads/active"))
        return Response.json({ threads: [] });
      if (target === `/channels/${channel}/threads`)
        return Response.json({ id: moved });
      return new Response(null, { status: 204 });
    });
    await inServer((_, sql) =>
      sql.exec("UPDATE posts SET message_id = 'old' WHERE kind = 'ca-alert'"),
    );
    // Something is pending again: the thread is checked.
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE posts SET active = 0, last_error = 'Discord channel not found.' WHERE kind = 'ca-alert'",
      ),
    );
    await dispatch();
    expect(path(`/channels/${channel}/threads`, "POST")).toHaveLength(1);
    const posts = await caPosts();
    expect(posts.every((p) => p.channel_id === moved)).toBe(true);
    expect(posts.find((p) => p.id.startsWith("ca:late-out"))).toMatchObject({
      active: 1,
      message_id: null,
    });
  });

  it("reopens an archived thread before posting", async () => {
    await seed();
    await raiseOne();
    discord();
    await dispatch();
    discord({ archived: true });
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE posts SET active = 0, last_error = 'Discord denied access to the channel.' WHERE kind = 'ca-alert'",
      ),
    );
    await dispatch();
    expect(path(`/channels/${thread}`, "PATCH")[0]?.body).toEqual({
      archived: false,
    });
    expect(
      (await caPosts()).find((p) => p.id.startsWith("ca:late-out"))?.active,
    ).toBe(1);
  });

  it("sends only the difference when a Captain changes", async () => {
    await seed();
    await raiseOne();
    discord();
    await dispatch();
    // Pat becomes an Alternate and Raj stops being one.
    await inServer((_, sql) => {
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE person_id = 'pat'",
        JSON.stringify([role, alternateRole]),
      );
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE person_id = 'raj'",
        JSON.stringify([role]),
      );
    });
    discord();
    await dispatch();
    expect(calls.map((c) => `${c.method} ${c.path}`).sort()).toEqual(
      [
        `GET /channels/${thread}`,
        `PUT /channels/${thread}/thread-members/${pat}`,
        `DELETE /channels/${thread}/thread-members/${raj}`,
      ].sort(),
    );
    expect(
      (await inServer((core) => currentCa(core, "t1")))
        .map((c) => c.discordId)
        .sort(),
    ).toEqual([kim, pat]);
    discord();
    await dispatch();
    expect(calls).toEqual([]);
  });

  it("sends a DM to a Captain who cannot be added and keeps the thread for the rest", async () => {
    await seed();
    await raiseOne();
    discord();
    outbound.mockImplementation(async (url, init) => {
      const target = String(url).replace("https://discord.com/api/v10", "");
      const method = init?.method ?? "GET";
      calls.push({ method, path: target, body: undefined });
      if (target.endsWith(`/thread-members/${raj}`))
        return new Response("{}", { status: 404 });
      if (/\/members\//.test(target) && method === "GET")
        return Response.json({ roles: [] });
      if (target.endsWith("/roles"))
        return Response.json([{ id: guildId, permissions: String(NEEDED) }]);
      if (target === `/channels/${channel}`)
        return Response.json({
          guild_id: guildId,
          type: 0,
          permission_overwrites: [],
        });
      if (target.endsWith("/threads/active"))
        return Response.json({ threads: [] });
      if (target === `/channels/${channel}/threads`)
        return Response.json({ id: thread });
      return new Response(null, { status: 204 });
    });
    await dispatch();
    expect((await notices()).map((n) => n.user_id).sort()).toEqual([raj, raj]);
    expect(await caPosts()).toHaveLength(2);
  });
});

describe("the direct message fallback", () => {
  it("queues one DM per current Captain and Alternate when the bot cannot make private threads, and does not retry", async () => {
    await seed();
    const g = await game(nowSeconds() + 10 * HOUR);
    const { id } = await (async () => {
      return inServer((core) =>
        raiseAlert(core, {
          kind: "late-out",
          teamId: "t1",
          gameId: g,
          mention: true,
          title: "Late out",
          lines: ["Was soon"],
          now: nowSeconds(),
        }),
      );
    })();
    discord({ permissions: 1n << 11n });
    await dispatch();
    expect(path(`/channels/${channel}/threads`, "POST")).toHaveLength(0);
    expect((await notices()).map((n) => n.id).sort()).toEqual(
      [
        `ca:${id}:${kim}`,
        `ca:${id}:${raj}`,
        `ca:${g}:status:${kim}`,
        `ca:${g}:status:${raj}`,
      ].sort(),
    );
    expect(await caPosts()).toEqual([]);
    expect(await inServer((core) => caThreadNote(core, "t1"))).toBe(
      "permission",
    );
    // The next ticks neither look again nor queue again.
    discord({ permissions: 1n << 11n });
    await dispatch();
    await dispatch();
    expect(calls).toEqual([]);
    expect(await notices()).toHaveLength(4);
    // A manager asks to check again: the permission is looked at once more, and the thread is made.
    discord({ permissions: NEEDED });
    await inServer((core) => checkThreadAgain(core, "t1", nowSeconds()));
    expect(path(`/channels/${channel}/threads`, "POST")).toHaveLength(1);
    expect(await inServer((core) => caThreadNote(core, "t1"))).toBeUndefined();
    await inServer((core) =>
      raiseAlert(core, {
        kind: "moved",
        teamId: "t1",
        gameId: g,
        key: "9",
        mention: true,
        title: "Moved",
        lines: [],
        now: nowSeconds(),
      }),
    );
    await dispatch();
    expect(path(`/channels/${channel}/threads`, "POST")).toHaveLength(1);
  });

  it("goes by DM for a team with no confirmed channel, without calling Discord", async () => {
    await seed({ channel: false });
    const g = await game(nowSeconds() + 10 * HOUR);
    await inServer((core) =>
      raiseAlert(core, {
        kind: "late-out",
        teamId: "t1",
        gameId: g,
        mention: true,
        title: "Late out",
        lines: [],
        now: nowSeconds(),
      }),
    );
    discord();
    await dispatch();
    expect(calls).toEqual([]);
    expect((await notices()).length).toBe(4);
  });

  it("drops a DM about an alert that was resolved before it was sent, and sends a status snapshot", async () => {
    await seed({ channel: false });
    const g = await game(nowSeconds() + 10 * HOUR);
    const { id } = await inServer((core) =>
      raiseAlert(core, {
        kind: "late-out",
        teamId: "t1",
        gameId: g,
        mention: true,
        title: "Late out",
        lines: [],
        now: nowSeconds(),
      }),
    );
    expect(
      await inServer((core) => alertNoticeReady(core, `ca:${id}:${kim}`)),
    ).toBe("send");
    await inServer((core) => resolveAlert(core, id, nowSeconds()));
    expect(
      await inServer((core) => alertNoticeReady(core, `ca:${id}:${kim}`)),
    ).toBe("drop");
    expect(
      await inServer((core) => alertNoticeReady(core, `ca:${g}:status:${kim}`)),
    ).toBe("send");
  });

  it("drops a queued Captains-only DM once the person loses the role", async () => {
    await seed({ channel: false });
    const g = await game(nowSeconds() + 10 * HOUR);
    const { id } = await inServer((core) =>
      raiseAlert(core, {
        kind: "late-out",
        teamId: "t1",
        gameId: g,
        mention: true,
        title: "Late out",
        lines: [],
        now: nowSeconds(),
      }),
    );
    await inServer((_, sql) =>
      sql.exec("UPDATE profiles SET roles = '[]' WHERE discord_id = ?", kim),
    );
    for (const subject of [id, `${g}:status`])
      expect(
        await inServer((core) =>
          alertNoticeReady(core, `ca:${subject}:${kim}`),
        ),
      ).toBe("drop");
  });

  it("falls back to DMs when posts keep failing in the thread, three tries and no more", async () => {
    await seed();
    const g = await game(nowSeconds() + 10 * HOUR);
    await inServer((core) =>
      raiseAlert(core, {
        kind: "late-out",
        teamId: "t1",
        gameId: g,
        mention: true,
        title: "Late out",
        lines: [],
        now: nowSeconds(),
      }),
    );
    discord();
    await dispatch();
    for (let n = 0; n < 5; n++) {
      await inServer((_, sql) =>
        sql.exec(
          "UPDATE posts SET active = 0, last_error = 'Discord denied access to the channel.' WHERE kind = 'ca-alert'",
        ),
      );
      discord();
      await dispatch();
    }
    expect((await notices()).some((n) => n.id.startsWith("ca:late-out"))).toBe(
      true,
    );
    const before = (await notices()).length;
    discord();
    await dispatch();
    expect((await notices()).length).toBe(before);
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });
});

describe("quiet hours", () => {
  it("posts an urgent alert for a game within 12 hours at once, and defers the rest to the end of quiet hours", async () => {
    // 23:30 in Los Angeles.
    vi.setSystemTime(new Date("2030-01-02T07:30:00Z"));
    await seed();
    const soon = await game(nowSeconds() + 6 * HOUR);
    const later = await game(nowSeconds() + 20 * HOUR);
    for (const [g, kind] of [
      [soon, "late-out"],
      [later, "late-out"],
      [soon, "late-in"],
    ] as const)
      await inServer((core) =>
        raiseAlert(core, {
          kind,
          teamId: "t1",
          gameId: g,
          mention: true,
          title: kind,
          lines: [],
          now: nowSeconds(),
        }),
      );
    discord();
    await dispatch();
    const by = Object.fromEntries(
      (await caPosts()).map((p) => [p.id, p.publish_at]),
    );
    const now = nowSeconds() * 1000;
    const quietEnd = Date.parse("2030-01-02T16:00:00Z");
    expect(by[`ca:late-out:${soon}:1`]).toBe(now);
    expect(by[`ca:late-out:${later}:1`]).toBe(quietEnd);
    // Not on the urgent list: deferred even for a game within 12 hours.
    expect(by[`ca:late-in:${soon}:1`]).toBe(quietEnd);
  });

  it("judges a held alert again: it goes out once its game comes within 12 hours", async () => {
    vi.setSystemTime(new Date("2030-01-02T07:30:00Z"));
    await seed();
    const later = await game(nowSeconds() + 20 * HOUR);
    await inServer((core) =>
      raiseAlert(core, {
        kind: "late-out",
        teamId: "t1",
        gameId: later,
        mention: true,
        title: "late-out",
        lines: [],
        now: nowSeconds(),
      }),
    );
    discord();
    await dispatch();
    const quietEnd = Date.parse("2030-01-02T16:00:00Z");
    const held = () =>
      caPosts().then(
        (posts) =>
          posts.find((p) => p.id.startsWith("ca:late-out"))?.publish_at,
      );
    expect(await held()).toBe(quietEnd);
    // Inside quiet hours, but the game is now 12 h away: the hold ends.
    vi.setSystemTime(new Date("2030-01-02T15:45:00Z"));
    await dispatch();
    expect(await held()).toBe(nowSeconds() * 1000);
  });
  it("releases a DM-only urgent alert at the 12-hour edge without moving an attempted DM's retry", async () => {
    vi.setSystemTime(new Date("2030-01-02T07:30:00Z"));
    await seed({ channel: false });
    const g = await game(nowSeconds() + 20 * HOUR);
    const { id } = await inServer((core) =>
      raiseAlert(core, {
        kind: "late-out",
        teamId: "t1",
        gameId: g,
        mention: true,
        title: "Late out",
        lines: [],
        now: nowSeconds(),
      }),
    );
    await dispatch();
    const when = async (who: string) =>
      (await notices()).find((n) => n.id === `ca:${id}:${who}`)?.next_attempt;
    const quietEnd = Date.parse("2030-01-02T16:00:00Z");
    expect(await when(kim)).toBe(quietEnd);
    await inServer((_, sql) =>
      sql.exec("UPDATE notices SET attempts=1 WHERE id=?", `ca:${id}:${raj}`),
    );
    await evictDurableObjectSafe();
    vi.setSystemTime(new Date("2030-01-02T15:30:00Z"));
    await dispatch();
    expect(await when(kim)).toBe(nowSeconds() * 1000);
    expect(await when(raj)).toBe(quietEnd);
    expect(
      (await notices())
        .filter(
          (n) =>
            n.id.endsWith(`:status:${kim}`) || n.id.endsWith(`:status:${raj}`),
        )
        .map((n) => n.next_attempt),
    ).toEqual([quietEnd, quietEnd]);
  });
  it("judges a held alert again for a game with a long id", async () => {
    vi.setSystemTime(new Date("2030-01-02T07:30:00Z"));
    await seed();
    const later = await game(nowSeconds() + 20 * HOUR);
    const long = `league:${"season-2143-division-5033-".repeat(3)}game_100%`;
    await inServer((_, sql) => {
      sql.exec("UPDATE games SET id = ? WHERE id = ?", long, later);
    });
    await inServer((core) =>
      raiseAlert(core, {
        kind: "late-out",
        teamId: "t1",
        gameId: long,
        mention: true,
        title: "late-out",
        lines: [],
        now: nowSeconds(),
      }),
    );
    discord();
    await dispatch();
    const held = () =>
      caPosts().then(
        (posts) =>
          posts.find((p) => p.id.startsWith("ca:late-out"))?.publish_at,
      );
    expect(await held()).toBe(Date.parse("2030-01-02T16:00:00Z"));
    await inServer((_, sql) => {
      sql.exec(
        "INSERT INTO notices (id, user_id, message, next_attempt) VALUES (?, 'u', '{}', ?)",
        `ca:late-out:${long}:1:u`,
        Date.parse("2030-01-02T16:00:00Z"),
      );
    });
    vi.setSystemTime(new Date("2030-01-02T15:45:00Z"));
    await dispatch();
    expect(await held()).toBe(nowSeconds() * 1000);
  });
});

describe("the status card", () => {
  it("retrieves a status post's whole game id for rendering and DM fallback after a failed post", async () => {
    await seed();
    const g = await game(nowSeconds() + 30 * HOUR);
    const imported = `${g}:season`;
    const id = `ca:${imported}:status`;
    await inServer((_, sql) => {
      sql.exec("UPDATE games SET id = ? WHERE id = ?", imported, g);
      sql.exec(
        "UPDATE posts SET id = ?, subject = ? WHERE id = ?",
        `game:${imported}:card`,
        `game:${imported}:card`,
        `game:${g}:card`,
      );
    });
    discord();
    await dispatch();
    expect(
      await inServer((core) =>
        ALERT_POSTS["ca-status"].phase(core, { id } as Post),
      ),
    ).not.toBe("gone");
    expect(
      text(
        await inServer((core) =>
          ALERT_POSTS["ca-status"].render(core, { id } as Post),
        ),
      ),
    ).toContain(`/apps/gameday/${encodeURIComponent(imported)}`);
    await inServer((core, sql) => {
      sql.exec(
        "UPDATE posts SET active = 0, last_error = 'Not posted' WHERE id = ?",
        id,
      );
      core.storage.kv.put(`ca-retry:${id}`, 2);
    });
    await dispatch();
    expect((await notices()).map((n) => n.id).sort()).toEqual(
      [`${id}:${kim}`, `${id}:${raj}`].sort(),
    );
  });
  it("is posted with the card, edited in place as answers change, and leads to the game", async () => {
    await seed();
    const g = await game(nowSeconds() + 30 * HOUR);
    discord();
    await dispatch();
    const post = (await caPosts()).find((p) => p.id === `ca:${g}:status`);
    expect(post?.channel_id).toBe(thread);
    const render = () =>
      inServer((core) => {
        const row = {
          id: `ca:${g}:status`,
          kind: "ca-status",
        } as never;
        return {
          message: ALERT_POSTS["ca-status"].render(core, row),
          phase: ALERT_POSTS["ca-status"].phase(core, row),
        };
      });
    const before = await render();
    expect(text(before.message)).toContain("and 3 have not answered");
    expect(text(before.message)).toContain(`tm:game:${g}:manage`);
    await answer(g, "pat", "in");
    const after = await render();
    expect(after.phase).not.toBe(before.phase);
    expect(text(after.message)).toContain("and 2 have not answered");
    // Same state, same phase.
    expect((await render()).phase).toBe(after.phase);
    expect(await caPosts()).toHaveLength(1);
  });
});

describe("a cause that comes back", () => {
  it("gets a fresh post at the bottom of the thread, on the same row, once", async () => {
    await seed();
    const g = await game(nowSeconds() + 30 * HOUR);
    const input = {
      kind: "eligibility" as const,
      teamId: "t1",
      gameId: g,
      key: "susp:1",
      mention: true,
      title: "Suspended player in the lineup",
      lines: ["Lee"],
      now: nowSeconds(),
    };
    discord();
    const first = await inServer((core) => raiseAlert(core, input));
    await alarm();
    await alarm();
    const sent = (method: string) =>
      path(`/channels/${thread}/messages`, method).length;
    expect(sent("POST")).toBeGreaterThanOrEqual(1);
    const before = sent("POST");
    await inServer((core) => resolveAlert(core, first.id, nowSeconds()));
    await alarm();
    await alarm();
    const again = await inServer((core) => raiseAlert(core, input));
    expect(again).toEqual({ id: first.id, created: false });
    const patches = path(/\/messages\/[^/]+$/, "PATCH").length;
    await alarm();
    await alarm();
    expect(sent("POST")).toBe(before + 1);
    expect(path(/\/messages\/[^/]+$/, "PATCH")).toHaveLength(patches);
    const total = calls.length;
    await alarm();
    expect(calls).toHaveLength(total);
    expect(
      (await alerts()).filter((a) => a.kind === "eligibility"),
    ).toHaveLength(1);
  });
});

describe("the tick", () => {
  it("raises, posts and stops waking when nothing is pending, across a restart", async () => {
    await seed();
    await inServer((_, sql) => chooseBook(sql, "t1"));
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE team_game_settings SET min_dressed = 10 WHERE team_id = '*'",
      ),
    );
    const g = await game(nowSeconds() + 30 * HOUR);
    await answer(g, "pat", "in");
    discord();
    await alarm();
    await evictDurableObjectSafe();
    await alarm();
    const kinds = (await alerts()).map((a) => a.kind);
    expect(kinds).toEqual(["below-start"]);
    expect(path(`/channels/${channel}/threads`, "POST")).toHaveLength(1);
    const wake = await inServer((core) => teamModule.wake(core));
    expect(wake.every((time) => time > Date.now())).toBe(true);
  });
});

describe("with Teams off", () => {
  const setTeams = (on: boolean) =>
    inServer((core) =>
      core.storage.kv.put("modules", { team: { on, at: 0, by: "test" } }),
    );

  it("raises and posts nothing, keeps no alarm due, and resumes once when on again", async () => {
    await seed();
    await inServer((_, sql) => chooseBook(sql, "t1"));
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE team_game_settings SET min_dressed = 10 WHERE team_id = '*'",
      ),
    );
    const g = await game(nowSeconds() + 30 * HOUR);
    await answer(g, "pat", "in");
    discord();
    await setTeams(false);
    await alarm();
    expect(await alerts()).toEqual([]);
    expect(calls).toEqual([]);
    const next = await inServer((core) => core.storage.getAlarm());
    expect(next === null || next > Date.now()).toBe(true);
    await setTeams(true);
    await alarm();
    expect((await alerts()).map((a) => a.kind)).toEqual(["below-start"]);
    expect(path(`/channels/${channel}/threads`, "POST")).toHaveLength(1);
    // The alert and its status card go out on the next alarm, once; later alarms send nothing more.
    await alarm();
    const sent = calls.length;
    expect(path(`/channels/${thread}/messages`, "POST")).toHaveLength(2);
    await alarm();
    expect(calls).toHaveLength(sent);
    expect((await alerts()).map((a) => a.kind)).toEqual(["below-start"]);
    const wake = await inServer((core) => teamModule.wake(core));
    expect(wake.every((time) => time > Date.now())).toBe(true);
  });
});

const evictDurableObjectSafe = () => evictDurableObject(workshop());

describe("the message of a request to join", () => {
  const joins = () =>
    inServer((_, sql) =>
      sql
        .exec<{ id: string; channel_id: string; revision: number }>(
          "SELECT id, channel_id, revision FROM posts WHERE kind = 'join-ask'",
        )
        .toArray(),
    );
  const asked = async () => {
    await seed();
    await inServer((_, sql) => {
      sql.exec("INSERT INTO people (id, name) VALUES ('ann', 'Ann')");
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES ('100000000000000064', 'ann', '[]')",
      );
      sql.exec(
        "INSERT INTO members (id, name) VALUES ('100000000000000064', '<@1> *Ann*')",
      );
      sql.exec(
        "INSERT INTO join_requests (id, person_id, team_id, asked_at) VALUES ('j1', 'ann', 't1', ?)",
        nowSeconds(),
      );
    });
    discord();
  };

  it("is one message in the thread, also after a restart, and is edited by the answer", async () => {
    await asked();
    await evictDurableObject(workshop());
    await dispatch();
    await dispatch();
    expect(await joins()).toEqual([
      { id: "join:j1", channel_id: thread, revision: expect.any(Number) },
    ]);
    await alarm();
    const sent = text(path(`/channels/${thread}/messages`, "POST"));
    expect(sent).toContain("join?");
    expect(sent).toContain("tm:join:j1:accept");
    expect(sent).not.toContain("<@1> *Ann*");
    const reply = await inServer((core) =>
      joinPress({
        core,
        actor: { id: kim, name: "Kim", roles: [role, captainRole] },
        access: { manager: false },
        target: { scope: "join", subject: "j1", action: "accept" },
      } as unknown as TeamContext),
    );
    expect(text(reply)).toContain("Accepted");
    expect(text(reply)).not.toContain("tm:join:");
    calls.length = 0;
    await evictDurableObject(workshop());
    await alarm();
    expect(text(path("/messages", "PATCH"))).toContain("Accepted");
    expect(path(`/channels/${thread}/messages`, "POST")).toEqual([]);
  });

  it("reaches nobody while a block stands", async () => {
    await asked();
    await inServer((_, sql) =>
      sql.exec(
        "INSERT INTO person_blocks (id, owner, target, source, blocked_at) VALUES ('b', ?, '100000000000000064', 'player', 0)",
        raj,
      ),
    );
    await dispatch();
    await alarm();
    expect(await joins()).toEqual([]);
    expect(text(calls)).not.toContain("join?");
  });
});

describe("the first evening with a letter", () => {
  const lee = "100000000000000209";
  const join = () =>
    inServer((_, sql) => {
      sql.exec("INSERT INTO people (id, name) VALUES ('lee', 'Lee')");
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'lee', ?)",
        lee,
        JSON.stringify([role, captainRole]),
      );
    });
  const wears = (letter: boolean) =>
    inServer((_, sql) => {
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE discord_id = ?",
        JSON.stringify(letter ? [role, captainRole] : [role]),
        lee,
      );
    });
  // Check again waits between looks, so the clock moves on first.
  const check = () => {
    vi.setSystemTime(Date.now() + 3_600_000);
    return inServer((core) => checkThreadAgain(core, "t1", nowSeconds()));
  };
  const seats = () =>
    inServer((_, sql) =>
      sql
        .exec<{ id: string; active: number }>(
          "SELECT id, active FROM posts WHERE kind = 'ca-seat' ORDER BY id",
        )
        .toArray(),
    );
  const rang = () =>
    path(`/channels/${thread}/messages`, "POST").filter((call) =>
      JSON.stringify(call.body).includes(`<@${lee}>`),
    );
  const begun = async () => {
    await seed();
    await game(nowSeconds() + 48 * HOUR);
    discord();
    await check();
  };

  it("says nothing to those there when the thread begins", async () => {
    await begun();
    expect(await seats()).toEqual([
      { id: "seat:t1:kim", active: 0 },
      { id: "seat:t1:raj", active: 0 },
    ]);
  });

  it("says nothing to those who were in the thread before", async () => {
    await seed();
    await inServer((_, sql) => {
      sql.exec(
        "INSERT INTO ca_threads (team_id, thread_id, created_at) VALUES ('t1', ?, 0)",
        thread,
      );
      for (const user of [kim, raj])
        sql.exec(
          "INSERT INTO ca_thread_members (team_id, user_id) VALUES ('t1', ?)",
          user,
        );
    });
    discord();
    await check();
    expect(await seats()).toEqual([]);
  });

  it("is one message to a new Captain, however often the letter is given", async () => {
    await begun();
    await join();
    await check();
    await alarm();
    expect(rang()).toHaveLength(1);
    expect(rang()[0]?.body).toMatchObject({
      allowed_mentions: { users: [lee] },
    });
    const said = JSON.stringify(rang()[0]?.body);
    expect(said).toContain("you wear a C now");
    expect(said).toContain("Ask for a goalie");
    await wears(false);
    await check();
    await wears(true);
    await check();
    await alarm();
    expect(rang()).toHaveLength(1);
  });

  it("is not sent once the letter is gone", async () => {
    await begun();
    await join();
    await check();
    await wears(false);
    await alarm();
    expect(rang()).toEqual([]);
  });

  it("goes with a forgotten person, a joined record and a deleted team", async () => {
    await begun();
    await inServer((core) => forgetKeptFor(core, "kim"));
    expect((await seats()).map((row) => row.id)).toEqual(["seat:t1:raj"]);
    await inServer((_, sql) => moveSeats(sql, "raj", "raj2"));
    expect((await seats()).map((row) => row.id)).toEqual(["seat:t1:raj2"]);
    await inServer((core) => forgetTeamThreads(core.storage, "t1"));
    expect(await seats()).toEqual([]);
  });
});
