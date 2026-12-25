import { evictDurableObject, runInDurableObject } from "cloudflare:test";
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
import { autoPublish, autoPublishWakes } from "../src/team/auto-publish";
import { answer } from "../src/team/availability";
import { cardMessage, GAME_SQL } from "../src/team/card";
import { type DmGame, spotLine } from "../src/team/dm-messages";
import { isSkaterSlot, slotLine } from "../src/team/lineup-slots";
import { teamModule } from "../src/team/module";
import { nightMessage } from "../src/team/night-dm";
import { draftLineups, draftWakes } from "../src/team/nudges";
import { savePositions } from "../src/team/positions";
import { cardPostId } from "../src/team/posts";
import {
  ensureRoster,
  fillCandidates,
  lateChanges,
  moveSlot,
  openSlots,
  overMaximum,
  publishFill,
  publishRoster,
  type Roster,
  readRoster,
  rebuildRoster,
  spotChanges,
  stagedChanges,
} from "../src/team/roster";
import { saveGameSettings } from "../src/team/settings";
import { lineupOptions } from "../src/team/smartmatch/method";
import { MODEL_FORMAT } from "../src/team/smartmatch/store";
import { guildId, workshop } from "./helpers";
import { expectLogs } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const teamRole = "100000000000000031";
const captainRole = "100000000000000032";
const alternateRole = "100000000000000033";
const otherRole = "100000000000000034";
const managerRole = "100000000000000036";
const actor = (
  id: string,
  name: string,
  roles: string[],
  permissions = "0",
) => ({ id, name, roles, permissions });
const skater = actor("100000000000000001", "Skater", [teamRole, captainRole]);
const alt = actor("100000000000000008", "Alt", [teamRole, alternateRole]);
const rival = actor("100000000000000009", "Rival", [otherRole, captainRole]);
const member = actor("100000000000000010", "Member", [teamRole]);
const manager = actor("100000000000000012", "Manager", [managerRole]);
const admin = actor("100000000000000013", "Admin", [], "8");
type Who = ReturnType<typeof actor>;

const inServer = <T>(run: (sql: SqlStorage, core: Core) => T) =>
  runInDurableObject(workshop(), async (_, state) =>
    run(state.storage.sql, { storage: state.storage } as Core),
  );
const nowSeconds = () => Math.floor(Date.now() / 1000);
const DAY = 86400;

async function seed(shape = { max_lines: 2, max_pairs: 2, goalies: 1 }) {
  await inServer((sql) => {
    sql.exec(
      "INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team'), ('t2', 'Red Team')",
    );
    for (const [team, role] of [
      ["t1", teamRole],
      ["t2", otherRole],
    ])
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        team,
        role,
      );
    for (const [who, person] of [
      [skater, "cap"],
      [alt, "alt"],
      [rival, "riv"],
      [member, "mem"],
      [manager, "man"],
    ] as const) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", person, who.name);
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        who.id,
        person,
        JSON.stringify(who.roles),
      );
    }
    saveGameSettings(sql, "t1", shape);
  });
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.kv.put("guild-id", guildId);
    const stored = state.storage.kv.get<Record<string, unknown>>("settings");
    const hour = (n: number) =>
      `${String((new Date().getUTCHours() - 8 + 24 + n) % 24).padStart(2, "0")}:00`;
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      managerRoleIds: [managerRole],
      team: { state: "on", quietStart: hour(3), quietEnd: hour(4) },
    });
  });
}

type Ranks = Partial<Record<"C" | "W" | "D" | "G", number>>;
const C: Ranks = { C: 1, W: 2 };
const W: Ranks = { W: 1, C: 2 };
const D: Ranks = { D: 1 };
const G: Ranks = { G: 1 };
let people = 0;
let games = 0;
// Both methods use game and person ids to break ties. Keep them stable in isolation and in the suite.
beforeEach(() => {
  people = 0;
  games = 0;
});

/** A game on the team's calendar with its card post, so the lineup can touch it. */
const game = (teamId = "t1", startsAt = nowSeconds() + DAY) =>
  inServer((sql) => {
    const id = `g${++games}`;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      id,
      teamId,
      startsAt,
      startsAt + 3600,
    );
    sql.exec(
      "INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module, subject, active) VALUES (?, 'game-card', 'c1', 'm1', ?, 0, 0, 'team', ?, 1)",
      cardPostId(id),
      (startsAt + 3600) * 1000,
      id,
    );
    return id;
  });

/** New people on the team with their first-choice positions; none has answered yet. */
const roster3 = (...ranks: Ranks[]) =>
  inServer((sql) =>
    ranks.map((rank) => {
      const id = `p${++people}`;
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES (?, ?, ?)",
        id,
        `Player ${people}`,
        String(people),
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        `1000000000000003${String(people).padStart(2, "0")}`,
        id,
        JSON.stringify([teamRole]),
      );
      if (Object.keys(rank).length)
        savePositions(
          sql,
          id,
          {
            kind: rank.G === 1 ? "goalie" : "skater",
            C: null,
            W: null,
            D: null,
            ...rank,
          },
          "self",
          id,
        );
      return id;
    }),
  );
const reply = (gameId: string, personId: string, status: "in" | "out") =>
  inServer((sql) =>
    answer(
      sql,
      { personId, rank: () => "player", onTeam: () => true },
      nowSeconds(),
      { gameId, status },
    ),
  );

/** A stored model for the team: one mu per person and role, each with enough games to count. */
const model = (
  levels: Record<string, Partial<Record<"F" | "D", number>>>,
  teamId = "t1",
) =>
  inServer((sql) => {
    for (const [personId, byRole] of Object.entries(levels))
      for (const [role, mu] of Object.entries(byRole))
        sql.exec(
          "INSERT INTO lineup_ratings (team_id, person_id, role, mu, n_eff) VALUES (?, ?, ?, ?, 30)",
          teamId,
          personId,
          role,
          mu,
        );
    sql.exec(
      "INSERT INTO lineup_model (team_id, version, content_hash, computed_at) VALUES (?, 1, ?, 0) ON CONFLICT (team_id) DO UPDATE SET version = version + 1",
      teamId,
      `${MODEL_FORMAT}:x`,
    );
  });
const roster = (gameId: string) => inServer((sql) => readRoster(sql, gameId));
const generatorOf = (gameId: string) =>
  inServer(
    (sql) =>
      sql
        .exec<{ generator: string }>(
          "SELECT generator FROM rosters WHERE game_id = ?",
          gameId,
        )
        .one().generator,
  );
const grid = (r: Roster | null) =>
  Object.fromEntries((r?.slots ?? []).map((s) => [s.slot, s.personId]));

const op = (who: Who, body: Record<string, unknown>, opId?: string) =>
  workshop().submitGameday(who, {
    opId: opId ?? crypto.randomUUID(),
    ...body,
  });
const dashboard = (who: Who, body: Record<string, unknown>) =>
  workshop().submitTeam(who, { requestId: crypto.randomUUID(), ...body });

const FORWARDS: Ranks[] = [C, W, C, W, C, W, C, W];
const DEFENCE: Ranks[] = [D, D, D, D];

/** Eight forwards, four defenders and a goalie, the forwards rated apart so the two methods arrange them differently. */
async function team(gameId: string, rated = true) {
  const f = await roster3(...FORWARDS);
  const d = await roster3(...DEFENCE);
  const [goalie] = (await roster3(G)) as [string];
  if (rated)
    await model(
      Object.fromEntries(
        f.map((id, n) => [id, { F: n < 2 ? 0.24 : n > 5 ? -0.24 : 0 }]),
      ),
    );
  for (const id of [...f, ...d, goalie]) await reply(gameId, id, "in");
  return { f, d, goalie, everyone: [...f, ...d, goalie] };
}
const setMethod = async (
  who: Who,
  method: string,
  gameId?: string,
  opId?: string,
) => op(who, { action: "lineup-method", teamId: "t1", method, gameId }, opId);
type Outcome = Awaited<ReturnType<typeof op>>;
const ok = async (outcome: PromiseLike<Outcome>) => {
  const value = await outcome;
  if ("error" in value) throw new Error(`${value.code}: ${value.error}`);
  return value.result as {
    saved: true;
    changed: boolean;
    current: { method: string; teamId: string; gameId?: string };
    revision: number;
  };
};
const refusal = async (outcome: PromiseLike<Outcome>) => {
  const value = await outcome;
  if (!("error" in value)) throw new Error("expected a refusal");
  return value as { error: string; code: string };
};
const audits = () =>
  inServer((sql) =>
    sql
      .exec<{ before: string; after: string; actor_id: string }>(
        "SELECT before, after, actor_id FROM team_audit WHERE subject = 'lineup-method' ORDER BY rowid",
      )
      .toArray(),
  );
