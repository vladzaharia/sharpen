import {
  env,
  evictDurableObject,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  JOIN_ANSWER_REFUSAL,
  JOIN_ASK_REFUSAL,
  JOIN_ENDED,
  JOIN_LIMIT_REFUSAL,
  JOIN_ROSTER_REFUSAL,
  teamOffRefusal,
} from "../src/copy";
import type { Core } from "../src/core/module";
import type { Actor } from "../src/settings";
import { joinMessage } from "../src/team/join-post";
import { hideLeaguePlayer } from "../src/team/league/hidden";
import { removable, removeManualPlayer } from "../src/team/manual-player";
import { teamModule } from "../src/team/module";
import { guildId, userId, workshop } from "./helpers";
import { signedIn } from "./session";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
const START = new Date("2030-01-01T20:00:00Z");
beforeEach(() => {
  vi.setSystemTime(START);
});
afterEach(() => {
  vi.useRealTimers();
});

const [blue, red, captainRole, alternateRole, managerRole] = [
  "31",
  "32",
  "41",
  "42",
  "43",
].map((n) => `1000000000000000${n}`) as [
  string,
  string,
  string,
  string,
  string,
];
const actor = (id: string, name: string, roles: string[]): Actor => ({
  id,
  name,
  roles,
  permissions: "0",
});
const captain = actor("100000000000000201", "Cap", [blue, captainRole]);
const alternate = actor("100000000000000202", "Alt", [blue, alternateRole]);
const player = actor("100000000000000203", "Mate", [blue]);
const rival = actor("100000000000000204", "Rival", [red, captainRole]);
const manager = actor("100000000000000205", "Boss", [managerRole]);
const former = actor("100000000000000206", "Old", [captainRole]);
const elsewhere = actor("100000000000000207", "Far", ["100000000000000099"]);
const asker = actor(userId, "<@1> *Ann*", []);
const PEOPLE: [Actor, string][] = [
  [captain, "cap"],
  [alternate, "alt"],
  [player, "mate"],
  [rival, "riv"],
  [manager, "mgr"],
  [former, "old"],
  [elsewhere, "far"],
  [asker, "ann"],
];

const inServer = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) => run(state.storage.sql));
const call = <T>(run: (w: import("../src/workshop").Workshop) => Promise<T>) =>
  runInDurableObject(workshop(), run);
const view = async (who = asker) => {
  const out = await call((w) => w.joinView(who));
  if ("error" in out) throw new Error(out.error);
  return out.result;
};
const ask = (team = "t1", who = asker) =>
  call((w) => w.joinAction(who, { action: "ask", team }));
const takeBack = (id: string, who = asker) =>
  call((w) => w.joinAction(who, { action: "take-back", id }));
const list = (who: Actor, team: string | null = "t1") =>
  call((w) => w.joinRequests(who, team));
const answer = (who: Actor, id: string, accept: boolean, roster?: string) =>
  call((w) => w.joinAnswer(who, { id, accept, ...(roster ? { roster } : {}) }));
const requestId = async () => (await view()).request?.id ?? "";
const rows = () =>
  inServer((sql) =>
    sql
      .exec<{ state: string; team_id: string }>(
        "SELECT state, team_id FROM join_requests ORDER BY rowid",
      )
      .toArray(),
  );
const members = () =>
  inServer((sql) =>
    sql.exec("SELECT team_id, person_id FROM team_players").toArray(),
  );
const block = (one: Actor, other: Actor) =>
  inServer((sql) =>
    sql.exec(
      "INSERT INTO person_blocks (id, owner, target, source, blocked_at) VALUES (?, ?, ?, 'player', 0)",
      crypto.randomUUID(),
      one.id,
      other.id,
    ),
  );

