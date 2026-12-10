import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Core } from "../src/core/module";
import { answer } from "../src/team/availability";
import { cardMessage } from "../src/team/card";
import { teamModule } from "../src/team/module";
import { draftLineups } from "../src/team/nudges";
import { savePositions } from "../src/team/positions";
import { cardPostId } from "../src/team/posts";
import {
  ensureRoster,
  overMaximum,
  publishRoster,
  type Roster,
  readRoster,
  rebuildRoster,
  stagedChanges,
} from "../src/team/roster";
import { saveGameSettings } from "../src/team/settings";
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
    await team(g);
    const before = await roster(g);
    // Swapped by hand and not locked: an unchanged input leaves it alone (the cache answers).
    await swap(g, "L1C", "L2C");
    const swapped = grid(await roster(g));
    expect(swapped.L1C).not.toBe(grid(before).L1C);
    await inServer((sql) => ensureRoster(sql, g, "auto", nowSeconds()));
    expect(grid(await roster(g))).toEqual(swapped);
    // A new rating moves the model's version, so the lineup is built again.
    await inServer((sql) =>
      sql.exec(
        "UPDATE lineup_model SET version = version + 1 WHERE team_id = 't1'",
      ),
    );
    await inServer((sql) => ensureRoster(sql, g, "auto", nowSeconds()));
    expect(grid(await roster(g))).toEqual(grid(before));
    // And so does an answer.
    await swap(g, "L1C", "L2C");
    const [late] = (await roster3(C)) as [string];
    await reply(g, late, "in");
    expect(grid(await roster(g)).L1C).not.toBe(swapped.L1C);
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