const methodRows = () =>
  inServer((sql) =>
    sql
      .exec<{ team_id: string; method: string }>(
        "SELECT team_id, method FROM team_lineup_method",
      )
      .toArray(),
  );
/** Two unlocked slots swap people: a change the lineup would only undo by rebuilding. */
const swap = (gameId: string, a: string, b: string) =>
  inServer((sql) => {
    const who = (slot: string) =>
      sql
        .exec<{ person_id: string }>(
          "SELECT person_id FROM roster_slots WHERE game_id = ? AND slot = ?",
          gameId,
          slot,
        )
        .one().person_id;
    const [pa, pb] = [who(a), who(b)];
    for (const [slot, person] of [
      [a, null],
      [b, pa],
      [a, pb],
    ] as const)
      sql.exec(
        "UPDATE roster_slots SET person_id = ? WHERE game_id = ? AND slot = ?",
        person,
        gameId,
        slot,
      );
  });
const kindOf = (r: Roster | null) =>
  Object.fromEntries(
    (r?.slots ?? []).flatMap((s) =>
      s.personId ? [[s.personId, s.slot.replace(/\d.*$/, "")]] : [],
    ),
  );
const dressed = (r: Roster | null) =>
  (r?.slots ?? [])
    .filter((s) => s.personId && /^(L|P|G)/.test(s.slot))
    .map((s) => s.personId)
    .sort();
const sparesOf = (r: Roster | null) =>
  (r?.slots ?? [])
    .filter((s) => s.personId && /^(S|SC|UN)/.test(s.slot))
    .map((s) => `${s.slot}:${s.personId}`)
    .sort();
const positionOf = (r: Roster | null) =>
  Object.fromEntries(
    (r?.slots ?? []).flatMap((s) =>
      s.personId ? [[s.personId, s.position]] : [],
    ),
  );
const HIDDEN =
  /"(level|levels|band|rating|ratings|mu|nEff|n_eff|pairScore|u)":/;

describe("when the lineup is drafted", () => {
  it("a draft exists after the first In, before any game-day notice is queued", async () => {
    await seed();
    const g = await game();
    const [first] = (await roster3(C)) as [string];
    expect(await roster(g)).toBeNull();
    await reply(g, first, "in");
    const draft = await roster(g);
    expect(draft?.state).toBe("draft");
    expect(draft?.slots.some((s) => s.personId === first)).toBe(true);
    expect(
      await inServer((sql) =>
        sql.exec("SELECT 1 FROM notices WHERE id LIKE ?", `%${g}%`).toArray(),
      ),
    ).toEqual([]);
    // Another In and an Out change the same draft, not a second one.
    const [second] = (await roster3(W)) as [string];
    await reply(g, second, "in");
    await reply(g, first, "out");
    expect(
      await inServer((sql) => sql.exec("SELECT 1 FROM rosters").toArray()),
    ).toHaveLength(1);
  });

  it("a game with nobody In gets its draft when the game-day notice falls due, ahead of the notice", async () => {
    await seed();
    const soon = await game("t1", nowSeconds() + 2 * 3600);
    const later = await game("t1", nowSeconds() + 5 * DAY);
    await roster3(C, W);
    const first = await inServer((_sql, core) =>
      draftLineups(core, nowSeconds()),
    );
    expect(first).toBe(1);
    expect((await roster(soon))?.state).toBe("draft");
    expect(await roster(later)).toBeNull();
    // Nothing is drafted twice.
    expect(
      await inServer((_sql, core) => draftLineups(core, nowSeconds())),
    ).toBe(0);
  });

  it("a draft that is still a draft takes no more than one rebuild per change in its input", async () => {
    await seed();
    const g = await game();
    const [center, goalie] = (await roster3(C, G)) as [string, string];
    await model({ [center]: { F: 0.24 } });
    await reply(g, center, "in");
    await reply(g, goalie, "in");
    const before = await roster(g);
    // Only one center and one goalie. A rebuild must undo this unlocked swap.
    const seat = before?.slots.find((slot) => slot.personId === center)
      ?.slot as string;
    await swap(g, seat, "G1");
    const swapped = grid(await roster(g));
    expect(swapped.G1).toBe(center);
    await inServer((sql) => ensureRoster(sql, g, "auto", nowSeconds()));
    expect(grid(await roster(g))).toEqual(swapped);
    // A new rating moves the model's version, so the lineup is built again.
    await inServer((sql) =>
      sql.exec(
        "UPDATE lineup_model SET version = version + 1 WHERE team_id = 't1'",
      ),
    );
    await inServer((sql) => ensureRoster(sql, g, "auto", nowSeconds()));
    const rebuilt = await roster(g);
    expect(rebuilt?.inputHash).not.toBe(before?.inputHash);
    expect(grid(rebuilt)).toEqual(grid(before));
    // And so does an answer.
    await swap(g, seat, "G1");
    const [late] = (await roster3(C)) as [string];
    await reply(g, late, "in");
    expect(grid(await roster(g)).G1).toBe(grid(before).G1);
    expect((await roster(g))?.inputHash).not.toBe(rebuilt?.inputHash);
  });
});

describe("dispatch", () => {
  it("a team with no stored model builds as it does today, under either method", async () => {
    await seed();
    const g = await game();
    await team(g, false);
    const smart = grid(await roster(g));
    expect(await generatorOf(g)).toBe("smartmatch-1");
    await ok(setMethod(skater, "traditional", g));
    expect(await generatorOf(g)).toBe("traditional-1");
    expect(grid(await roster(g))).toEqual(smart);
  });

  it("rating never decides who dresses, who sits or a position, and the line arrangement differs by method", async () => {
    await seed();
    const g = await game();
    const t = await team(g);
    const smart = await roster(g);
    await ok(setMethod(skater, "traditional", g));
    const plain = await roster(g);
    expect(grid(smart)).not.toEqual(grid(plain));
    expect(dressed(smart)).toEqual(dressed(plain));
    expect(sparesOf(smart)).toEqual(sparesOf(plain));
    expect(positionOf(smart)).toEqual(positionOf(plain));
    expect(kindOf(smart)).toEqual(kindOf(plain));
    // The two lowest-ranked forwards sit under both methods, whatever they are rated.
    const sat = (r: Roster | null) =>
      new Set(
        sparesOf(r)
          .filter((x) => x.startsWith("S"))
          .map((x) => x.split(":")[1]),
      );
    expect(sat(smart)).toEqual(sat(plain));
    expect(t.f.length).toBe(8);
  });

  it("a spare keeps the place however high they are rated", async () => {
    await seed();
    const g = await game();
    const f = await roster3(...FORWARDS);
    const d = await roster3(...DEFENCE);
    const [goalie] = (await roster3(G)) as [string];
    // The last forward to answer sits first and is rated the best.
    await model({
      [f[7] as string]: { F: 0.48 },
      [f[0] as string]: { F: -0.48 },
    });
    for (const id of [...f, ...d, goalie]) await reply(g, id, "in");
    const smart = await roster(g);
    await ok(setMethod(skater, "traditional", g));
    const plain = await roster(g);
    expect(sparesOf(smart)).toEqual(sparesOf(plain));
    expect(dressed(smart)).toEqual(dressed(plain));
  });

  it("scratch suggestions are the same under any line arrangement", async () => {
    await seed();
    const g = await game();
    await team(g);
    await inServer((sql) => saveGameSettings(sql, "t1", { max_skaters: 8 }));
    const suggestions = async () =>
      inServer((sql) => {
        const r = readRoster(sql, g) as Roster;
        const found = overMaximum(sql, r);
        return {
          over: found?.over,
          who: (found?.suggested ?? [])
            .map((slot) => r.slots.find((s) => s.slot === slot)?.personId)
            .sort(),
        };
      });
    const smart = await suggestions();
    expect(smart.over).toBeGreaterThan(0);
    await ok(setMethod(skater, "traditional", g));
    expect(await suggestions()).toEqual(smart);
    // Asked again, the same people.
    expect(await suggestions()).toEqual(smart);
  });
});