async function seed() {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const { sql, kv } = state.storage;
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue Team'), ('t2', 'Red Team')",
    );
    for (const [team, role] of [
      ["t1", blue],
      ["t2", red],
    ])
      sql.exec(
        "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        team,
        role,
      );
    for (const [who, person] of PEOPLE) {
      sql.exec(
        "INSERT OR IGNORE INTO people (id, name, number) VALUES (?, ?, '')",
        person,
        who.name,
      );
      sql.exec(
        "INSERT OR REPLACE INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        who.id,
        person,
        JSON.stringify(who.roles),
      );
      sql.exec(
        "INSERT OR REPLACE INTO members (id, name) VALUES (?, ?)",
        who.id,
        who.name,
      );
    }
    kv.put("guild-id", guildId);
    kv.put("settings", {
      ...kv.get<object>("settings"),
      timeZone: "America/Los_Angeles",
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      managerRoleIds: [managerRole],
    });
    kv.put("modules", { team: { on: true, at: 0, by: "test" } });
  });
}

describe("asking", () => {
  it("shows teams and the own request only, keeps one open, and pauses a team after a no", async () => {
    await seed();
    expect((await view()).teams).toEqual([
      { id: "t1", name: "Blue Team", logo: null, canAsk: true },
      { id: "t2", name: "Red Team", logo: null, canAsk: true },
    ]);
    await ask();
    await ask();
    expect(await ask("t2")).toEqual({ error: JOIN_ASK_REFUSAL });
    expect(await ask("t1", player)).toEqual({ error: JOIN_ASK_REFUSAL });
    expect(await rows()).toHaveLength(1);
    const id = await requestId();
    await answer(captain, id, false);
    const after = await view();
    expect(after.request).toEqual({
      id,
      team: "t1",
      state: "not-accepted",
      askedAt: START.getTime() / 1000,
    });
    expect(after.teams.map((t) => t.canAsk)).toEqual([false, true]);
    expect(await ask("t1")).toEqual({ error: JOIN_ASK_REFUSAL });
    expect(await ask("t2")).toHaveProperty("result");
  });

  it("allows a few a day with presses at once", async () => {
    await seed();
    await Promise.all([ask(), ask(), ask()]);
    expect(await rows()).toHaveLength(1);
    for (let i = 0; i < 2; i++) {
      await takeBack(await requestId());
      await ask();
    }
    await takeBack(await requestId());
    const out = await Promise.all([ask(), ask("t2")]);
    expect(out).toEqual([
      { error: JOIN_LIMIT_REFUSAL },
      { error: JOIN_LIMIT_REFUSAL },
    ]);
    expect(await rows()).toHaveLength(3);
  });

  it("runs out after 14 days, on leaving, deletion, an archived team and removal of Sharpen", async () => {
    await seed();
    await ask();
    vi.setSystemTime(START.getTime() + 14 * 86400_000 - 1000);
    expect((await view()).request?.state).toBe("asked");
    vi.setSystemTime(START.getTime() + 14 * 86400_000);
    await evictDurableObject(workshop());
    await call((w) => w.alarm());
    expect((await rows())[0]?.state).toBe("run-out");
    const next = async (end: () => Promise<unknown>) => {
      vi.setSystemTime(Date.now() + 86400_000);
      await ask("t2");
      expect((await rows()).at(-1)?.state).toBe("asked");
      await end();
      expect((await rows()).at(-1)?.state).toBe("run-out");
    };
    await next(async () => {
      await inServer((sql) =>
        sql.exec("UPDATE members SET left_at = 1 WHERE id = ?", asker.id),
      );
      await list(manager, null);
      await inServer((sql) => sql.exec("UPDATE members SET left_at = NULL"));
    });
    await next(async () => {
      await (env as import("../src/env").Env).ACCOUNTS.prepare(
        "INSERT INTO account_deletions (account_id, discord_id, receipt, requested_at) VALUES ('a', ?, 'r', 0)",
      )
        .bind(asker.id)
        .run();
      await list(manager, null);
      await (env as import("../src/env").Env).ACCOUNTS.prepare(
        "DELETE FROM account_deletions",
      ).run();
    });
    await next(async () => {
      await inServer((sql) =>
        sql.exec("UPDATE teams SET archived_at = 1 WHERE id = 't2'"),
      );
      await list(manager, null);
      await inServer((sql) => sql.exec("UPDATE teams SET archived_at = NULL"));
    });
    await next(() => call((w) => w.forgetServer()));
  });
});

