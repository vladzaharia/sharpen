import {
  env,
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import type { AskLedger } from "../src/ask-ledger";
import type { Core } from "../src/core/module";
import { openGeneration, recordPage } from "../src/core/platform";
import type { Env } from "../src/env";
import { keepAway } from "../src/people/removed";
import { lookAt } from "../src/person-removal/look";
import { continueRemovals } from "../src/person-removal/outside";
import { removePerson } from "../src/person-removal/store";
import { currentRoster } from "../src/team/league/matching";
import { applyPlayerAction, playersView } from "../src/team/players";
import { gameStats } from "../src/team/stats";
import { namespace } from "./helpers";
import { signedIn } from "./session";
import { expectLogs, loggedLines } from "./setup";

const OPERATOR = "100000000000000900";
const ACCOUNT = "310000000000000001";
const OTHER = "310000000000000002";
const THEM = "person-zelda-1";
const MATE = "person-reilly-2";
const NAME = "Zelda Quimby";
const ROLES = {
  captainRoleId: "role-c",
  alternateRoleId: "role-a",
  administratorRoleIds: ["role-admin"],
};
const STEPS = ["asks", "pools", "directory", "record", "proof"];
const origin = "https://sharpen.example";

let servers = 0;
const nextServer = () =>
  `2000000000000000${String(++servers).padStart(2, "0")}`;
const server = (id: string) => namespace().getByName(id);
const inside = <T>(
  id: string,
  run: (storage: DurableObjectStorage, instance: unknown) => T | Promise<T>,
) =>
  runInDurableObject(server(id), (instance, state) =>
    run(state.storage, instance),
  );
type Equipped = { refreshEquipment(): Promise<void> };
const directory = () => namespace().getByName("member-directory");
const pool = (id: string) => env.EQUIPMENT_POOLS.getByName(`private:${id}`);

/** Two people on one team, one of them with a ring change in the server's pool. */
async function club(id: string) {
  await inside(id, async (storage) => {
    const { sql } = storage;
    sql.exec("INSERT INTO teams (id,name) VALUES ('blue','Letterkenny')");
    for (const [person, account, name] of [
      [THEM, ACCOUNT, NAME],
      [MATE, OTHER, "Reilly"],
    ] as const) {
      sql.exec(
        "INSERT INTO people (id,name,number) VALUES (?,?,'9')",
        person,
        name,
      );
      sql.exec(
        "INSERT INTO profiles (discord_id,person_id,roles) VALUES (?,?,'[]')",
        account,
        person,
      );
      sql.exec(
        "INSERT INTO team_players (team_id,person_id,added_by,added_at) VALUES ('blue',?,?,1)",
        person,
        OTHER,
      );
    }
    await storage.deleteAlarm();
  });
  // The server's own pool is made on its first read.
  await inside(id, async (storage, instance) => {
    await (instance as Equipped).refreshEquipment();
    await storage.deleteAlarm();
  });
  await runInDurableObject(pool(id), (_, { storage }) => {
    storage.sql.exec(
      "INSERT INTO history VALUES ('h1',1,1,1,1,1,2,?)",
      ACCOUNT,
    );
    storage.sql.exec(
      "INSERT INTO operations VALUES (?,'{}')",
      `${id}:manual:${ACCOUNT}:r1`,
    );
    storage.sql.exec("UPDATE pool SET revision=revision+1");
  });
}
const pooled = (id: string) =>
  runInDurableObject(pool(id), (_, { storage }) =>
    JSON.stringify([
      storage.sql.exec("SELECT * FROM history").toArray(),
      storage.sql.exec("SELECT * FROM operations").toArray(),
    ]),
  );

/** The change alone, without the alarm that follows it. */
const remove = (id: string, person = THEM, league = false) =>
  inside(id, (storage) => {
    const now = Math.floor(Date.now() / 1000);
    const look = lookAt(storage, person, { now, roles: ROLES });
    return removePerson({ storage } as Core, person, {
      operatorId: OPERATOR,
      now,
      shown: {
        name: look?.name ?? "",
        counts: look?.counts ?? [],
        film: true,
      },
      roles: ROLES,
      keepAway,
      league,
    });
  });
const run = (id: string, over: object = {}) =>
  inside(id, async (storage) => {
    await continueRemovals({
      storage,
      env: { ...env, ...over } as unknown as Env,
      serverId: id,
    });
    await storage.deleteAlarm();
  });
const removals = (id: string) =>
  inside(id, ({ sql }) =>
    sql
      .exec<{ id: string; step: string; ids: string | null }>(
        "SELECT id,step,ids FROM person_removals ORDER BY rowid",
      )
      .toArray(),
  );
/** The hour has passed. */
const ripe = (id: string) =>
  inside(id, ({ kv }) => {
    for (const [key] of kv.list({ prefix: "removal-wait:" })) kv.delete(key);
  });
const audit = (id: string) =>
  runInDurableObject(directory(), (_, { storage }) =>
    storage.sql
      .exec<{ action: string; detail: string | null }>(
        "SELECT operator_id,action,guild_id,detail FROM platform_audit WHERE guild_id=? ORDER BY id",
        id,
      )
      .toArray(),
  );
const down = async () => {
  throw new Error("down");
};
/** The directory with one of its methods out of reach. */
const without = (method: "platformForgetAudit" | "platformRemovedPerson") => ({
  getByName: () => ({
    platformForgetAudit: (guildId: string, ids: string[]) =>
      directory().platformForgetAudit(guildId, ids),
    platformRemovedPerson: down,
    [method]: down,
  }),
});

it("two removals waiting at once", async () => {
  const id = nextServer();
  await club(id);
  await remove(id);
  await remove(id, MATE);
  await run(id);
  expect(await removals(id)).toMatchObject([
    { step: "done", ids: null },
    { step: "done", ids: null },
  ]);
  expect((await audit(id)).map((row) => row.action)).toEqual([
    "person-removed",
    "person-removed",
  ]);
});

it("goes on after a restart at each outside step, twice each", async () => {
  expectLogs("person_removal_waits");
  const id = nextServer();
  await club(id);
  await remove(id);
  const ids = (await removals(id))[0]?.ids;
  for (const [step, over] of [
    [
      "pools",
      { EQUIPMENT_POOLS: { getByName: () => ({ forgetPeople: down }) } },
    ],
    ["directory", { WORKSHOPS: without("platformForgetAudit") }],
    ["record", { WORKSHOPS: without("platformRemovedPerson") }],
  ] as const) {
    await run(id, over);
    await evictDurableObject(server(id));
    // Not before the hour is over.
    await run(id);
    expect((await removals(id))[0]?.step).toBe(step);
    await ripe(id);
  }
  // Something the second search cannot clear keeps the ids in the row.
  await inside(id, ({ sql }) => {
    sql.exec("INSERT INTO ring_history VALUES ('h1',1,1,1,1,1,2,?)", ACCOUNT);
    sql.exec(
      "CREATE TRIGGER stays BEFORE UPDATE ON ring_history BEGIN SELECT RAISE(IGNORE); END",
    );
  });
  await run(id);
  expect((await removals(id))[0]).toMatchObject({ step: "proof", ids });
  expect(loggedLines().join()).toContain('"table":"ring_history"');
  const said = async () => {
    const { id: removal } = (await removals(id))[0] as { id: string };
    return server(id).platformRemoval(removal);
  };
  expect(await said()).toMatchObject({ left: 1, kinds: ["sharpening"] });
  await inside(id, ({ sql }) => sql.exec("DROP TRIGGER stays"));
  await ripe(id);
  // So do files that somebody may still be in.
  await inside(id, ({ sql }) => {
    sql.exec(
      "INSERT INTO hone_path_films(team_id,film,recording,parts) VALUES('blue','game-x','{}','[]')",
    );
    sql.exec(
      "INSERT INTO hone_bodies(team_id,film,state,next_at,stale) VALUES('blue','game-x','waiting',9999999999,1)",
    );
  });
  await run(id);
  expect((await removals(id))[0]).toMatchObject({ step: "proof", ids });
  expect(await said()).toMatchObject({ left: 1, kinds: ["film"] });
  await inside(id, ({ sql }) => sql.exec("UPDATE hone_bodies SET stale=0"));
  await ripe(id);
  await run(id);
  expect(await said()).toMatchObject({ left: 0, kinds: [], step: "done" });
  expect((await removals(id))[0]).toMatchObject({ step: "done", ids: null });
  for (const step of STEPS)
    for (let time = 0; time < 2; time++) {
      await inside(id, ({ sql }) =>
        sql.exec(
          "UPDATE person_removals SET step=?,ids=?",
          step,
          ids as string,
        ),
      );
      await evictDurableObject(server(id));
      await run(id);
      expect((await removals(id))[0]).toMatchObject({
        step: "done",
        ids: null,
      });
    }
  expect((await audit(id)).map((row) => row.action)).toEqual([
    "person-removed",
  ]);
  expect(await pooled(id)).not.toContain(ACCOUNT);
  expect(await pooled(id)).toContain(`${id}:manual:gone:r1`);
  for (const line of loggedLines())
    expect(line).not.toMatch(new RegExp(`${ACCOUNT}|${THEM}|${NAME}`));
});

it("gives back the hours this server held and no others", async () => {
  expectLogs("person_removal_waits");
  const id = nextServer();
  await club(id);
  const from = Math.floor(Date.now() / 1000) + 86_400;
  const ledger = (
    env.ASK_LEDGERS as unknown as DurableObjectNamespace<AskLedger>
  ).getByName(ACCOUNT);
  await ledger.claim("here", from, from + 3600);
  await ledger.claim("elsewhere", from + 7200, from + 10_800);
  await inside(id, ({ sql }) => {
    for (const [claim, state] of [
      ["here", "held"],
      ["never-taken", "clash"],
    ])
      sql.exec(
        "INSERT INTO sub_ask_claims (ask_id,discord_id,id,starts_at,ends_at,state,press,at) VALUES (?1,?2,?1,?3,?4,?5,'p',1)",
        claim as string,
        ACCOUNT,
        from,
        from + 3600,
        state as string,
      );
  });
  await remove(id);
  const claims = () =>
    inside(
      id,
      ({ sql }) =>
        sql
          .exec<{ claims: string | null }>("SELECT claims FROM person_removals")
          .one().claims,
    );
  const noted = JSON.stringify([{ id: "here", discordId: ACCOUNT }]);
  expect(await claims()).toBe(noted);
  // Without an answer it is tried again after the hour.
  await run(id, { ASK_LEDGERS: { getByName: () => ({ release: down }) } });
  await run(id);
  expect((await removals(id))[0]?.step).toBe("asks");
  expect(await claims()).toBe(noted);
  await ripe(id);
  await run(id);
  expect((await removals(id))[0]?.step).toBe("done");
  expect(await claims()).toBeNull();
  const held = await runInDurableObject(ledger, (_, { storage }) =>
    storage.sql.exec("SELECT id FROM claims").toArray(),
  );
  expect(held).toEqual([{ id: "elsewhere" }]);
});

it("a message that was on its way is cleared by the second search", async () => {
  const id = nextServer();
  await club(id);
  await remove(id);
  await inside(id, ({ sql }) => {
    sql.exec(
      "INSERT INTO dm_channels (user_id,channel_id,checked_at) VALUES (?,'c1',1)",
      ACCOUNT,
    );
    sql.exec(
      "INSERT INTO person_messages (kind,game_id,user_id,channel_id,message_id,starts_at) VALUES ('night','g',?,'c1','m1',1)",
      ACCOUNT,
    );
  });
  await run(id);
  expect((await removals(id))[0]).toMatchObject({ step: "done", ids: null });
  expect(
    await inside(id, ({ sql }) =>
      sql
        .exec(
          "SELECT user_id FROM dm_channels UNION ALL SELECT user_id FROM person_messages",
        )
        .toArray(),
    ),
  ).toEqual([]);
});

it("a late equipment answer brings nothing back", async () => {
  const id = nextServer();
  await club(id);
  await remove(id);
  const history = () =>
    inside(id, ({ sql }) =>
      JSON.stringify(sql.exec("SELECT * FROM ring_history").toArray()),
    );
  const answer = () =>
    inside(id, async (storage, instance) => {
      await (instance as Equipped).refreshEquipment();
      await storage.deleteAlarm();
    });
  // The pool still names them, so its answer puts the name back for now.
  await answer();
  expect(await history()).toContain(ACCOUNT);
  await run(id);
  expect(await history()).not.toContain(ACCOUNT);
  await answer();
  expect(await history()).not.toContain(ACCOUNT);
  expect((await removals(id))[0]?.step).toBe("done");
});

/** The three calls as the route makes them, then the alarm until the steps are through. */
async function byOperator(id: string) {
  const workshop = server(id);
  const found = await workshop.platformRemoveFind("zelda", OPERATOR);
  expect(found).toHaveLength(1);
  const { person, refusal } = await workshop.platformRemoveLook(THEM);
  expect(refusal).toBeNull();
  const outcome = await workshop.platformRemovePerson(
    {
      personId: THEM,
      name: person.name,
      counts: person.counts,
      league: false,
      film: true,
    },
    OPERATOR,
  );
  if (!("removal" in outcome)) throw new Error("Refused");
  await vi.waitFor(
    async () => {
      await runDurableObjectAlarm(workshop);
      expect((await workshop.platformRemoval(outcome.removal.id)).step).toBe(
        "done",
      );
    },
    { timeout: 5000 },
  );
  return outcome;
}

it("one audit row, no id, no name", async () => {
  const id = nextServer();
  await club(id);
  await directory().recordPlatformAction({
    operatorId: OPERATOR,
    action: "forget",
    guildId: id,
    detail: THEM,
  });
  const log = vi.spyOn(console, "log");
  const { removal } = await byOperator(id);
  const rows = await audit(id);
  expect(rows.filter((row) => row.action === "person-removed")).toEqual([
    expect.objectContaining({
      detail: JSON.stringify({
        removal: removal.id,
        records: removal.records,
      }),
    }),
  ]);
  expect(rows.find((row) => row.action === "forget")?.detail).toBeNull();
  const written = JSON.stringify([rows, log.mock.calls]);
  expect(written).toContain("person-removed");
  expect(written).not.toMatch(new RegExp(`${ACCOUNT}|${THEM}|${NAME}`, "i"));
  log.mockRestore();
});

it("works paused, left and with the team module broken", async () => {
  for (const [key, value] of [
    ["suspended", { by: OPERATOR, at: 1 }],
    ["absent-since", Date.now() - 2 * 86_400_000],
    ["module-broken:team", true],
  ] as const) {
    const id = nextServer();
    await club(id);
    await inside(id, ({ kv }) => kv.put(key, value));
    await byOperator(id);
    expect(await pooled(id)).not.toContain(ACCOUNT);
  }
});

it("only a platform operator, never a sample team", async () => {
  const REVIEW = "90000000000000000001";
  const id = nextServer();
  await club(id);
  await runInDurableObject(directory(), (_, { storage }) => {
    const generation = openGeneration(storage, 1000);
    recordPage(
      storage,
      generation,
      [
        { id, name: "North Shore", icon: null },
        { id: REVIEW, name: "Sample", icon: null },
      ],
      1000,
    );
  });
  const operator = await signedIn({ id: OPERATOR, name: "Someone" });
  const other = await signedIn({ id: OTHER, name: "Someone" });
  const call = (
    session: typeof operator,
    guild: string,
    query: string,
    body?: unknown,
  ) =>
    SELF.fetch(
      `${origin}/api/platform/servers/${guild}/remove-person${query}`,
      {
        method: body ? "POST" : "GET",
        headers: {
          Cookie: session.cookie,
          Origin: origin,
          "X-CSRF-Token": session.csrf,
          "Content-Type": "application/json",
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
    );
  const press = { personId: THEM, name: NAME, counts: [], film: true };
  // Anybody else is answered as for a path that does not exist.
  const unknown = (
    await SELF.fetch(`${origin}/api/nothing-here`, {
      headers: { Cookie: other.cookie },
    })
  ).status;
  for (const [session, guild, status] of [
    [other, id, unknown],
    [operator, REVIEW, 404],
  ] as const) {
    expect((await call(session, guild, "?find=zelda")).status).toBe(status);
    expect((await call(session, guild, `?person=${THEM}`)).status).toBe(status);
    expect((await call(session, guild, "", press)).status).toBe(status);
  }
  expect(await audit(id)).toEqual([]);

  const found = await call(operator, id, "?find=zelda");
  expect(await found.json()).toMatchObject({ people: [{ id: THEM }] });
  const { person, refusal } = (await (
    await call(operator, id, `?person=${THEM}`)
  ).json()) as { person: { counts: unknown[] }; refusal: null };
  expect(refusal).toBeNull();
  const unnamed = await call(operator, id, "", {
    ...press,
    name: "Reilly",
    counts: person.counts,
  });
  expect([unnamed.status, await unnamed.json()]).toEqual([
    400,
    { error: "Type their name." },
  ]);
  const moved = await call(operator, id, "", press);
  expect([moved.status, await moved.json()]).toMatchObject([
    409,
    { code: "stale" },
  ]);
  const done = await call(operator, id, "", {
    ...press,
    counts: person.counts,
  });
  const { removal } = (await done.json()) as { removal: { id: string } };
  expect(removal).toMatchObject({ name: "", left: 0 });
  expect(
    await (await call(operator, id, `?removal=${removal.id}`)).json(),
  ).toMatchObject({ removal: { id: removal.id } });
});

describe("the league tick", () => {
  /** What an import writes of their league record. Run again, it is the next import. */
  const league = (id: string) =>
    inside(id, ({ sql }) => {
      sql.exec(
        "INSERT OR REPLACE INTO league_seasons (provider, league_ref, season_ref, discovered_at, started_at) VALUES ('khl', 'L1', 'S1', 0, 1)",
      );
      sql.exec(
        "INSERT OR REPLACE INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('blue', 'khl', 'L1', 'S1', 'ours', 't', 1)",
      );
      sql.exec(
        "INSERT OR REPLACE INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', 'L1', '9', ?, 0)",
        NAME,
      );
      sql.exec(
        "INSERT OR REPLACE INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, roster_number, first_seen, last_seen) VALUES ('khl', 'L1', 'S1', 'ours', '9', '47', 0, 0)",
      );
      sql.exec(
        `INSERT OR REPLACE INTO games (id, team_id, provider, league_ref, season_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
         VALUES ('g', 'blue', 'khl', 'L1', 'S1', 'g', 1000, 4600, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'league', 'final', 0, 0)`,
      );
      sql.exec(
        `INSERT OR REPLACE INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, sheet_number, goals, assists, pim, source, sheet_hash, fetched_at)
         VALUES ('khl', 'L1', 'g', '9', 'ours', ?, '47', 2, 1, 2, 'league', 'h', 0)`,
        NAME,
      );
    });
  const press = async (tick: boolean) => {
    const id = nextServer();
    await club(id);
    await league(id);
    await inside(id, ({ sql }) =>
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', 'L1', '9', 't', 1)",
        THEM,
      ),
    );
    expect(await remove(id, THEM, tick)).toMatchObject({ removed: true });
    return id;
  };
  const shown = (id: string) =>
    inside(id, ({ sql }) => ({
      roster: JSON.stringify(currentRoster(sql)),
      result: JSON.stringify(gameStats(sql, "g")),
    }));

  it("hides the league's name from a roster read and a result", async () => {
    const after = await shown(await press(true));
    expect(after.roster).not.toContain(NAME);
    expect(after.result).not.toContain(NAME);
  });
  it("leaves the published name standing without the tick", async () => {
    const after = await shown(await press(false));
    expect(after.roster).toContain(NAME);
    expect(after.result).toContain(NAME);
  });
  it("makes no player of the hidden number after the next import", async () => {
    const id = await press(true);
    await league(id);
    await inside(id, ({ sql }) => {
      expect(() =>
        applyPlayerAction(
          {
            sql,
            who: {
              actorId: OPERATOR,
              access: { manager: true },
            } as Parameters<typeof applyPlayerAction>[0]["who"],
            now: 2000,
          },
          { action: "player-add", targetRef: "khl:L1:9" },
        ),
      ).toThrow("not on a roster");
      expect(
        sql.exec("SELECT 1 FROM people WHERE name='Player'").toArray(),
      ).toEqual([]);
    });
  });

  /** A manager reads the list and links the hidden player to `person`. */
  const linkTo = (id: string, person: string) =>
    inside(id, ({ sql }) => {
      const who = {
        actorId: OPERATOR,
        access: { manager: true },
        teams: () => ["blue"],
        rank: () => "captain",
      } as unknown as Parameters<typeof applyPlayerAction>[0]["who"];
      const row = () =>
        playersView(sql, who)?.players.find(
          (one) => one.key === "league:khl:L1:9",
        );
      expect(row()).toMatchObject({
        name: "Player",
        number: "47",
        leagueTeams: ["blue"],
        links: [{ name: "Player", number: "47", teamId: "blue" }],
      });
      expect(JSON.stringify(currentRoster(sql))).not.toContain("47");
      applyPlayerAction(
        { sql, who, now: 2000 },
        {
          action: "player-link",
          items: [{ personId: person, targetRef: "khl:L1:9" }],
        },
      );
      expect(row()).toBeUndefined();
      return currentRoster(sql)[0];
    });
  it("shows the league player again once linked to somebody with an account", async () => {
    const id = await press(true);
    expect(await linkTo(id, MATE)).toMatchObject({
      name: NAME,
      roster_number: "47",
    });
    await league(id);
    expect((await shown(id)).roster).toContain(NAME);
  });
  it("keeps the league player hidden when linked to a typed name", async () => {
    const id = await press(true);
    await inside(id, ({ sql }) => {
      sql.exec("INSERT INTO people (id,name) VALUES ('typed','Walk')");
      sql.exec(
        "INSERT INTO team_players (team_id,person_id,added_by,added_at) VALUES ('blue','typed',?,1)",
        OTHER,
      );
    });
    expect(await linkTo(id, "typed")).toMatchObject({
      name: "Player",
      roster_number: "",
    });
    const after = await shown(id);
    expect(after.roster + after.result).not.toContain(NAME);
  });
});