describe("choosing a method", () => {
  it("is SmartMatch until someone chooses, and Captains, Alternates and managers see the name", async () => {
    await seed();
    const g = await game();
    await team(g);
    expect(await methodRows()).toEqual([]);
    for (const who of [skater, alt, manager]) {
      const seen = await workshop().gamedayGame(who, g, null);
      expect((seen.game as { method?: string }).method).toBe("smart");
    }
    for (const who of [skater, alt, manager]) {
      const page = await workshop().teamPage(who, "t1");
      expect(page?.method).toBe("smart");
    }
    await ok(setMethod(alt, "traditional", g));
    expect(
      (
        (await workshop().gamedayGame(skater, g, null)).game as {
          method: string;
        }
      ).method,
    ).toBe("traditional");
    expect((await workshop().teamPage(manager, "t1"))?.method).toBe(
      "traditional",
    );
  });

  it("is never shown to a player, and no one sees a level", async () => {
    await seed();
    const g = await game();
    await team(g);
    const refused = await workshop().gamedayGame(member, g, null);
    expect(refused.game).toBeNull();
    expect(JSON.stringify(refused)).not.toMatch(/smart|traditional|method/i);
    expect(await workshop().teamPage(member, "t1")).toBeNull();
    expect(await workshop().teamPage(rival, "t1")).toBeNull();
    for (const who of [skater, alt, manager]) {
      const text = JSON.stringify([
        await workshop().gamedayGame(who, g, null),
        await workshop().teamPage(who, "t1"),
      ]);
      expect(text).toMatch(/"method":"smart"/);
      expect(text).not.toMatch(HIDDEN);
    }
    // What a change answers carries the method's name and no level.
    const outcome = JSON.stringify(await setMethod(skater, "traditional", g));
    expect(outcome).toContain('"method":"traditional"');
    expect(outcome).not.toMatch(HIDDEN);
    expect(JSON.stringify(await audits())).not.toMatch(/-?\d+\.\d+/);
  });

  it("the card is the same under either method and never names one", async () => {
    await seed();
    const g = await game();
    await team(g);
    const card = () =>
      inServer((sql, core) =>
        JSON.stringify(
          cardMessage(
            core,
            sql
              .exec(
                "SELECT games.*, teams.name AS team_name, teams.logo_emoji_id, teams.logo_emoji_name FROM games JOIN teams ON teams.id = games.team_id WHERE games.id = ?",
                g,
              )
              .one() as never,
            nowSeconds(),
          ),
        ),
      );
    const smart = await card();
    await ok(setMethod(skater, "traditional", g));
    const traditional = await card();
    expect(traditional).toBe(smart);
    expect(smart).not.toMatch(/smart|traditional|method/i);
  });

  it("a Captain, an Alternate and a manager for the team may set it; a player and another team's Captain may not", async () => {
    await seed();
    const g = await game();
    await team(g);
    expect((await ok(setMethod(skater, "traditional", g))).changed).toBe(true);
    expect((await ok(setMethod(alt, "smart", g))).changed).toBe(true);
    expect((await ok(setMethod(manager, "traditional", g))).changed).toBe(true);
    expect(await methodRows()).toEqual([
      { team_id: "t1", method: "traditional" },
    ]);
    for (const who of [member, rival]) {
      expect((await refusal(setMethod(who, "smart", g))).code).toBe(
        "not-captain",
      );
      expect((await refusal(setMethod(who, "smart"))).code).toBe("not-captain");
    }
    // A Captain of another team cannot reach this team's game even by naming their own team.
    const mine = await inServer((sql) => {
      sql.exec(
        "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at) VALUES ('other', 't2', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)",
        nowSeconds() + DAY,
        nowSeconds() + DAY + 3600,
      );
      return "other";
    });
    expect(
      (
        await refusal(
          op(skater, {
            action: "lineup-method",
            teamId: "t1",
            gameId: mine,
            method: "smart",
          }),
        )
      ).code,
    ).toBe("not-captain");
    expect(
      (
        await refusal(
          op(rival, {
            action: "lineup-method",
            teamId: "t1",
            gameId: g,
            method: "smart",
          }),
        )
      ).code,
    ).toBe("not-captain");
    expect(await methodRows()).toEqual([
      { team_id: "t1", method: "traditional" },
    ]);
  });

  it("the dashboard route is a manager's, and refuses a Captain, a player and a value it does not know", async () => {
    await seed();
    const done = await dashboard(manager, {
      action: "lineup-method",
      teamId: "t1",
      method: "traditional",
    });
    expect("error" in done).toBe(false);
    expect(await methodRows()).toEqual([
      { team_id: "t1", method: "traditional" },
    ]);
    for (const who of [skater, alt, member, rival]) {
      const outcome = await dashboard(who, {
        action: "lineup-method",
        teamId: "t1",
        method: "smart",
      });
      expect("error" in outcome).toBe(true);
    }
    expect((await refusal(setMethod(skater, "balanced"))).code).toBe(
      "bad-input",
    );
    expect((await refusal(setMethod(skater, ""))).code).toBe("bad-input");
    expect(await methodRows()).toEqual([
      { team_id: "t1", method: "traditional" },
    ]);
  });
});