describe("answering", () => {
  it("lets only the team's Captain, Alternate or a manager read and answer", async () => {
    await seed();
    await ask();
    const id = await requestId();
    for (const who of [asker, player, rival, former, elsewhere]) {
      expect(await list(who)).toEqual({ error: JOIN_ANSWER_REFUSAL });
      expect(await list(who, null)).toEqual({ error: JOIN_ANSWER_REFUSAL });
      expect(await answer(who, id, true)).toEqual({
        error: JOIN_ANSWER_REFUSAL,
      });
      expect(await takeBack(id, who)).toEqual(
        who === asker ? expect.anything() : { error: JOIN_ASK_REFUSAL },
      );
      if (who === asker) await ask();
    }
    const open = await requestId();
    for (const who of [captain, alternate, manager]) {
      const out = await list(who);
      expect(out).toMatchObject({
        result: { requests: [{ id: open, name: asker.name, team: "t1" }] },
      });
      expect(JSON.stringify(out).includes('"roster"')).toBe(who === manager);
    }
    expect(await list(captain, null)).toEqual({ error: JOIN_ANSWER_REFUSAL });
    expect(await answer(captain, "nothing", true)).toEqual({
      error: JOIN_ANSWER_REFUSAL,
    });
  });

  it("counts the first answer, and no answer after a take back", async () => {
    await seed();
    await ask();
    let id = await requestId();
    const both = await Promise.all([
      answer(captain, id, true),
      answer(alternate, id, false),
    ]);
    expect(both[0]).toEqual(both[1]);
    expect(await rows()).toHaveLength(1);
    await inServer((sql) => sql.exec("DELETE FROM team_players"));
    await ask("t2");
    id = await requestId();
    const race = await Promise.all([takeBack(id), answer(rival, id, true)]);
    expect(race[1]).toEqual({ result: { state: "taken-back", team: "t2" } });
    expect(await members()).toEqual([]);
  });

  it("checks the letter and the membership at the answer", async () => {
    await seed();
    await ask();
    const id = await requestId();
    expect(await list(captain)).toHaveProperty("result");
    expect(await answer({ ...captain, roles: [blue] }, id, true)).toEqual({
      error: JOIN_ANSWER_REFUSAL,
    });
    expect(
      await answer({ ...captain, roles: [captainRole] }, id, true),
    ).toEqual({ error: JOIN_ANSWER_REFUSAL });
    expect(await members()).toEqual([]);
  });

  it("ends as already on the team for who got the team's role meanwhile", async () => {
    await seed();
    await ask();
    const id = await requestId();
    await inServer((sql) =>
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE discord_id = ?",
        JSON.stringify([blue]),
        asker.id,
      ),
    );
    expect(await answer(captain, id, false)).toEqual({
      result: { state: "on-team", team: "t1" },
    });
    const said = await runInDurableObject(workshop(), (_, { storage }) =>
      JSON.stringify(joinMessage({ storage, env: env as Core["env"] }, id)),
    );
    expect(said).toContain(JOIN_ENDED["on-team"]);
    expect(said).not.toContain("Run out");
  });

  it("runs out for who joined another team meanwhile", async () => {
    await seed();
    await ask();
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t2', 'ann', 'test', 0)",
      ),
    );
    await list(manager, null);
    expect((await rows())[0]?.state).toBe("run-out");
  });

  it("makes a member without a letter, who can be removed again", async () => {
    await seed();
    await ask();
    expect(await answer(captain, await requestId(), true)).toEqual({
      result: { state: "accepted", team: "t1" },
    });
    expect(await members()).toEqual([{ team_id: "t1", person_id: "ann" }]);
    expect((await view()).teams).toEqual([]);
    expect(await list(asker)).toEqual({ error: JOIN_ANSWER_REFUSAL });
    await inServer((sql) => {
      removeManualPlayer(
        sql,
        { actorId: captain.id, access: { manager: true }, rank: () => null },
        0,
        { teamId: "t1", personId: "ann" },
      );
    });
    expect(await members()).toEqual([]);
  });

  it("keeps a person with a league entry, and offers no removal", async () => {
    await seed();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'khl', '1', '9', '5', 'test', 1)",
      );
      sql.exec(
        "INSERT INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', '1', '10', 'Sam Hall', 0)",
      );
      sql.exec(
        "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, first_seen, last_seen) VALUES ('khl', '1', '9', '5', '10', 0, 0)",
      );
    });
    await ask();
    await answer(manager, await requestId(), true, "khl:1:10");
    await inServer((sql) => {
      expect(removable(sql, "t1", "ann")).toBe(false);
      expect(() =>
        removeManualPlayer(
          sql,
          {
            actorId: captain.id,
            access: { manager: false },
            rank: () => "captain",
          },
          0,
          { teamId: "t1", personId: "ann" },
        ),
      ).toThrow();
    });
    expect(await members()).toEqual([{ team_id: "t1", person_id: "ann" }]);
  });

  it("sends the site's own picture of the asker, or none", async () => {
    await seed();
    await ask();
    expect(await list(captain)).toMatchObject({
      result: { requests: [{ avatar: null }] },
    });
    const hash = "0123456789abcdef0123456789abcdef";
    await inServer((sql) => {
      sql.exec("UPDATE members SET avatar = ? WHERE id = ?", hash, asker.id);
    });
    expect(await list(captain)).toMatchObject({
      result: { requests: [{ avatar: `/avatars/${asker.id}/${hash}.png` }] },
    });
  });

  it("gives a free roster entry only through a manager, never a taken one and never a second", async () => {
    await seed();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'khl', '1', '9', '5', 'test', 1)",
      );
      for (const [ref, name] of [
        ["10", "Sam Hall"],
        ["11", "Sam Hall"],
        ["12", "Taken"],
      ]) {
        sql.exec(
          "INSERT INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', '1', ?, ?, 0)",
          ref,
          name,
        );
        sql.exec(
          "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, first_seen, last_seen) VALUES ('khl', '1', '9', '5', ?, 0, 0)",
          ref,
        );
      }
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('mgr', 'khl', '1', '12', 'test', 0)",
      );
      sql.exec(
        "UPDATE league_roster SET roster_number = '19' WHERE player_ref = '11'",
      );
      hideLeaguePlayer(sql, {
        provider: "khl",
        leagueRef: "1",
        playerRef: "11",
      });
    });
    await ask();
    const id = await requestId();
    const listed = await list(manager);
    expect(listed).toMatchObject({
      result: {
        requests: [
          {
            roster: [
              { ref: "khl:1:10", name: "Sam Hall" },
              { ref: "khl:1:11", name: "Player", number: "19" },
            ],
          },
        ],
      },
    });
    expect(await answer(captain, id, true, "khl:1:10")).toEqual({
      error: JOIN_ROSTER_REFUSAL,
    });
    expect(await answer(manager, id, true, "khl:1:12")).toEqual({
      error: JOIN_ROSTER_REFUSAL,
    });
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('ann', 'khl', '1', '99', 'test', 0)",
      ),
    );
    expect(await answer(manager, id, true, "khl:1:10")).toEqual({
      error: JOIN_ROSTER_REFUSAL,
    });
    expect(await members()).toEqual([]);
    await inServer((sql) =>
      sql.exec("DELETE FROM player_league_links WHERE person_id = 'ann'"),
    );
    await answer(manager, id, true, "khl:1:11");
    expect(
      await inServer((sql) =>
        sql
          .exec(
            "SELECT player_ref FROM player_league_links WHERE person_id = 'ann'",
          )
          .toArray(),
      ),
    ).toEqual([{ player_ref: "11" }]);
    expect(
      await inServer((sql) =>
        sql.exec("SELECT hidden FROM forgotten_league_players").toArray(),
      ),
    ).toEqual([{ hidden: 0 }]);
  });

  it("holds a blocked person's request, in either direction, while it looks sent", async () => {
    for (const [one, other] of [
      [captain, asker],
      [asker, captain],
    ] as const) {
      await seed();
      await inServer((sql) => {
        sql.exec("DELETE FROM person_blocks");
        sql.exec("DELETE FROM join_requests");
      });
      await block(one, other);
      await ask();
      const id = await requestId();
      expect((await view()).request?.state).toBe("asked");
      for (const who of [captain, alternate, manager]) {
        expect(await list(who)).toEqual({ result: { requests: [] } });
        expect(await answer(who, id, true)).toEqual({
          error: JOIN_ANSWER_REFUSAL,
        });
      }
    }
  });
});

describe("the routes", () => {
  const paths = [
    "/api/player/join",
    "/api/gameday/bench/joins?team=t1",
    "/api/people/join-requests",
  ];
  it("refuses without session, Origin or token, in one shape, and answers no-store", async () => {
    await seed();
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith(`/members/${userId}`))
        return Response.json({ roles: [], user: { username: "Ann" } });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, name: "everyone", permissions: "0" },
        ]);
      if (url.endsWith(`/guilds/${guildId}`))
        return Response.json({ owner_id: "100000000000000099" });
      throw new Error("Unexpected network request");
    });
    const { cookie, csrf } = await signedIn({ id: userId, name: "Ann" });
    const send = (
      path: string,
      headers: Record<string, string>,
      body?: object,
    ) =>
      SELF.fetch(
        `https://sharpen.example${path}${path.includes("?") ? "&" : "?"}guild=${guildId}`,
        {
          method: body ? "POST" : "GET",
          headers: { "Content-Type": "application/json", ...headers },
          ...(body ? { body: JSON.stringify(body) } : {}),
        },
      );
    const good = {
      Cookie: cookie,
      Origin: "https://sharpen.example",
      "X-CSRF-Token": csrf,
    };
    for (const path of paths) {
      expect((await send(path, {})).status).toBe(401);
      expect((await send(path, {}, { action: "ask", team: "t1" })).status).toBe(
        401,
      );
      for (const headers of [
        { ...good, Origin: "https://evil.example" },
        { ...good, "X-CSRF-Token": "no" },
      ]) {
        const refused = await send(path, headers, {
          action: "ask",
          team: "t1",
        });
        expect(refused.status).toBe(403);
      }
    }
    expect(await rows()).toEqual([]);
    const sent = await send(paths[0] as string, good, {
      action: "ask",
      team: "t1",
    });
    expect(sent.status).toBe(200);
    expect(sent.headers.get("Cache-Control")).toContain("no-store");
    for (const path of paths.slice(1)) {
      const refused = await send(path, good);
      expect([refused.status, await refused.json()]).toEqual([
        403,
        { error: JOIN_ANSWER_REFUSAL },
      ]);
    }
  });
});

describe("a server without the requests' table", () => {
  it("still forgets a server and refuses a read in words", async () => {
    await seed();
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec("DROP TABLE join_requests");
      state.storage.kv.put("module-broken:team", "test");
    });
    for (const out of [
      await call((w) => w.joinView(asker)),
      await ask(),
      await list(captain),
      await answer(captain, "none", true),
    ])
      expect(out).toEqual({ error: teamOffRefusal(true) });
    await call((w) => w.forgetServer());
    await runInDurableObject(workshop(), async (_, state) => {
      expect(state.storage.kv.get("absent-since")).toBeDefined();
      expect(await state.storage.getAlarm()).not.toBeNull();
    });
  });
});