describe("Hone access", () => {
  async function granted() {
    await seed();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO team_hone(team_id,plus_granted) VALUES ('t1',1),('t2',1)",
      );
    });
  }
  it("keeps other clubs out even with a saved selection or a stale administrator", async () => {
    await seed();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t1',1,1),('t2',1,0)",
      );
      sql.exec(
        "INSERT INTO team_audit(team_id,subject,after,actor_id,at) VALUES('t2','hone-plus','true','system',1)",
      );
    });
    expect(await page()).toMatchObject({ honePlusEnabled: true });
    expect(await page("t2")).not.toHaveProperty("honePlusEnabled");
    expect(await page("t2")).toMatchObject({ honeEnabled: true, history: [] });
    for (const enabled of [true, false])
      expect(await set("hone-plus", enabled, "t2")).toHaveProperty("error");
    await inServer((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0 WHERE team_id='t1'");
    });
    await evictDurableObject(workshop());
    expect(await page()).not.toHaveProperty("honePlusEnabled");
    expect(await set("hone-plus", true)).toHaveProperty("error");
  });
  const set = (
    action: "hone" | "hone-plus",
    enabled: unknown,
    teamId = "t1",
    who = admin,
  ) => dashboard(who, { action, teamId, enabled });
  const page = (id = "t1") => workshop().teamPage(admin, id);
  const platform = (enabled: boolean) =>
    workshop().platformHone(enabled, "100000000000000900");

  it("shares raw colors and the scheduled side only with an enabled film review", async () => {
    await granted();
    const id = await game();
    const jerseyColors = {
      home: { primary: "#123664", secondary: "#ff941a" },
      away: { primary: "#ffffff", secondary: "#14d6ff" },
    };
    await inServer((sql) => {
      sql.exec(
        "UPDATE teams SET jerseys=? WHERE id='t1'",
        JSON.stringify({ jerseyColors, loginJersey: "app" }),
      );
      sql.exec("UPDATE games SET home=0,jersey='dark' WHERE id=?", id);
    });
    const film = async () => {
      const { game } = await workshop().gamedayGame(skater, id, null);
      return game && "film" in game ? game.film : undefined;
    };
    expect(await film()).toBeUndefined();
    await set("hone-plus", true);
    expect(await film()).toMatchObject({
      jerseyColors,
      expectedSide: "away",
      reviews: [],
    });
    await inServer((sql) => {
      sql.exec("UPDATE games SET home=1 WHERE id=?", id);
    });
    expect((await film())?.expectedSide).toBe("home");
    await inServer((sql) => {
      sql.exec("UPDATE games SET kind='scrimmage' WHERE id=?", id);
    });
    expect(await film()).not.toHaveProperty("expectedSide");
    await inServer((sql) => {
      sql.exec("UPDATE teams SET jerseys=NULL WHERE id='t1'");
    });
    expect(await film()).not.toHaveProperty("jerseyColors");
  });
  it("confirms one skater per jersey, replays safely and keeps reports scoped through restart", async () => {
    await granted();
    const id = await game("t1", nowSeconds() - DAY);
    const next = await game();
    await inServer((sql) => {
      sql.exec("UPDATE games SET kind='scrimmage' WHERE id=?", id);
    });
    const snapshot = async (gameId = id) =>
      (await workshop().gamedayGame(skater, gameId, null)).game;
    const report = {
      role: "skater",
      url: "https://skyblue-hockey.pages.dev/2030-01-01/85/",
      number: 85,
      seconds: 330,
      shifts: 4,
      longest: 120,
      shiftSeconds: [60, 70, 80, 120],
      offensive: 31,
      neutral: 27,
      defensive: 42,
      located: 76,
      estimatedEdges: 2,
      goalsFor: 1,
      goalsAgainst: 1,
      partners: [],
    };
    const one = { personId: "cap", report };
    const payload = {
      action: "film-save",
      gameId: id,
      reports: [one],
      note: "Pressure up the wall",
      revision: (await snapshot())?.revision,
    };
    expect(await snapshot()).not.toHaveProperty("film");
    expect(await refusal(op(skater, payload))).toMatchObject({
      code: "bad-input",
    });
    await set("hone-plus", true);
    payload.revision = (await snapshot())?.revision;
    for (const reports of [
      [one, { ...one, personId: "mem" }],
      [{ ...one, personId: "riv" }],
      [{ ...one, report: { ...report, role: "goalie", url: "" } }],
      [{ ...one, report: { ...report, url: "https://example.org/" } }],
      [{ ...one, report: { ...report, seconds: -1 } }],
      [{ ...one, report: { ...report, shiftSeconds: [60, 70, 81, 119] } }],
      [{ ...one, report: { ...report, estimatedEdges: 9 } }],
      [{ ...one, report: { ...report, neutral: 37 } }],
    ]) {
      expect(await refusal(op(skater, { ...payload, reports }))).toMatchObject({
        code: "bad-input",
      });
    }
    const spam = "Claim free Nitro https://example.org";
    for (const change of [
      { note: spam },
      { reports: [{ ...one, report: { ...report, focus: spam } }] },
    ]) {
      expect(
        await refusal(op(skater, { ...payload, ...change })),
      ).toMatchObject({
        code: "bad-input",
      });
      expect(await snapshot()).toMatchObject({ revision: payload.revision });
    }
    expect(await op(member, payload)).toHaveProperty("error");
    expect(await op(rival, payload)).toHaveProperty("error");
    const key = crypto.randomUUID();
    const pair = await Promise.all([
      ok(op(alt, payload, key)),
      ok(op(alt, payload, key)),
    ]);
    expect(pair[0]).toEqual(pair[1]);
    expect(
      await refusal(op(skater, { ...payload, reports: [] })),
    ).toMatchObject({ code: "bad-input" });
    await evictDurableObject(workshop());
    expect(await snapshot()).toMatchObject({
      film: {
        reviews: [
          {
            ...one.report,
            kind: "scrimmage",
            personId: "cap",
            plan: { drill: expect.any(String) },
          },
        ],
      },
    });
    expect(await snapshot(next)).toMatchObject({
      film: { scout: [{ gameId: id, note: payload.note }] },
    });
    await platform(false);
    expect(await snapshot()).not.toHaveProperty("film");
    await platform(true);
    await ok(
      op(skater, {
        ...payload,
        reports: [],
        note: "",
        revision: (await snapshot())?.revision,
      }),
    );
    expect(await snapshot(next)).toMatchObject({
      film: { reviews: [], scout: [] },
    });
  });

  it("reserves access switches for server administrators on the dashboard and validates their target", async () => {
    await granted();
    expect(await page()).toMatchObject({
      serverHoneEnabled: true,
      honeEnabled: true,
      honePlusEnabled: false,
      method: "smart",
    });
    expect(await workshop().teamPage(manager, "t1")).not.toHaveProperty(
      "honePlusEnabled",
    );
    for (const action of ["hone", "hone-plus"] as const) {
      for (const who of [manager, skater, alt, member]) {
        expect(
          await set(action, action === "hone-plus", "t1", who),
        ).toHaveProperty("error");
      }
      expect(
        await op(admin, { action, teamId: "t1", enabled: true }),
      ).toHaveProperty("error");
      for (const value of ["true", 1, null, undefined])
        expect(await set(action, value)).toHaveProperty("error");
      expect(await set(action, true, "missing")).toHaveProperty("error");
    }
    expect(await page()).toMatchObject({
      honeEnabled: true,
      honePlusEnabled: false,
      history: [],
    });
  });

  it("saves Hone+ independently without changing a draft or how lineups are built", async () => {
    await granted();
    const id = await game();
    await team(id);
    const before = await roster(id);
    const change = {
      action: "hone-plus",
      enabled: true,
      teamId: "t1",
      requestId: crypto.randomUUID(),
    };
    const results = await Promise.all([
      dashboard(admin, change),
      dashboard(admin, change),
      set("hone-plus", true),
    ]);
    for (const result of results) expect(result).toHaveProperty("result");
    await evictDurableObject(workshop());
    expect(await page()).toMatchObject({
      honeEnabled: true,
      honePlusEnabled: true,
      method: "smart",
      history: [{ what: "Hone+ turned on" }],
    });
    expect(await page("t2")).toMatchObject({ honePlusEnabled: false });
    expect(await roster(id)).toEqual(before);
    expect(await methodRows()).toEqual([]);
    expect(await set("hone-plus", false)).toHaveProperty("result");
    expect(await page()).toMatchObject({ honePlusEnabled: false });
  });

  it("applies the server ceiling to every team, preserves separate choices and refuses stale method writes", async () => {
    await granted();
    const g = await game();
    const other = await game("t2");
    await ok(setMethod(alt, "traditional", g));
    await set("hone-plus", true);
    await set("hone", false, "t2");
    expect(await page("t2")).toMatchObject({
      honeEnabled: false,
      method: "traditional",
    });
    expect(await page()).toMatchObject({
      honeEnabled: true,
      honePlusEnabled: true,
    });
    expect(await set("hone-plus", true, "t2")).toHaveProperty("error");
    await platform(false);
    await evictDurableObject(workshop());
    for (const id of ["t1", "t2"]) {
      expect(await page(id)).toMatchObject({
        serverHoneEnabled: false,
        honeEnabled: false,
        honePlusEnabled: false,
        method: "traditional",
      });
      expect(await set("hone", true, id)).toHaveProperty("error");
      expect(await set("hone-plus", true, id)).toHaveProperty("error");
    }
    for (const [who, id] of [
      [skater, g],
      [alt, g],
      [rival, other],
    ] as const)
      expect((await workshop().gamedayGame(who, id, null)).game).toMatchObject({
        honeEnabled: false,
        method: "traditional",
        lineupEnabled: true,
      });
    expect((await refusal(setMethod(skater, "smart", g))).code).toBe(
      "bad-input",
    );
    expect(
      await dashboard(manager, {
        action: "lineup-method",
        teamId: "t1",
        method: "smart",
      }),
    ).toHaveProperty("error");
    await platform(true);
    expect(await page()).toMatchObject({
      honeEnabled: true,
      honePlusEnabled: true,
      method: "traditional",
    });
    expect(await page("t2")).toMatchObject({
      honeEnabled: false,
      honePlusEnabled: false,
      method: "traditional",
    });
    await set("hone", true, "t2");
    expect(await page("t2")).toMatchObject({
      honeEnabled: true,
      method: "smart",
    });
  });

  it("applies a server change made during a Teams outage when the module recovers", async () => {
    await granted();
    const g = await game();
    await team(g);
    await inServer((_, core) =>
      core.storage.kv.put("module-broken:team", "test"),
    );
    await platform(false);
    expect((await workshop().platformSummary()).honeEnabled).toBe(false);
    expect(await generatorOf(g)).toBe("smartmatch-1");
    await evictDurableObject(workshop());
    expect(await generatorOf(g)).toBe("traditional-1");
    const { game: snapshot } = await workshop().gamedayGame(alt, g, null);
    expect(snapshot).toMatchObject({ honeEnabled: false });
    await evictDurableObject(workshop());
    expect(
      (await workshop().gamedayGame(alt, g, snapshot?.revision ?? null)).game,
    ).toMatchObject({ unchanged: true });
  });

  it("updates drafts and Rally revisions, retaining locks, publications and the preference through format edits", async () => {
    await granted();
    const g = await game();
    const upcoming = await game();
    const empty = await game();
    const { everyone } = await team(g);
    for (const id of everyone) await reply(upcoming, id, "in");
    await inServer((sql) => {
      sql.exec(
        "UPDATE roster_slots SET locked = 1 WHERE game_id = ? AND slot = 'L1C'",
        g,
      );
      publishRoster(
        sql,
        upcoming,
        "cap",
        (readRoster(sql, upcoming) as Roster).revision,
        nowSeconds(),
      );
    });
    const published = await roster(upcoming);
    const before = await roster(g);
    const revision = await inServer(
      (sql) =>
        sql
          .exec<{ gameday_revision: number }>(
            "SELECT gameday_revision FROM games WHERE id = ?",
            empty,
          )
          .one().gameday_revision,
    );
    await set("hone-plus", true);
    await set("hone", false);
    expect(await generatorOf(g)).toBe("traditional-1");
    expect(grid(await roster(g)).L1C).toBe(grid(before).L1C);
    expect(await roster(upcoming)).toEqual(published);
    expect(
      (await workshop().gamedayGame(alt, empty, revision)).game,
    ).toMatchObject({
      honeEnabled: false,
      method: "traditional",
      roster: null,
    });
    expect(await page()).toMatchObject({
      honeEnabled: false,
      honePlusEnabled: false,
    });
    expect((await refusal(setMethod(alt, "smart", g))).code).toBe("bad-input");
    await reply(empty, everyone[0] as string, "in");
    expect(await generatorOf(empty)).toBe("traditional-1");
    await ok(
      op(skater, { action: "lineup-method", gameId: g, matchPositions: false }),
    );
    expect(await generatorOf(g)).toBe("traditional-1");
    expect(await methodRows()).toEqual([
      { team_id: "t1", method: "smartmatch" },
    ]);
    await set("hone", true);
    expect(await page()).toMatchObject({
      honeEnabled: true,
      honePlusEnabled: true,
      method: "smart",
      matchPositions: false,
    });
    expect(await generatorOf(g)).toBe("smartmatch-1");
    await platform(false);
    expect(await generatorOf(g)).toBe("traditional-1");
    await platform(true);
    expect(await generatorOf(g)).toBe("smartmatch-1");
  });
});

describe("team lineup choices", () => {
  const change = (
    patch: Record<string, unknown>,
    gameId?: string,
    who = skater,
    opId?: string,
  ) =>
    op(who, { action: "lineup-method", teamId: "t1", gameId, ...patch }, opId);
  const settings = (teamId = "t1") =>
    inServer((sql) => lineupOptions(sql, teamId));
  const publish = (id: string) =>
    inServer(
      (sql) =>
        publishRoster(
          sql,
          id,
          "cap",
          (readRoster(sql, id) as Roster).revision,
          nowSeconds(),
        ).roster,
    );
  const snapshot = async (id: string) =>
    (await workshop().gamedayGame(skater, id, null)).game;

  it("defaults existing choices on, validates booleans, and merges concurrent independent changes once", async () => {
    await seed();
    const g = await game();
    await ok(setMethod(alt, "traditional", g));
    expect(await settings()).toEqual({
      method: "traditional",
      honeEnabled: true,
      lineupEnabled: true,
      matchPositions: true,
    });
    expect(await snapshot(g)).toMatchObject({
      method: "traditional",
      lineupEnabled: true,
      matchPositions: true,
    });
    for (const patch of [
      {},
      { matchPositions: 0 },
      { lineupEnabled: "false" },
      { matchPositions: null },
      { matchPositions: false, method: "other" },
    ]) {
      expect((await refusal(change(patch, g))).code).toBe("bad-input");
    }
    for (const who of [member, rival]) {
      expect(
        (await refusal(change({ lineupEnabled: false }, g, who))).code,
      ).toBe("not-captain");
    }
    const id = crypto.randomUUID();
    const [one, two] = await Promise.all([
      ok(change({ matchPositions: false }, g, skater, id)),
      ok(change({ lineupEnabled: false }, g, alt)),
    ]);
    expect(one.changed && two.changed).toBe(true);
    expect(await ok(change({ matchPositions: false }, g, skater, id))).toEqual(
      one,
    );
    expect(await settings()).toEqual({
      method: "traditional",
      honeEnabled: true,
      lineupEnabled: false,
      matchPositions: false,
    });
    expect(await settings("t2")).toEqual({
      method: "smartmatch",
      honeEnabled: true,
      lineupEnabled: true,
      matchPositions: true,
    });
    expect(
      await inServer((sql) =>
        sql
          .exec(
            "SELECT subject FROM team_audit WHERE subject IN ('lineup-enabled','lineup-positions') ORDER BY subject",
          )
          .toArray(),
      ),
    ).toEqual([{ subject: "lineup-enabled" }, { subject: "lineup-positions" }]);
    await evictDurableObject(workshop());
    expect(await workshop().teamPage(manager, "t1")).toMatchObject({
      method: "traditional",
      lineupEnabled: false,
      matchPositions: false,
    });
    const patch = {
      action: "lineup-method",
      teamId: "t1",
      lineupEnabled: true,
    };
    expect("error" in (await dashboard(skater, patch))).toBe(true);
    expect("error" in (await dashboard(manager, patch))).toBe(false);
    expect(await snapshot(g)).toMatchObject({
      method: "traditional",
      lineupEnabled: true,
      matchPositions: false,
    });
  });

  it("keeps replies and roll call without drafting, prompting for a position, scheduling or publishing", async () => {
    await seed();
    const now = nowSeconds();
    const g = await game("t1", now + 2 * 3600);
    const later = await game("t1", now + 5 * DAY);
    await inServer((sql) =>
      saveGameSettings(sql, "t1", { roster_publish_minutes: 180 }),
    );
    await ok(change({ lineupEnabled: false }, g));
    const ids = await roster3({}, D, G);
    for (const id of ids) await reply(g, id, "in");
    expect(await roster(g)).toBeNull();
    expect(await snapshot(g)).toMatchObject({
      lineupEnabled: false,
      roster: null,
      fallbackLineup: expect.arrayContaining(ids),
      fallbackGoalies: [ids[2]],
    });
    expect(
      (
        await refusal(
          op(skater, {
            action: "roster-rebuild",
            gameId: g,
            expectedRevision: null,
          }),
        )
      ).code,
    ).toBe("bad-input");
    await inServer((sql, core) => {
      expect(() => ensureRoster(sql, g, "cap", now)).toThrow(/off/);
      expect(draftWakes(core, now)).toEqual([]);
      expect(autoPublishWakes(core, now)).toEqual([]);
      expect(draftLineups(core, now)).toBe(0);
      expect(autoPublish(core, now)).toBe(0);
      const row = sql.exec<DmGame>(`${GAME_SQL} WHERE games.id = ?`, g).one();
      const card = JSON.stringify(cardMessage(core, row, now));
      expect(card).not.toMatch(
        /No positions set|Defense|Wings|Centers|Full lineup|open spot/i,
      );
      expect(JSON.stringify(nightMessage(core, row, "cap"))).not.toMatch(
        /lineup|spot is not set/i,
      );
    });
    expect(await roster(later)).toBeNull();
    await ok(change({ lineupEnabled: true, matchPositions: false }, g));
    const draft = await roster(g);
    expect(draft?.state).toBe("draft");
    expect(grid(draft).G1).toBe(ids[2]);
    expect(openSlots(draft?.slots ?? [])).toHaveLength(3);
    expect(await roster(later)).toBeNull();
    await inServer((_sql, core) => {
      expect(autoPublishWakes(core, now)).toEqual([
        (now + 5 * DAY - 180 * 60) * 1000,
      ]);
      expect(autoPublish(core, now)).toBe(1);
      expect(autoPublish(core, now)).toBe(0);
    });
    expect((await roster(g))?.state).toBe("published");
  });

  it("keeps a waitlisted reply out of roll call and counts goalies separately with lineups off", async () => {
    await seed();
    const g = await game();
    await ok(change({ lineupEnabled: false }, g));
    await inServer((sql) => saveGameSettings(sql, "t1", { max_skaters: 1 }));
    const [first, next, goalie] = (await roster3({}, {}, G)) as [
      string,
      string,
      string,
    ];
    await reply(g, first, "in");
    await reply(g, next, "in");
    expect(await snapshot(g)).toMatchObject({
      fallbackLineup: [first],
      fallbackGoalies: [],
      answers: expect.arrayContaining([
        expect.objectContaining({ personId: next, waiting: true }),
      ]),
    });
    await reply(g, goalie, "in");
    expect(await snapshot(g)).toMatchObject({
      fallbackLineup: [first, goalie],
      fallbackGoalies: [goalie],
    });
    await reply(g, first, "out");
    expect(await snapshot(g)).toMatchObject({
      fallbackLineup: expect.arrayContaining([next, goalie]),
      roster: null,
    });
  });

  it.each(["smart", "traditional"])(
    "builds numbered skater lines with %s and handles a late vacancy without positions",
    async (method) => {
      await seed();
      const g = await game();
      await ok(change({ method, matchPositions: false }, g));
      const ids = await roster3({}, D, C, W, {}, {}, D, C, W, {}, G);
      for (const id of ids) await reply(g, id, "in");
      const r = await publish(g);
      expect(grid(r).G1).toBe(ids[10]);
      expect(
        r.slots.filter(
          (s) => isSkaterSlot(s.slot) && s.rankUsed === null && s.personId,
        ),
      ).toHaveLength(10);
      expect(openSlots(r.slots)).toEqual([]);
      const first = r.publishedSlots?.find((s) => s.slot === "L1S1");
      if (!first) throw new Error("missing skater");
      expect(spotLine(first, false, "plain")).toBe("You're on Line 1");
      expect(spotChanges([first], [{ ...first, slot: "L1S2" }])).toEqual([]);
      await inServer((sql) => {
        expect(() =>
          moveSlot(sql, g, "cap", "L1S1", "L1S2", r.revision, nowSeconds()),
        ).toThrow("Choose where");
      });
      await reply(g, first.personId, "out");
      const [sub, goalie] = (await roster3({}, G)) as [string, string];
      await reply(g, goalie, "in");
      await reply(g, sub, "in");
      await inServer((sql) => {
        const current = readRoster(sql, g) as Roster;
        expect(lateChanges(current)).toContainEqual({
          kind: "late-out",
          personId: first.personId,
          slot: "L1S1",
        });
        expect(
          fillCandidates(sql, current, "L1S1").map((c) => c.personId),
        ).toEqual([sub]);
        const result = publishFill(
          sql,
          g,
          "cap",
          current.revision,
          "L1S1",
          sub,
          nowSeconds(),
        );
        expect(result.roster.publishedSlots).toContainEqual({
          slot: "L1S1",
          personId: sub,
          rankUsed: null,
        });
      });
      await ok(change({ matchPositions: true }, g));
      const matched = (await roster(g)) as Roster;
      expect(matched.slots.some((s) => isSkaterSlot(s.slot))).toBe(false);
      expect(matched.publishedSlots?.some((s) => isSkaterSlot(s.slot))).toBe(
        true,
      );
      expect(stagedChanges(matched)).toBeGreaterThan(0);
      expect(lateChanges(matched)).toEqual([]);
    },
  );

  it("keeps a locked numbered line where the newly matched position fits", async () => {
    await seed();
    const g = await game();
    await ok(change({ matchPositions: false }, g));
    const ids = await roster3(C, W, W, D, D, C, W, W, D, D, G);
    for (const id of ids) await reply(g, id, "in");
    const draft = (await roster(g)) as Roster;
    const from = draft.slots.find((s) => s.personId === ids[0]);
    if (!from) throw new Error("missing skater");
    const line = from.line === 1 ? 2 : 1;
    await inServer((sql) =>
      moveSlot(
        sql,
        g,
        "cap",
        from.slot,
        `L${line}S1`,
        draft.revision,
        nowSeconds(),
      ),
    );
    await ok(change({ matchPositions: true }, g));
    const matched = (await roster(g)) as Roster;
    expect(matched.slots.find((s) => s.personId === ids[0])).toMatchObject({
      slot: `L${line}C`,
      position: "C",
      rankUsed: 1,
      locked: true,
    });
    expect(new Set(matched.slots.map((s) => s.personId))).toEqual(new Set(ids));
    await ok(change({ matchPositions: false }, g));
    expect(
      (await roster(g))?.slots.find((s) => s.personId === ids[0]),
    ).toMatchObject({
      line,
      position: "X",
      rankUsed: null,
      locked: true,
    });
  });

  it("changes every future draft, preserves published history and resumes with locks and current answers after restart", async () => {
    await seed();
    const past = await game();
    const g = await game("t1", nowSeconds() + 7200);
    const b = await game("t1", nowSeconds() + 2 * DAY);
    const t = await team(g);
    for (const id of t.everyone) {
      await reply(b, id, "in");
      await reply(past, id, "in");
    }
    const history = await publish(past);
    await inServer((sql) => {
      sql.exec(
        "UPDATE games SET starts_at = ?, ends_at = ? WHERE id = ?",
        nowSeconds() - 7200,
        nowSeconds() - 3600,
        past,
      );
      sql.exec(
        "UPDATE roster_slots SET locked=1,source='ca' WHERE game_id=? AND slot='L2W2'",
        g,
      );
    });
    const before = await publish(g);
    const locked = grid(before).L2W2;
    await ok(change({ matchPositions: false }, g));
    const staged = (await roster(g)) as Roster;
    expect(staged.publishedSlots).toEqual(before.publishedSlots);
    expect(stagedChanges(staged)).toBeGreaterThan(0);
    expect(
      staged.slots.find((s) => s.personId === locked && s.locked)?.line,
    ).toBe(2);
    expect((await roster(b))?.slots.some((s) => isSkaterSlot(s.slot))).toBe(
      true,
    );
    const posted = await publish(g);
    expect(posted.publishedSlots?.some((s) => isSkaterSlot(s.slot))).toBe(true);
    await ok(change({ lineupEnabled: false }, g));
    expect(await roster(g)).toBeNull();
    expect(await roster(b)).toBeNull();
    expect(await roster(past)).toEqual(history);
    expect(await snapshot(past)).toMatchObject({
      lineupEnabled: true,
      matchPositions: true,
      roster: { state: "published" },
    });
    expect(
      await inServer((sql) =>
        sql
          .exec("SELECT * FROM active_roster_slots WHERE game_id=?", g)
          .toArray(),
      ),
    ).toEqual([]);
    expect(
      (
        await refusal(
          op(skater, {
            action: "roster-update",
            gameId: g,
            expectedRevision: posted.revision,
          }),
        )
      ).code,
    ).toBe("bad-input");
    const [newcomer] = (await roster3({})) as [string];
    const leaving = t.f.find((id) => id !== locked) as string;
    await reply(g, leaving, "out");
    await reply(g, newcomer, "in");
    await evictDurableObject(workshop());
    expect(await roster(g)).toBeNull();
    await ok(change({ lineupEnabled: true }, g));
    const again = (await roster(g)) as Roster;
    expect(again.revision).toBeGreaterThan(posted.revision);
    expect(again.state).toBe("draft");
    expect(again.publishedSlots).toBeNull();
    expect(again.slots.some((s) => s.personId === newcomer)).toBe(true);
    expect(again.slots.some((s) => s.personId === leaving)).toBe(false);
    expect(
      slotLine(
        again.slots.find((s) => s.personId === locked && s.locked)?.slot ?? "",
      ),
    ).toBe(2);
    expect((await roster(b))?.state).toBe("draft");
  });
});

describe("a game takes the method", () => {
  it("rebuilds that game's draft, keeps its locks and leaves the other drafts and their generators alone", async () => {
    await seed();
    const a = await game();
    const b = await game("t1", nowSeconds() + 2 * DAY);
    const t = await team(a);
    for (const id of t.everyone) await reply(b, id, "in");
    expect(await generatorOf(a)).toBe("smartmatch-1");
    expect(await generatorOf(b)).toBe("smartmatch-1");
    // A Captain's lock in the first game.
    await inServer((sql) =>
      sql.exec(
        "UPDATE roster_slots SET locked = 1, source = 'ca' WHERE game_id = ? AND slot = 'L2W2'",
        a,
      ),
    );
    const lockedPerson = grid(await roster(a)).L2W2;
    const other = await roster(b);
    const result = await ok(setMethod(skater, "traditional", a));
    expect(result).toMatchObject({
      changed: true,
      current: { method: "traditional", teamId: "t1", gameId: a },
    });
    expect(await generatorOf(a)).toBe("traditional-1");
    expect(grid(await roster(a)).L2W2).toBe(lockedPerson);
    expect(await generatorOf(b)).toBe("smartmatch-1");
    expect(await roster(b)).toEqual(other);
    // The other game takes it when it is asked to, the way a Rebuild does.
    const second = await roster(b);
    await inServer((sql) =>
      rebuildRoster(sql, b, "cap", second?.revision as number, nowSeconds()),
    );
    expect(await generatorOf(b)).toBe("traditional-1");
  });

  describe("on a published lineup", () => {
    /** A game with a Captain's lock, published as it stands. */
    async function published() {
      await seed();
      const g = await game();
      await team(g);
      await inServer((sql) =>
        sql.exec(
          "UPDATE roster_slots SET locked = 1, source = 'ca' WHERE game_id = ? AND slot = 'L2W2'",
          g,
        ),
      );
      await inServer((sql) => {
        const r = readRoster(sql, g) as Roster;
        publishRoster(sql, g, "cap", r.revision, nowSeconds());
      });
      return g;
    }

    it("leaves what players were told as it is and stages the rebuild with the locks unmoved", async () => {
      const g = await published();
      const before = (await roster(g)) as Roster;
      expect(before.state).toBe("published");
      expect(stagedChanges(before)).toBe(0);
      await ok(setMethod(skater, "traditional", g));
      const after = (await roster(g)) as Roster;
      expect(after.state).toBe("published");
      expect(after.publishedSlots).toEqual(before.publishedSlots);
      expect(after.publishedOut).toEqual(before.publishedOut);
      expect(await generatorOf(g)).toBe("traditional-1");
      expect(grid(after).L2W2).toBe(grid(before).L2W2);
      expect(after.slots.find((s) => s.slot === "L2W2")?.locked).toBe(true);
      expect(after.revision).toBe(before.revision + 1);
      // The Captain's read: the rebuild is edits since the last publish.
      expect(grid(after)).not.toEqual(grid(before));
      expect(stagedChanges(after)).toBeGreaterThan(0);
    });

    it("a seat held by an accepted sub stays theirs, and what players were told is unchanged", async () => {
      await seed();
      const g = await game();
      await team(g);
      const [sub] = (await roster3(W)) as [string];
      const ask = `ask${++games}`;
      await inServer((sql) => {
        sql.exec(
          "INSERT INTO sub_asks (id, game_id, kind, position, mode, state, started_by, started_at) VALUES (?, ?, 'skater', 'W', 'all', 'filled', 'cap', 0)",
          ask,
          g,
        );
        sql.exec(
          "INSERT INTO sub_ask_people (ask_id, person_id, seq, state) VALUES (?, ?, 0, 'accepted')",
          ask,
          sub,
        );
      });
      await reply(g, sub, "in");
      const drafted = (await roster(g))?.slots.find((x) => x.personId === sub);
      const seat = drafted?.slot === "L2W2" ? "L1C" : "L2W2";
      const was = grid(await roster(g))[seat] as string;
      expect(was).toBeTruthy();
      // The sub takes the seat by a Captain's move, whichever place the draft gave them.
      await inServer((sql) => {
        const spot = readRoster(sql, g)?.slots.find((x) => x.personId === sub);
        sql.exec(
          "UPDATE roster_slots SET person_id = NULL WHERE game_id = ? AND slot IN (?, ?)",
          g,
          seat,
          spot?.slot ?? seat,
        );
        if (spot)
          sql.exec(
            "UPDATE roster_slots SET person_id = ? WHERE game_id = ? AND slot = ?",
            was,
            g,
            spot.slot,
          );
        sql.exec(
          "UPDATE roster_slots SET person_id = ?, locked = 1, source = 'ca' WHERE game_id = ? AND slot = ?",
          sub,
          g,
          seat,
        );
        const r = readRoster(sql, g) as Roster;
        publishRoster(sql, g, "cap", r.revision, nowSeconds());
      });
      const before = (await roster(g)) as Roster;
      expect(before.state).toBe("published");
      await ok(setMethod(skater, "traditional", g));
      const after = (await roster(g)) as Roster;
      expect(grid(after)[seat]).toBe(sub);
      expect(after.slots.find((x) => x.slot === seat)?.locked).toBe(true);
      expect(after.state).toBe("published");
      expect(after.publishedSlots).toEqual(before.publishedSlots);
      expect(after.publishedOut).toEqual(before.publishedOut);
      expect(dressed(after)).toContain(sub);
    });

    it("a seat vacated by an Out is built again as in a draft, and what players were told is unchanged", async () => {
      const g = await published();
      const before = (await roster(g)) as Roster;
      const left = grid(before).L1C as string;
      await reply(g, left, "out");
      const vacated = (await roster(g)) as Roster;
      expect(vacated.slots.find((x) => x.slot === "L1C")).toMatchObject({
        personId: null,
        vacatedBy: left,
      });
      await ok(setMethod(skater, "traditional", g));
      const after = (await roster(g)) as Roster;
      expect(after.state).toBe("published");
      expect(after.publishedSlots).toEqual(before.publishedSlots);
      expect(after.publishedOut).toEqual(before.publishedOut);
      expect(dressed(after)).not.toContain(left);
      expect(await generatorOf(g)).toBe("traditional-1");
      expect(after.slots.filter((x) => x.vacatedBy === left)).toEqual([]);
      expect(
        after.slots.filter((x) => x.slot.startsWith("L") && !x.personId),
      ).toEqual([]);
    });

    it("a game that has started changes nothing", async () => {
      const g = await published();
      await inServer((sql) =>
        sql.exec(
          "UPDATE games SET starts_at = ?, ends_at = ? WHERE id = ?",
          nowSeconds() - 60,
          nowSeconds() + 3600,
          g,
        ),
      );
      const before = await roster(g);
      await ok(setMethod(skater, "traditional", g));
      expect(await roster(g)).toEqual(before);
      expect(await generatorOf(g)).toBe("smartmatch-1");
    });

    it("the same choice twice rebuilds nothing, and a duplicate delivery of the request changes nothing twice", async () => {
      const g = await published();
      const opId = crypto.randomUUID();
      const first = await ok(setMethod(skater, "traditional", g, opId));
      const staged = (await roster(g)) as Roster;
      await inServer((sql) =>
        sql.exec(
          "UPDATE roster_slots SET person_id = NULL WHERE game_id = ? AND slot = 'L1C'",
          g,
        ),
      );
      const edited = (await roster(g)) as Roster;
      expect(await ok(setMethod(skater, "traditional", g, opId))).toEqual(
        first,
      );
      await evictDurableObject(workshop());
      expect(await ok(setMethod(skater, "traditional", g, opId))).toEqual(
        first,
      );
      expect((await ok(setMethod(alt, "traditional", g))).changed).toBe(false);
      expect(await roster(g)).toEqual(edited);
      expect(edited.revision).toBe(staged.revision);
      expect(await audits()).toHaveLength(1);
    });
  });

  it("a locked person placed twice is placed once, in the first slot", async () => {
    await seed();
    const g = await game();
    const t = await team(g);
    const x = t.f[0] as string;
    await inServer((sql) =>
      sql.exec(
        "UPDATE roster_slots SET locked = 1, person_id = NULL, vacated_by = ? WHERE game_id = ? AND slot IN ('L1C', 'L2C')",
        x,
        g,
      ),
    );
    await ok(setMethod(skater, "smart", g));
    await inServer((sql) => {
      const r = readRoster(sql, g) as Roster;
      rebuildRoster(sql, g, "cap", r.revision, nowSeconds());
    });
    const slots = (await roster(g))?.slots.filter((s) => s.personId === x);
    expect(slots).toHaveLength(1);
  });

  it("a replay of the same request changes nothing twice, and the same method again is no change", async () => {
    await seed();
    const g = await game();
    await team(g);
    const opId = crypto.randomUUID();
    const first = await ok(setMethod(skater, "traditional", g, opId));
    const revision = (await roster(g))?.revision;
    expect(await ok(setMethod(skater, "traditional", g, opId))).toEqual(first);
    await evictDurableObject(workshop());
    expect(await ok(setMethod(skater, "traditional", g, opId))).toEqual(first);
    expect(await audits()).toHaveLength(1);
    expect((await roster(g))?.revision).toBe(revision);
    // A new request for the method already in force records and rebuilds nothing, whatever the draft was moved to.
    await swap(g, "L1C", "L2C");
    const moved = grid(await roster(g));
    const again = await ok(setMethod(alt, "traditional", g));
    expect(again.changed).toBe(false);
    expect(grid(await roster(g))).toEqual(moved);
    expect(await audits()).toHaveLength(1);
    expect((await roster(g))?.revision).toBe(revision);
    expect(await audits()).toEqual([
      { before: "smart", after: "traditional", actor_id: skater.id },
    ]);
  });

  it("a restart after the method is set and before the draft is rebuilt loses neither", async () => {
    await seed();
    const g = await game();
    const t = await team(g);
    // Set for the team, and not yet for this game's draft.
    await ok(setMethod(manager, "traditional"));
    expect(await generatorOf(g)).toBe("smartmatch-1");
    await evictDurableObject(workshop());
    expect(await methodRows()).toEqual([
      { team_id: "t1", method: "traditional" },
    ]);
    // The draft keeps the arrangement it was built with when an answer changes it.
    const [late] = (await roster3(C)) as [string];
    await reply(g, late, "in");
    expect(await generatorOf(g)).toBe("smartmatch-1");
    // Choosing it for the game, or a Rebuild, adopts it, and it survives another restart.
    await ok(setMethod(skater, "traditional", g));
    expect(await generatorOf(g)).toBe("traditional-1");
    await evictDurableObject(workshop());
    expect(await generatorOf(g)).toBe("traditional-1");
    expect(dressed(await roster(g)).length).toBeGreaterThan(t.d.length);
    // A new game takes the team's method from its first draft.
    const next = await game("t1", nowSeconds() + 3 * DAY);
    const [one] = (await roster3(C)) as [string];
    await reply(next, one, "in");
    expect(await generatorOf(next)).toBe("traditional-1");
  });
});

describe("a sub or guest who accepted a seat", () => {
  /** A sub with the ranks given, seated by an accepted ask for the kind and position, In with a full bench of regulars. */
  async function seated(
    own: Ranks,
    ask: { kind: "skater" | "goalie"; position: string | null } | null,
    withGoalie = true,
    bench: Ranks[] = [C, W, C, W, C, W, C, W, D, D],
  ) {
    const g = await game();
    const regulars = await roster3(...bench, ...(withGoalie ? [G] : []));
    const [sub] = (await roster3(own)) as [string];
    if (ask) {
      const id = `ask${++games}`;
      await inServer((sql) => {
        sql.exec(
          "INSERT INTO sub_asks (id, game_id, kind, position, mode, state, started_by, started_at) VALUES (?, ?, ?, ?, 'all', 'filled', 'cap', 0)",
          id,
          g,
          ask.kind,
          ask.position,
        );
        sql.exec(
          "INSERT INTO sub_ask_people (ask_id, person_id, seq, state) VALUES (?, ?, 0, 'accepted')",
          id,
          sub,
        );
      });
    }
    for (const id of [...regulars, sub]) await reply(g, id, "in");
    const slot = (await roster(g))?.slots.find((s) => s.personId === sub);
    return { slot: slot?.slot, position: slot?.position, rank: slot?.rankUsed };
  }

  it("takes the seat's position first", async () => {
    await seed();
    // A forward by their own ranks, asked for a defence seat: they are a defender for this game.
    const found = await seated(
      { C: 1, W: 2 },
      { kind: "skater", position: "D" },
    );
    expect(found).toMatchObject({ position: "D", rank: 1 });
  });

  it("then their own first ranked position when the ask named none", async () => {
    await seed();
    const found = await seated({ D: 1 }, { kind: "skater", position: null });
    expect(found).toMatchObject({ position: "D", rank: 1 });
  });

  it("then forward when they ranked nothing", async () => {
    await seed();
    // Five forwards and four defenders: the sub fills the last of the ten places, so no tie-break leaves them out.
    const found = await seated({}, { kind: "skater", position: null }, true, [
      C,
      W,
      C,
      W,
      C,
      D,
      D,
      D,
      D,
    ]);
    expect(["C", "W"]).toContain(found.position);
  });

  it("a goalie seat is goal, whatever their own kind", async () => {
    await seed();
    const found = await seated(
      { C: 1 },
      { kind: "goalie", position: null },
      false,
    );
    expect(found.slot).toMatch(/^G/);
  });

  it("is not changed for a player with no accepted ask", async () => {
    await seed();
    const found = await seated({ D: 1 }, null);
    expect(found).toMatchObject({ position: "D", rank: 1 });
  });
});

describe("a model or a draft that cannot be used", () => {
  it("a draft that fails leaves the others to be drafted, and logs the game only", async () => {
    expectLogs("lineup_draft_failed");
    await seed();
    const broken = await game("t1", nowSeconds() + 2 * 3600);
    const fine = await game("t1", nowSeconds() + 3 * 3600);
    await roster3(C, W);
    await inServer((sql) =>
      sql.exec(
        `CREATE TRIGGER no_draft BEFORE INSERT ON rosters WHEN NEW.game_id = '${broken}' BEGIN SELECT RAISE(ABORT, 'secret detail'); END`,
      ),
    );
    expect(
      await inServer((_sql, core) => draftLineups(core, nowSeconds())),
    ).toBe(1);
    expect(await roster(broken)).toBeNull();
    expect((await roster(fine))?.state).toBe("draft");
    const lines = vi
      .spyOn(console, "error")
      .mock.calls.map((c) => String(c[0]))
      .filter((line) => line.includes("lineup_draft_failed"));
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      { event: "lineup_draft_failed", gameId: broken },
    ]);
  });

  it("a model stored in an older format is not read: the draft's input is the one it has with no model", async () => {
    await seed();
    const g = await game();
    await team(g);
    // The cache key carries the model version the draft was built on: 0 for a team with no model.
    const key = () =>
      inServer((sql) => {
        const r = readRoster(sql, g) as Roster;
        rebuildRoster(sql, g, "cap", r.revision, nowSeconds());
        return (readRoster(sql, g) as Roster).inputHash;
      });
    const withModel = await key();
    // What an earlier release stored: a hash with no format in front.
    await inServer((sql) =>
      sql.exec("UPDATE lineup_model SET content_hash = 'old'"),
    );
    const stale = await key();
    await inServer((sql) => sql.exec("DELETE FROM lineup_model"));
    const none = await key();
    expect(stale).toBe(none);
    expect(withModel).not.toBe(none);
  });

  it("a model that cannot be read leaves a lineup built without it and a log of fixed text", async () => {
    expectLogs("lineup_rebuild_failed");
    await seed();
    const g = await game();
    const t = await team(g);
    await inServer((sql) => sql.exec("DROP TABLE lineup_model"));
    const [late] = (await roster3(C)) as [string];
    await reply(g, late, "in");
    expect(Object.values(grid(await roster(g)))).toContain(late);
    expect((await roster(g))?.needsReview ?? []).not.toContain(
      "Lineup not updated",
    );
    const lines = vi
      .spyOn(console, "error")
      .mock.calls.map((c) => String(c[0]))
      .filter((line) => line.includes("lineup_rebuild_failed"));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines)
      expect(JSON.parse(line)).toEqual({
        event: "lineup_rebuild_failed",
        gameId: g,
      });
    expect(lines.join()).not.toMatch(/lineup_model|no such/);
    expect(t.f.length).toBe(8);
  });
});
