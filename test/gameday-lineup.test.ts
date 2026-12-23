import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { alertRef, detectAlerts } from "../src/team/alerts";
import {
  answer,
  answerOf,
  lastGoalieOut,
  requestReconfirm,
} from "../src/team/availability";
import { applyDisciplineAction } from "../src/team/discipline";
import type { Who as GamesWho } from "../src/team/games";
import { teamModule } from "../src/team/module";
import { savePositions } from "../src/team/positions";
import { cardPostId } from "../src/team/posts";
import { readRoster } from "../src/team/roster";
import { saveGameSettings } from "../src/team/settings";
import { channelId, guildId, teamsOff, userId, workshop } from "./helpers";
import { expectLogs } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const DAY = 86400;
const teamRole = "100000000000000031";
const captainRole = "100000000000000032";
const alternateRole = "100000000000000033";
const otherRole = "100000000000000034";
const kimId = "100000000000000007";
const actor = (id: string, name: string, roles: string[]) => ({
  id,
  name,
  roles,
  permissions: "0",
});
const skater = actor(userId, "Skater", [teamRole, captainRole]);
const kim = actor(kimId, "Kim", [teamRole, captainRole]);
const alt = actor("100000000000000008", "Alt", [teamRole, alternateRole]);
const rival = actor("100000000000000009", "Rival", [otherRole, captainRole]);
const nowSeconds = () => Math.floor(Date.now() / 1000);
const inServer = <T>(run: (sql: SqlStorage, core: Core) => T) =>
  runInDurableObject(workshop(), async (_, state) =>
    run(state.storage.sql, { storage: state.storage } as Core),
  );

type Ranks = Partial<Record<"C" | "W" | "D" | "G", number>>;
const C: Ranks = { C: 1, W: 2 };
const W: Ranks = { W: 1, C: 2 };
const D: Ranks = { D: 1 };
const G: Ranks = { G: 1 };
// One line, two pairs and a goalie: eight places, so ten players leave two spares.
const small = { max_lines: 1, max_pairs: 2, goalies: 1 };
const tenth = [C, W, W, D, D, D, D, G, W, W];
let people = 0;
const discordOf = (id: string) =>
  `1000000000000002${String(Number(id.slice(1))).padStart(2, "0")}`;
const playerOf = (id: string) =>
  actor(discordOf(id), `Player ${id.slice(1)}`, [teamRole]);

async function seed(shape = small) {
  const hour = (n: number) =>
    `${String((new Date().getUTCHours() - 8 + 24 + n) % 24).padStart(2, "0")}:00`;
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
      [kim, "cap2"],
      [alt, "alt"],
      [rival, "riv"],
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
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      team: { state: "on", quietStart: hour(3), quietEnd: hour(4) },
    });
  });
}

const players = (gameId: string, ...ranks: Ranks[]) =>
  inServer((sql) =>
    ranks.map((rank, n) => {
      const id = `p${++people}`;
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES (?, ?, ?)",
        id,
        `Player ${people}`,
        String(people),
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        discordOf(id),
        id,
        JSON.stringify([teamRole]),
      );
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
      sql.exec(
        `INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at)
         VALUES (?, ?, 'in', 'card', ?, ?, ?)`,
        gameId,
        id,
        id,
        n,
        n,
      );
      return id;
    }),
  );

const game = (startsAt = nowSeconds() + 6 * 3600) =>
  inServer((sql) => {
    const id = crypto.randomUUID();
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      id,
      startsAt,
      startsAt + 3600,
    );
    sql.exec(
      "INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module, subject, active) VALUES (?, 'game-card', ?, 'm1', ?, 0, 0, 'team', ?, 1)",
      cardPostId(id),
      channelId,
      (startsAt + 3600) * 1000,
      id,
    );
    return id;
  });

type Who = ReturnType<typeof actor>;
const op = (who: Who, body: Record<string, unknown>, opId?: string) =>
  workshop().submitGameday(who, {
    opId: opId ?? crypto.randomUUID(),
    ...body,
  });
type Saved = {
  saved: true;
  changed: boolean;
  current: Record<string, unknown> | null;
  revision: number;
};
type Conflicted = {
  conflict: { current: Record<string, unknown>; by: string | null; at: number };
  revision: number;
};
const result = async (outcome: ReturnType<typeof op>) => {
  const value = await outcome;
  if ("error" in value) throw new Error(`${value.code}: ${value.error}`);
  return value.result as Saved & Conflicted;
};
const code = async (outcome: ReturnType<typeof op>) => {
  const value = await outcome;
  return "code" in value ? value.code : "saved";
};
const roster = (gameId: string) => inServer((sql) => readRoster(sql, gameId));
const revisionOf = (gameId: string) =>
  inServer(
    (sql) =>
      sql
        .exec<{ r: number }>(
          "SELECT gameday_revision r FROM games WHERE id = ?",
          gameId,
        )
        .one().r,
  );
const rosterRevision = async (gameId: string) =>
  (await roster(gameId))?.revision as number;
const slotOf = async (gameId: string, personId: string) =>
  (await roster(gameId))?.slots.find((s) => s.personId === personId)
    ?.slot as string;
const reply = (gameId: string, personId: string, status: "in" | "out") =>
  inServer((sql) =>
    answer(
      sql,
      { personId, rank: () => "player", onTeam: () => true },
      nowSeconds(),
      { gameId, status },
    ),
  );
const build = (g: string, who = skater) =>
  result(
    op(who, { action: "roster-rebuild", gameId: g, expectedRevision: null }),
  );
const publish = async (g: string, action = "roster-publish", who = skater) =>
  result(
    op(who, { action, gameId: g, expectedRevision: await rosterRevision(g) }),
  );
const notices = (like: string) =>
  inServer((sql) =>
    sql
      .exec<{ id: string; next_attempt: number }>(
        "SELECT id, next_attempt FROM notices WHERE id LIKE ? ORDER BY id",
        like,
      )
      .toArray(),
  );
const lineupNotices = () => notices("%:lineup:%");
const answeredNotices = () => notices("%:answered:%");
const detect = () => inServer((_, core) => detectAlerts(core, nowSeconds()));
const snapshot = async (g: string, who = skater) => {
  const value = await workshop().gamedayGame(who, g, null);
  return value.game as {
    revision: number;
    team: { minDressed: number } | null;
    roster: {
      revision: number;
      state: string;
      staged: number;
      slots: {
        slot: string;
        personId: string | null;
        vacatedBy: string | null;
      }[];
      published: {
        at: number;
        by: string | null;
        slots: { slot: string; personId: string }[];
        open: string[];
      } | null;
    } | null;
    alerts: {
      id: string;
      kind: string;
      claimedBy: string | null;
      claimedById: string | null;
      slot: string | null;
      personId: string | null;
      suggest: { slot: string; personId: string; revision: number } | null;
    }[];
  };
};
const cardRevision = (g: string) =>
  inServer(
    (sql) =>
      sql
        .exec<{ revision: number }>(
          "SELECT revision FROM posts WHERE id = ?",
          cardPostId(g),
        )
        .one().revision,
  );
/** A late out: a published lineup, then a place left open. */
async function lateOut() {
  await seed();
  const g = await game();
  const ids = await players(g, ...tenth);
  await build(g);
  await publish(g);
  await reply(g, ids[1] as string, "out");
  await detect();
  const alert = (await snapshot(g)).alerts.find((a) => a.kind === "late-out");
  return { g, ids, alert: alert as NonNullable<typeof alert> };
}

describe("roster-move, roster-rebuild and publishing", () => {
  it("rejects stale draft advice even if no slot changed", async () => {
    await seed();
    const g = await game();
    await players(g, ...tenth);
    await build(g);
    const revision = await rosterRevision(g);
    const payload = {
      action: "roster-move",
      gameId: g,
      from: "L1W1",
      to: "L1W2",
      expectedRevision: revision,
    };
    expect(
      await code(op(skater, { ...payload, evidenceVersion: 123456789 })),
    ).toBe("bad-input");
    expect(await rosterRevision(g)).toBe(revision);
    expect(await code(op(skater, payload))).toBe("saved");
  });

  it("builds a draft, stages a move, publishes and updates with the tab's own counts", async () => {
    await seed();
    const g = await game();
    const ids = await players(g, ...tenth);
    expect(
      await code(
        op(skater, {
          action: "roster-rebuild",
          gameId: g,
          expectedRevision: null,
        }),
      ),
    ).toBe("saved");
    const draft = await snapshot(g);
    expect(draft.roster).toMatchObject({
      state: "draft",
      staged: 0,
      published: null,
    });
    expect(draft.team?.minDressed).toBeGreaterThan(0);

    const first = await publish(g);
    expect(first).toMatchObject({
      saved: true,
      changed: true,
      current: { state: "published", told: 0 },
    });
    expect(await lineupNotices()).toEqual([]);
    const live = await snapshot(g);
    expect(live.roster?.published?.by).toBe("Skater");
    expect(live.roster?.published?.slots.length).toBe(10);

    // Stage: the spare takes a first-line place; one player moves, one is moved out.
    const spare = (await roster(g))?.slots.find(
      (s) => s.slot.startsWith("S") && s.personId,
    );
    const place = (await roster(g))?.slots.find(
      (s) => s.personId && s.position === "W",
    );
    const moved = await result(
      op(skater, {
        action: "roster-move",
        gameId: g,
        from: spare?.slot,
        to: place?.slot,
        expectedRevision: await rosterRevision(g),
      }),
    );
    expect(moved).toMatchObject({
      saved: true,
      changed: true,
      current: { state: "published", staged: 2 },
    });
    expect((await snapshot(g)).roster?.staged).toBe(2);
    // Nothing is told until Update Lineup, and the update tells each affected player once.
    expect(await lineupNotices()).toEqual([]);
    const update = await publish(g, "roster-update");
    expect(update).toMatchObject({
      changed: true,
      current: { staged: 0, told: 2 },
    });
    const rows = await lineupNotices();
    expect(rows).toHaveLength(2);
    for (const row of rows)
      expect(row.next_attempt).toBe((nowSeconds() + 300) * 1000);
    expect((await roster(g))?.publishes).toBe(2);
    expect(ids).toHaveLength(10);
  });

  it("answers a stale revision with a conflict naming who changed the lineup, and writes nothing", async () => {
    await seed();
    const g = await game();
    await players(g, ...tenth);
    await build(g);
    const seen = await rosterRevision(g);
    const spare = (await roster(g))?.slots.find(
      (s) => s.slot.startsWith("S") && s.personId,
    )?.slot;
    await result(
      op(kim, {
        action: "roster-move",
        gameId: g,
        from: spare,
        to: "scratch",
        expectedRevision: seen,
      }),
    );
    const stale = await result(
      op(skater, {
        action: "roster-move",
        gameId: g,
        from: spare,
        to: "spare",
        expectedRevision: seen,
      }),
    );
    expect(stale.conflict).toMatchObject({
      by: "Kim",
      current: { state: "draft" },
    });
    // A publish made before Kim's move reached this device conflicts too, and publishes nothing.
    const publishStale = await result(
      op(skater, {
        action: "roster-publish",
        gameId: g,
        expectedRevision: seen,
      }),
    );
    expect(publishStale.conflict).toMatchObject({ by: "Kim" });
    expect((await roster(g))?.state).toBe("draft");
    expect((await roster(g))?.publishes).toBe(0);
    const again = await result(
      op(skater, {
        action: "roster-rebuild",
        gameId: g,
        expectedRevision: seen,
      }),
    );
    expect(again.conflict).toBeDefined();
  });

  it("repeats nothing on a duplicate delivery and replays the same answer", async () => {
    await seed();
    const g = await game();
    await players(g, ...tenth);
    await build(g);
    const id = crypto.randomUUID();
    const body = {
      action: "roster-publish",
      gameId: g,
      expectedRevision: await rosterRevision(g),
    };
    const first = await result(op(skater, body, id));
    const second = await result(op(skater, body, id));
    expect(second).toEqual(first);
    expect((await roster(g))?.publishes).toBe(1);
    expect(await code(op(skater, body))).toBe("bad-input");
  });

  it("puts a player in an open place and publishes in one write, or does neither", async () => {
    await seed();
    const g = await game();
    const ids = await players(g, ...tenth);
    await build(g);
    await publish(g);
    const goalie = ids[7] as string;
    await result(
      op(skater, {
        action: "roster-move",
        gameId: g,
        from: "G1",
        to: "spare",
        expectedRevision: await rosterRevision(g),
      }),
    );
    await publish(g, "roster-update");
    const seen = await rosterRevision(g);
    const body = {
      action: "roster-update",
      gameId: g,
      expectedRevision: seen,
      put: { personId: goalie, to: "G1" },
    };
    const before = await roster(g);
    // A player and another team's Captain may not, and a taken place is never swapped.
    expect(await code(op(playerOf(goalie), body))).not.toBe("saved");
    expect(await code(op(rival, body))).not.toBe("saved");
    const taken = before?.slots.find(
      (s) => s.personId && s.slot.startsWith("P"),
    )?.slot;
    for (const put of [
      { personId: goalie, to: taken },
      { personId: "nobody", to: "G1" },
      { personId: goalie, to: "spare" },
    ])
      expect(await code(op(skater, { ...body, put }))).toBe("bad-input");
    // A publish that is refused takes the move back with it.
    expect(await code(op(skater, { ...body, action: "roster-publish" }))).toBe(
      "bad-input",
    );
    expect(await roster(g)).toEqual(before);
    const id = crypto.randomUUID();
    const [first, again, other] = await Promise.all([
      result(op(skater, body, id)),
      result(op(skater, body, id)),
      result(op(alt, body)),
    ]);
    expect(first).toMatchObject({ saved: true, changed: true });
    expect(again).toEqual(first);
    // The second Captain is shown the lineup as it stands.
    expect(other.conflict).toMatchObject({ by: "Skater" });
    expect(await slotOf(g, goalie)).toBe("G1");
    expect(await roster(g)).toMatchObject({
      state: "published",
      publishes: (before?.publishes ?? 0) + 1,
    });
  });

  it("refuses an update of a draft, and a publish with nobody In", async () => {
    await seed();
    const g = await game();
    await build(g);
    expect(
      await code(
        op(skater, {
          action: "roster-update",
          gameId: g,
          expectedRevision: await rosterRevision(g),
        }),
      ),
    ).toBe("bad-input");
    expect(
      await code(
        op(skater, {
          action: "roster-publish",
          gameId: g,
          expectedRevision: await rosterRevision(g),
        }),
      ),
    ).toBe("bad-input");
  });

  it("queues no Lineup changed notice before the season starts", async () => {
    await seed();
    const g = await game();
    const ids = await players(g, ...tenth);
    await build(g);
    await publish(g);
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at) VALUES ('khl', '1', '7', 0)",
      );
      sql.exec(
        "UPDATE games SET provider = 'khl', league_ref = '1', season_ref = '7' WHERE id = ?",
        g,
      );
    });
    await reply(g, ids[0] as string, "out");
    expect(await publish(g, "roster-update")).toMatchObject({ changed: true });
    expect(await lineupNotices()).toEqual([]);
  });

  it("moves the poll revision for every lineup write", async () => {
    await seed();
    const g = await game();
    await players(g, ...tenth);
    const seen = async (write: () => Promise<unknown>) => {
      const before = await revisionOf(g);
      await write();
      expect(await revisionOf(g)).toBeGreaterThan(before);
      const poll = await workshop().gamedayGame(skater, g, before);
      expect(poll.game).not.toMatchObject({ unchanged: true });
    };
    await seen(() => build(g));
    const spare = (await roster(g))?.slots.find(
      (s) => s.slot.startsWith("S") && s.personId,
    )?.slot;
    await seen(async () =>
      op(skater, {
        action: "roster-move",
        gameId: g,
        from: spare,
        to: "scratch",
        expectedRevision: await rosterRevision(g),
      }),
    );
    await seen(() => publish(g));
  });
});

describe("who may act and when", () => {
  it("allows the team's Captain and Alternate only, reading rank when applied", async () => {
    await seed();
    const g = await game();
    const ids = await players(g, ...tenth);
    await build(g);
    const rev = await rosterRevision(g);
    const spare = (await roster(g))?.slots.find(
      (s) => s.slot.startsWith("S") && s.personId,
    )?.slot;
    const body = {
      action: "roster-move",
      gameId: g,
      from: spare,
      to: "scratch",
      expectedRevision: rev,
    };
    for (const who of [playerOf(ids[0] as string), rival])
      expect(await code(op(who, body))).toBe("not-captain");
    // The same Captain, now without the role, queued before the demotion.
    expect(await code(op(actor(userId, "Skater", [teamRole]), body))).toBe(
      "not-captain",
    );
    expect(await code(op(alt, body))).toBe("saved");
  });

  it("refuses lineup work before roll call opens, at puck drop and for games called off", async () => {
    await seed();
    const g = await game();
    await players(g, ...tenth);
    await build(g);
    const body = (action: string) => ({
      action,
      gameId: g,
      expectedRevision: 0,
      from: "S1",
      to: "scratch",
      personId: "p1",
      status: "in",
      expectedVersion: null,
      alertId: "x",
    });
    const actions = [
      "availability-for",
      "roster-move",
      "roster-rebuild",
      "roster-publish",
      "roster-update",
      "alert-claim",
      "alert-apply",
      "alert-add-spare",
      "alert-keep-off",
    ];
    for (const lead of [18 * 3600 + 1, 0, -60]) {
      await inServer((sql) =>
        sql.exec(
          "UPDATE games SET starts_at = ? WHERE id = ?",
          nowSeconds() + lead,
          g,
        ),
      );
      for (const action of actions)
        expect(await code(op(skater, body(action))), action).toBe(
          "game-closed",
        );
    }
    await inServer((sql) =>
      sql.exec(
        "UPDATE games SET starts_at = ?, status = 'cancelled' WHERE id = ?",
        nowSeconds() + DAY,
        g,
      ),
    );
    for (const action of actions)
      expect(await code(op(skater, body(action))), action).toBe("game-closed");
    await inServer((sql) =>
      sql.exec("UPDATE games SET status = 'postponed' WHERE id = ?", g),
    );
    for (const action of actions)
      expect(await code(op(skater, body(action))), action).toBe("game-closed");
    expect(await code(op(skater, { ...body("nope") }))).toBe("unknown-action");
  });

  it("is refused while Teams is off", async () => {
    await seed();
    const g = await game();
    await teamsOff();
    expect(
      await code(
        op(skater, {
          action: "roster-rebuild",
          gameId: g,
          expectedRevision: null,
        }),
      ),
    ).toBe("teams-off");
  });
});

describe("availability-for", () => {
  it("answers for a player once, tells them, and conflicts on a stale version", async () => {
    await seed();
    const g = await game();
    const [one] = await players(g, W);
    const card = await cardRevision(g);
    const before = await revisionOf(g);
    const out = await result(
      op(skater, {
        action: "availability-for",
        gameId: g,
        personId: one,
        status: "out",
        expectedVersion: 0,
      }),
    );
    expect(out).toMatchObject({
      saved: true,
      changed: true,
      current: { status: "out", by: "Skater", version: 1 },
    });
    expect(await revisionOf(g)).toBeGreaterThan(before);
    expect(await cardRevision(g)).toBe(card + 1);
    expect(await answeredNotices()).toHaveLength(1);
    // The same value again changes and tells nothing.
    const same = await result(
      op(kim, {
        action: "availability-for",
        gameId: g,
        personId: one,
        status: "out",
        expectedVersion: 0,
      }),
    );
    expect(same).toMatchObject({ changed: false });
    expect(await answeredNotices()).toHaveLength(1);
    // A different value from a device that saw version 0 is a conflict, not an overwrite.
    const stale = await result(
      op(kim, {
        action: "availability-for",
        gameId: g,
        personId: one,
        status: "in",
        expectedVersion: 0,
      }),
    );
    expect(stale.conflict).toMatchObject({
      by: "Skater",
      current: { status: "out", version: 1 },
    });
    const mine = await result(
      op(kim, {
        action: "availability-for",
        gameId: g,
        personId: one,
        status: "in",
        expectedVersion: 1,
      }),
    );
    expect(mine).toMatchObject({
      changed: true,
      current: { status: "in", version: 2 },
    });
  });

  it("gives the lineup revision the answer left, so the Captain's next lineup write saves", async () => {
    await seed();
    const g = await game();
    const ids = await players(g, ...tenth);
    await build(g);
    const before = await rosterRevision(g);
    const seen = (await workshop().gamedayGame(skater, g, null)).game as {
      answers: { personId: string; version: number }[];
    };
    const out = await result(
      op(skater, {
        action: "availability-for",
        gameId: g,
        personId: ids[1],
        status: "out",
        expectedVersion:
          seen.answers.find((a) => a.personId === ids[1])?.version ?? null,
      }),
    );
    expect(out.saved).toBe(true);
    const after = await rosterRevision(g);
    expect(after).toBeGreaterThan(before);
    expect(out.current).toMatchObject({
      rosterFrom: before,
      rosterRevision: after,
    });
    // Publish on the answer's revision saves; on the one before it is a conflict.
    expect(
      (
        await result(
          op(skater, {
            action: "roster-publish",
            gameId: g,
            expectedRevision: before,
          }),
        )
      ).conflict,
    ).toBeTruthy();
    expect(
      await result(
        op(skater, {
          action: "roster-publish",
          gameId: g,
          expectedRevision: after,
        }),
      ),
    ).toMatchObject({ saved: true, changed: true });
  });

  it("answers for a player whose answer must be confirmed again, on the version the device saw", async () => {
    await seed();
    const g = await game();
    const [one] = await players(g, W);
    await reply(g, one as string, "in");
    await inServer((sql) => requestReconfirm(sql, g));
    // The snapshot shows no answer for the player, so the device sends no version.
    const seen = (await workshop().gamedayGame(skater, g, null)).game as {
      answers: { personId: string }[];
    };
    expect(seen.answers.find((a) => a.personId === one)).toBeUndefined();
    const again = await result(
      op(skater, {
        action: "availability-for",
        gameId: g,
        personId: one,
        status: "in",
        expectedVersion: null,
      }),
    );
    expect(again).toMatchObject({ saved: true, current: { status: "in" } });
    // A device that saw no answer is still stopped once someone answers again.
    const stale = await result(
      op(kim, {
        action: "availability-for",
        gameId: g,
        personId: one,
        status: "out",
        expectedVersion: null,
      }),
    );
    expect(stale.conflict).toMatchObject({ by: "Skater" });
  });

  it("refuses a player who is not on the team, an unknown status, and tells nobody before the season starts", async () => {
    await seed();
    const g = await game();
    const [one] = await players(g, W);
    await inServer((sql) =>
      sql.exec("INSERT INTO people (id, name) VALUES ('stranger', 'Stranger')"),
    );
    expect(
      await code(
        op(skater, {
          action: "availability-for",
          gameId: g,
          personId: "stranger",
          status: "in",
          expectedVersion: null,
        }),
      ),
    ).toBe("not-on-roster");
    expect(
      await code(
        op(skater, {
          action: "availability-for",
          gameId: g,
          personId: one,
          status: "maybe!",
          expectedVersion: null,
        }),
      ),
    ).toBe("bad-input");
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at) VALUES ('khl', '1', '7', 0)",
      );
      sql.exec(
        "UPDATE games SET provider = 'khl', league_ref = '1', season_ref = '7' WHERE id = ?",
        g,
      );
    });
    await result(
      op(skater, {
        action: "availability-for",
        gameId: g,
        personId: one,
        status: "out",
        expectedVersion: 0,
      }),
    );
    expect(await answeredNotices()).toEqual([]);
  });
});

describe("alerts", () => {
  /** The Captain's game and the Alternate's team must agree on identity, claim and offer. */
  const bothReads = async (g: string) => {
    const game = await snapshot(g);
    const home = (await workshop().gamedayHome(alt, "t1")).view;
    expect(home?.attention.filter((a) => a.gameId === g)).toEqual(
      game.alerts.map((a) => ({ ...a, gameId: g })),
    );
    return game.alerts;
  };

  const move = async (g: string, personId: string, to: string) =>
    result(
      op(alt, {
        action: "roster-move",
        gameId: g,
        from: await slotOf(g, personId),
        to,
        expectedRevision: await rosterRevision(g),
      }),
    );

  const openGoal = async () => {
    await seed();
    const g = await game();
    const [goalie, center] = await players(g, G, C, W, W, D, D);
    await build(g);
    // Record an In in the answer history before this goalie withdraws.
    await reply(g, goalie as string, "out");
    await reply(g, goalie as string, "in");
    await reply(g, center as string, "out");
    await reply(g, center as string, "in");
    await publish(g);
    await reply(g, goalie as string, "out");
    await detect();
    const live = await bothReads(g);
    expect(live).toMatchObject([{ kind: "below-min" }, { kind: "goalie-out" }]);
    return { g, live, goalie, center: center as string };
  };

  it("honors a manual goalie assignment until that player withdraws", async () => {
    const { g, live, center } = await openGoal();
    await move(g, center, "G1");
    expect(await bothReads(g)).toEqual([live[0]]);
    await publish(g, "roster-update");
    await detect();
    expect(await bothReads(g)).toEqual([live[0]]);
    await reply(g, center, "out");
    expect(
      (await snapshot(g)).roster?.slots.find((s) => s.slot === "G1"),
    ).toMatchObject({ personId: null, vacatedBy: center });
    await detect();
    const reopened = await bothReads(g);
    expect(reopened).toMatchObject([live[0], { kind: "goalie-out" }]);
    expect(reopened[1]?.id).not.toBe(live[1]?.id);
    expect(
      await inServer(
        (sql) => lastGoalieOut(sql, { id: g, team_id: "t1" })?.person_id,
      ),
    ).toBe(center);
  });

  it("keeps an open goal actionable but drops the goalie warning when a replacement is In before detection", async () => {
    const { g, live, goalie } = await openGoal();
    const claim = { action: "alert-claim", gameId: g, alertId: live[1]?.id };
    expect((await result(op(skater, claim))).changed).toBe(true);
    expect((await bothReads(g))[1]?.claimedBy).toBe("Skater");

    const [sub] = await players(g, G);
    await reply(g, sub as string, "out");
    await reply(g, sub as string, "in");
    expect(
      (await snapshot(g)).roster?.slots.find((s) => s.slot === "G1"),
    ).toMatchObject({ personId: null, vacatedBy: goalie });
    expect(await bothReads(g)).toEqual([live[0]]);
    const before = await revisionOf(g);
    expect((await result(op(alt, claim))).conflict).toMatchObject({
      current: { resolved: true, claimedBy: "Skater" },
    });
    expect(await revisionOf(g)).toBe(before);
    await move(g, sub as string, "G1");
    await publish(g, "roster-update", alt);
    expect(await bothReads(g)).toEqual([live[0]]);
    await detect();
    expect(await bothReads(g)).toEqual([live[0]]);
  });

  it("hides both placement alerts after a manual fill, keeping the minimum warning through restart and detection", async () => {
    await seed();
    const g = await game();
    const [goalie] = await players(g, G, C, W, W, D, D);
    await build(g);
    await publish(g);
    await reply(g, goalie as string, "out");
    const [sub] = await players(g, G);
    await inServer((sql) =>
      sql.exec("DELETE FROM availability WHERE person_id = ?", sub),
    );
    await reply(g, sub as string, "in");
    await detect();
    const live = await bothReads(g);
    expect(live).toMatchObject([
      { kind: "below-min" },
      { kind: "late-in", personId: sub },
      {
        kind: "late-out",
        slot: "G1",
        personId: goalie,
        suggest: { slot: "G1", personId: sub },
      },
    ]);
    for (const alert of live)
      await result(
        op(skater, { action: "alert-claim", gameId: g, alertId: alert.id }),
      );
    const claimed = await bothReads(g);
    expect(claimed.map((a) => a.claimedBy)).toEqual([
      "Skater",
      "Skater",
      "Skater",
    ]);
    await move(g, sub as string, "G1");
    const before = await revisionOf(g);
    expect(await bothReads(g)).toEqual([claimed[0]]);
    expect(await revisionOf(g)).toBe(before);
    expect((await roster(g))?.publishes).toBe(1);
    await publish(g, "roster-update", alt);
    await evictDurableObject(workshop());
    expect(await bothReads(g)).toEqual([claimed[0]]);
    const unresolved = () =>
      inServer((sql) =>
        sql
          .exec(
            "SELECT id FROM ca_alerts WHERE game_id = ? AND resolved_at IS NULL ORDER BY id",
            g,
          )
          .toArray()
          .map((row) => row.id),
      );
    expect(await unresolved()).toEqual(claimed.map((a) => a.id));
    await detect();
    expect(await unresolved()).toEqual([claimed[0]?.id]);
    const unrelated = {
      action: "alert-keep-off",
      gameId: g,
      alertId: claimed[0]?.id,
    };
    expect(await code(op(alt, unrelated))).toBe("bad-input");
    expect(await bothReads(g)).toEqual([claimed[0]]);
  });

  it("keeps a claimed vacancy but withholds a stale offer until detection refreshes it", async () => {
    const { g, alert } = await lateOut();
    const offer = alert.suggest as NonNullable<typeof alert.suggest>;
    await result(
      op(alt, { action: "alert-claim", gameId: g, alertId: alert.id }),
    );
    await move(g, offer.personId, "scratch");
    const current = async () =>
      (await bothReads(g)).find((a) => a.id === alert.id);
    expect(await current()).toMatchObject({
      claimedBy: "Alt",
      personId: alert.personId,
      slot: alert.slot,
      suggest: null,
    });
    await publish(g, "roster-update");
    expect(await current()).toMatchObject({ claimedBy: "Alt", suggest: null });
    await detect();
    const fresh = await current();
    expect(fresh).toMatchObject({
      claimedBy: "Alt",
      suggest: { slot: offer.slot, revision: await rosterRevision(g) },
    });
    expect(fresh?.suggest?.personId).not.toBe(offer.personId);
    const apply = {
      action: "alert-apply",
      gameId: g,
      alertId: alert.id,
      ...fresh?.suggest,
    };
    expect(await code(op(skater, apply))).toBe("saved");
  });

  it("does not transfer a previous claim to the next answer or another player in the same place", async () => {
    const { g, alert } = await lateOut();
    const who = alert.personId as string;
    await result(
      op(alt, { action: "alert-claim", gameId: g, alertId: alert.id }),
    );
    await reply(g, who, "in");
    await reply(g, who, "out");
    const outs = async () =>
      (await bothReads(g)).filter((a) => a.kind === "late-out");
    expect(await outs()).toEqual([]);
    await detect();
    const [again] = await outs();
    expect(again).toMatchObject({
      slot: alert.slot,
      personId: who,
      claimedBy: null,
    });
    expect(again?.id).not.toBe(alert.id);
    const offer = again?.suggest as NonNullable<typeof alert.suggest>;
    await move(g, offer.personId, offer.slot);
    await publish(g, "roster-update");
    await reply(g, offer.personId, "out");
    expect(await outs()).toEqual([]);
    await detect();
    const [next] = await outs();
    expect(next).toMatchObject({
      slot: alert.slot,
      personId: offer.personId,
      claimedBy: null,
    });
    expect(next?.id).not.toBe(again?.id);
  });

  it("refuses a delayed claim after the player has returned without changing the original claim", async () => {
    const { g, alert } = await lateOut();
    const body = { action: "alert-claim", gameId: g, alertId: alert.id };
    await result(op(skater, body));
    await reply(g, alert.personId as string, "in");
    const before = await revisionOf(g);
    expect((await result(op(alt, body))).conflict).toMatchObject({
      current: { resolved: true, claimedBy: "Skater" },
    });
    expect(await revisionOf(g)).toBe(before);
    expect((await bothReads(g)).some((a) => a.id === alert.id)).toBe(false);
  });

  it("omits placement controls when the game closes before the next check", async () => {
    const { g, alert } = await lateOut();
    await inServer((sql) =>
      sql.exec("UPDATE games SET starts_at = ? WHERE id = ?", nowSeconds(), g),
    );
    expect((await bothReads(g)).some((a) => a.id === alert.id)).toBe(false);
    await inServer((sql) =>
      sql.exec(
        "UPDATE games SET starts_at = ?, status = 'cancelled' WHERE id = ?",
        nowSeconds() + 3600,
        g,
      ),
    );
    expect((await bothReads(g)).some((a) => a.id === alert.id)).toBe(false);
  });

  it("accepts the issued alert id for a UUID game only on that game and team", async () => {
    const { g, alert } = await lateOut();
    const body = { action: "alert-claim", gameId: g, alertId: alert.id };
    expect(await code(op(rival, body))).toBe("not-captain");
    expect(await code(op(alt, { ...body, gameId: await game() }))).toBe(
      "bad-input",
    );
    expect(await code(op(alt, { ...body, alertId: "a".repeat(500) }))).toBe(
      "bad-input",
    );
    expect(await code(op(alt, body))).toBe("saved");
  });

  it("shows a late out with its place, the player who left and the offer", async () => {
    const { ids, alert } = await lateOut();
    expect(alert).toMatchObject({ personId: ids[1], claimedBy: null });
    expect(alert.slot).toBeTruthy();
    expect(alert.suggest).toMatchObject({ slot: alert.slot });
  });

  it("shows who is on an alert, and never stops the other Captain from acting or taking it over", async () => {
    const { g, alert } = await lateOut();
    const claimed = await result(
      op(skater, { action: "alert-claim", gameId: g, alertId: alert.id }),
    );
    expect(claimed).toMatchObject({
      changed: true,
      current: { claimedBy: "Skater" },
    });
    expect(
      (await snapshot(g)).alerts.find((a) => a.id === alert.id),
    ).toMatchObject({
      claimedBy: "Skater",
    });
    const mine = await result(
      op(skater, { action: "alert-claim", gameId: g, alertId: alert.id }),
    );
    expect(mine.changed).toBe(false);
    const second = await result(
      op(kim, { action: "alert-claim", gameId: g, alertId: alert.id }),
    );
    expect(second).toMatchObject({
      saved: true,
      changed: true,
      current: { claimedBy: "Kim" },
    });
    // Skater still acts on what Kim is on; the alert resolves and the claim stays as it ended.
    const apply = await result(
      op(skater, {
        action: "alert-apply",
        gameId: g,
        alertId: alert.id,
        ...alert.suggest,
      }),
    );
    expect(apply.saved).toBe(true);
    expect(
      (await snapshot(g)).alerts.find((a) => a.id === alert.id),
    ).toBeUndefined();
    const late = await result(
      op(kim, { action: "alert-claim", gameId: g, alertId: alert.id }),
    );
    expect(late.conflict).toMatchObject({ current: { resolved: true } });
    expect((await roster(g))?.publishes).toBe(2);
  });

  it("applies the offer once for two Captains, with the Lineup changed notices of Update Lineup", async () => {
    const { g, alert } = await lateOut();
    const offer = alert.suggest as NonNullable<typeof alert.suggest>;
    const body = {
      action: "alert-apply",
      gameId: g,
      alertId: alert.id,
      slot: offer.slot,
      personId: offer.personId,
      revision: offer.revision,
    };
    const done = await result(op(skater, body));
    expect(done).toMatchObject({ saved: true, changed: true });
    expect((done.current as { notice: string }).notice).toContain(
      "Lineup updated",
    );
    expect(
      (await roster(g))?.slots.find((s) => s.slot === offer.slot)?.personId,
    ).toBe(offer.personId);
    expect((await roster(g))?.publishes).toBe(2);
    const late = await result(op(kim, body));
    expect(late.conflict).toMatchObject({ current: { resolved: true } });
    expect((await roster(g))?.publishes).toBe(2);
  });

  it("replays a duplicate delivery of the same apply", async () => {
    const { g, alert } = await lateOut();
    const offer = alert.suggest as NonNullable<typeof alert.suggest>;
    const id = crypto.randomUUID();
    const body = {
      action: "alert-apply",
      gameId: g,
      alertId: alert.id,
      slot: offer.slot,
      personId: offer.personId,
      revision: offer.revision,
    };
    const first = await result(op(skater, body, id));
    expect(await result(op(skater, body, id))).toEqual(first);
    expect((await roster(g))?.publishes).toBe(2);
  });

  it("refuses an offer from a lineup that moved on, and offers it again", async () => {
    const { g, ids, alert } = await lateOut();
    const offer = alert.suggest as NonNullable<typeof alert.suggest>;
    await reply(g, ids[0] as string, "out");
    // Kim changes the lineup after the offer was made: its revision is now a real, older one.
    const spare = (await roster(g))?.slots.find(
      (s) => s.slot.startsWith("S") && s.personId,
    )?.slot;
    const moved = await result(
      op(kim, {
        action: "roster-move",
        gameId: g,
        from: spare,
        to: "scratch",
        expectedRevision: await rosterRevision(g),
      }),
    );
    expect(moved.saved).toBe(true);
    expect(await rosterRevision(g)).toBeGreaterThan(offer.revision);
    const stale = await result(
      op(skater, {
        action: "alert-apply",
        gameId: g,
        alertId: alert.id,
        slot: offer.slot,
        personId: offer.personId,
        revision: offer.revision,
      }),
    );
    expect(stale.conflict).toBeDefined();
    expect((await roster(g))?.publishes).toBe(1);
    const offered = (await snapshot(g)).alerts.find((a) => a.id === alert.id);
    expect(offered?.claimedBy).toBeNull();
    // The next read offers it again on the lineup as it is now, and that offer applies.
    expect(offered?.suggest?.revision).toBe(await rosterRevision(g));
    const fresh = offered?.suggest as NonNullable<
      typeof offered
    >["suggest"] & {};
    const applied = await result(
      op(skater, {
        action: "alert-apply",
        gameId: g,
        alertId: alert.id,
        slot: fresh.slot,
        personId: fresh.personId,
        revision: fresh.revision,
      }),
    );
    expect(applied.saved).toBe(true);
  });

  it("tells nobody of an applied offer before the season starts", async () => {
    const { g, alert } = await lateOut();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at) VALUES ('khl', '1', '7', 0)",
      );
      sql.exec(
        "UPDATE games SET provider = 'khl', league_ref = '1', season_ref = '7' WHERE id = ?",
        g,
      );
    });
    const offer = alert.suggest as NonNullable<typeof alert.suggest>;
    const done = await result(
      op(skater, {
        action: "alert-apply",
        gameId: g,
        alertId: alert.id,
        slot: offer.slot,
        personId: offer.personId,
        revision: offer.revision,
      }),
    );
    expect(done).toMatchObject({ saved: true, changed: true });
    expect(await lineupNotices()).toEqual([]);
  });

  it("two Captains moving the same place: the second is a conflict and changes nothing", async () => {
    await seed();
    const g = await game();
    await players(g, ...tenth);
    await build(g);
    const seen = await rosterRevision(g);
    const spare = (await roster(g))?.slots.find(
      (s) => s.slot.startsWith("S") && s.personId,
    );
    const place = (await roster(g))?.slots.find(
      (s) => s.personId && s.position === "W",
    );
    const body = {
      action: "roster-move",
      gameId: g,
      from: spare?.slot,
      to: place?.slot,
      expectedRevision: seen,
    };
    expect((await result(op(kim, body))).saved).toBe(true);
    const after = await roster(g);
    const second = await result(op(skater, body));
    expect(second.conflict).toMatchObject({ by: "Kim" });
    expect(await roster(g)).toEqual(after);
  });

  it("adds a late In as a spare or keeps them off", async () => {
    await seed();
    const g = await game();
    await players(g, ...tenth);
    await build(g);
    await publish(g);
    const [one, two] = await players(g, C, C);
    for (const id of [one, two])
      await inServer((sql) =>
        sql.exec("DELETE FROM availability WHERE person_id = ?", id),
      );
    await reply(g, one as string, "in");
    await reply(g, two as string, "in");
    await detect();
    const lateIns = (await snapshot(g)).alerts.filter(
      (a) => a.kind === "late-in",
    );
    expect(lateIns).toHaveLength(2);
    const [first, second] = lateIns as [
      (typeof lateIns)[number],
      (typeof lateIns)[number],
    ];
    expect(first.personId).toBe(one);
    await result(
      op(skater, { action: "alert-add-spare", gameId: g, alertId: first.id }),
    );
    await result(
      op(skater, { action: "alert-keep-off", gameId: g, alertId: second.id }),
    );
    expect((await slotOf(g, one as string)).startsWith("S")).toBe(true);
    expect((await slotOf(g, two as string)).startsWith("SC")).toBe(true);
    // Add as spare on a late out is not an action it has.
    expect(alertRef(first.id)).toBeTruthy();
  });

  it("moves the poll revision for a claim and an apply", async () => {
    const { g, alert } = await lateOut();
    const before = await revisionOf(g);
    await result(
      op(skater, { action: "alert-claim", gameId: g, alertId: alert.id }),
    );
    expect(await revisionOf(g)).toBeGreaterThan(before);
  });
});

describe("gates that ask first", () => {
  const manager: GamesWho = {
    access: { manager: true },
    actorId: "100000000000000300",
    rank: () => null,
  };
  const suspend = (personId: string) =>
    inServer((sql) =>
      applyDisciplineAction(
        {
          sql,
          who: manager,
          personId: undefined,
          now: nowSeconds(),
          zone: "America/Los_Angeles",
        },
        { action: "susp-add", teamId: "t1", personId, games: 1 },
      ),
    );
  /** A drafted lineup of the first ten, the first of them locked in and then suspended. */
  async function held() {
    await seed();
    const g = await game();
    await realDate(g);
    const ids = await players(g, ...tenth);
    await build(g);
    const first = ids[0] as string;
    await inServer((sql) =>
      sql.exec(
        "UPDATE roster_slots SET locked = 1 WHERE game_id = ? AND person_id = ?",
        g,
        first,
      ),
    );
    await suspend(first);
    return { g, first, ids };
  }
  /** The game a day after the test clock's today, so a suspension entered today covers it. */
  const realDate = (g: string) =>
    inServer((sql) =>
      sql.exec("UPDATE games SET local_date = '2030-01-02' WHERE id = ?", g),
    );
  type Refusal = {
    error: string;
    code: string;
    detail?: { hash: string; issues: unknown[]; lines: string[] };
  };
  const refused = async (outcome: ReturnType<typeof op>) => {
    const value = (await outcome) as Partial<Refusal>;
    expect(value).toMatchObject({ code: "issues" });
    return value as Refusal;
  };
  const publishBody = async (g: string, extra = {}) => ({
    action: "roster-publish",
    gameId: g,
    expectedRevision: await rosterRevision(g),
    ...extra,
  });

  it("refuses a publish with the issues, their hash and a line in words, and writes nothing", async () => {
    const { g } = await held();
    const outcome = await refused(op(skater, await publishBody(g)));
    expect(outcome.error).toBe("Publish anyway?");
    expect(outcome.detail?.hash).toMatch(/^[0-9a-f]{8}$/);
    expect(outcome.detail?.issues).toMatchObject([{ kind: "suspended" }]);
    expect(outcome.detail?.lines).toEqual([
      expect.stringContaining("is suspended"),
    ]);
    expect((await roster(g))?.state).toBe("draft");
  });

  it("takes a move back when the publish it came with is held, and saves both on the resend", async () => {
    expectLogs("eligibility_publish");
    const { g } = await held();
    const goalie = (await roster(g))?.slots.find((s) => s.slot === "G1")
      ?.personId as string;
    await result(
      op(skater, {
        action: "roster-move",
        gameId: g,
        from: "G1",
        to: "spare",
        expectedRevision: await rosterRevision(g),
      }),
    );
    const before = await roster(g);
    const body = await publishBody(g, { put: { personId: goalie, to: "G1" } });
    const outcome = await refused(op(skater, body));
    expect(await roster(g)).toEqual(before);
    await result(
      op(skater, { ...body, anyway: true, hash: outcome.detail?.hash }),
    );
    expect(await slotOf(g, goalie)).toBe("G1");
    expect((await roster(g))?.state).toBe("published");
  });

  it("publishes on the resend with the hash, once for a request delivered twice, also after a restart", async () => {
    const { g } = await held();
    const { detail } = await refused(op(skater, await publishBody(g)));
    const body = await publishBody(g, { anyway: true, hash: detail?.hash });
    expectLogs("eligibility_publish");
    const id = crypto.randomUUID();
    const first = await result(op(skater, body, id));
    await evictDurableObject(workshop());
    expect(await result(op(skater, body, id))).toEqual(first);
    expect((await roster(g))?.state).toBe("published");
    expect((await roster(g))?.publishes).toBe(1);
  });

  it("refuses again with the new issues when the hash changed between the refusal and the resend", async () => {
    const { g, ids } = await held();
    const { detail } = await refused(op(skater, await publishBody(g)));
    // A second player is suspended and locked in before the resend arrives.
    const second = ids[1] as string;
    await inServer((sql) =>
      sql.exec(
        "UPDATE roster_slots SET locked = 1 WHERE game_id = ? AND person_id = ?",
        g,
        second,
      ),
    );
    await suspend(second);
    const again = await refused(
      op(skater, await publishBody(g, { anyway: true, hash: detail?.hash })),
    );
    expect(again.error).toBe("Issues changed");
    expect(again.detail?.hash).not.toBe(detail?.hash);
    expect(again.detail?.lines).toHaveLength(2);
    expect((await roster(g))?.state).toBe("draft");
    // The hash it gave now goes through, after a restart between the two.
    expectLogs("eligibility_publish");
    await evictDurableObject(workshop());
    await result(
      op(
        skater,
        await publishBody(g, { anyway: true, hash: again.detail?.hash }),
      ),
    );
    expect((await roster(g))?.state).toBe("published");
  });

  it("asks before answering In for a suspended player, and stores it on the resend with the hash", async () => {
    await seed();
    const g = await game();
    await realDate(g);
    const [p] = await players(g, W);
    await inServer((sql) =>
      sql.exec("DELETE FROM availability WHERE person_id = ?", p),
    );
    await suspend(p as string);
    const body = {
      action: "availability-for",
      gameId: g,
      personId: p,
      status: "in",
      expectedVersion: null,
    };
    const asked = await refused(op(skater, body));
    expect(asked.error).toBe("Answer In anyway?");
    expect(asked.detail?.lines).toEqual([
      expect.stringContaining("is suspended"),
    ]);
    expect(await inServer((sql) => answerOf(sql, g, p as string))).toBeNull();
    const wrong = await refused(
      op(skater, { ...body, anyway: true, hash: "00000000" }),
    );
    expect(wrong.error).toBe("Issues changed");
    await result(
      op(skater, { ...body, anyway: true, hash: asked.detail?.hash }),
    );
    expect(
      await inServer((sql) => answerOf(sql, g, p as string)),
    ).toMatchObject({ status: "in" });
  });
});

describe("a manager acts on a team they hold no seat on", () => {
  const managerRole = "100000000000000050";
  const operatorRole = "100000000000000051";
  const manager = actor("100000000000000052", "Boss", [managerRole]);
  const sharpener = actor("100000000000000053", "Sharp", [operatorRole]);
  const plain = actor("100000000000000054", "Plain", [teamRole]);
  const REFUSED = {
    error: "Captains and Alternates only.",
    code: "not-captain",
  };

  async function manage() {
    await seed();
    await inServer((sql) => {
      for (const [who, person] of [
        [manager, "mgr"],
        [sharpener, "shp"],
        [plain, "pln"],
      ] as const) {
        sql.exec(
          "INSERT INTO people (id, name) VALUES (?, ?)",
          person,
          who.name,
        );
        sql.exec(
          "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
          who.id,
          person,
          JSON.stringify(who.roles),
        );
      }
    });
    await runInDurableObject(workshop(), (_, state) => {
      const stored = state.storage.kv.get<Record<string, unknown>>("settings");
      state.storage.kv.put("settings", {
        ...stored,
        managerRoleIds: [managerRole],
        operatorRoleId: operatorRole,
      });
    });
  }

  it("marks roll call, sets the MVP, moves a slot and publishes, as themselves", async () => {
    await manage();
    const past = await game(nowSeconds() - 3600);
    const [first] = await players(past, ...tenth);
    const next = await game();
    await players(next, ...tenth);
    await build(next, manager);
    const spare = (await roster(next))?.slots.find(
      (s) => s.slot.startsWith("S") && s.personId,
    )?.slot;
    const bodies = (g: string, seen: number | null) => [
      {
        action: "attendance-mark",
        gameId: past,
        personId: first,
        status: "here",
        expectedVersion: null,
      },
      {
        action: "mvp-set",
        gameId: past,
        personId: first,
        expectedVersion: null,
      },
      {
        action: "roster-move",
        gameId: g,
        from: spare,
        to: "scratch",
        expectedRevision: seen,
      },
      { action: "roster-publish", gameId: g, expectedRevision: seen },
    ];
    const seen = await rosterRevision(next);
    // A sharpener and a plain player are refused every one, with the one body.
    for (const who of [sharpener, plain])
      for (const body of bodies(next, seen))
        expect(await op(who, body), `${who.name} ${body.action}`).toEqual(
          REFUSED,
        );
    expect(await roster(next)).toMatchObject({ state: "draft", publishes: 0 });
    // The manager's own moves pass the same revision check: a stale revision is a conflict, not a write.
    const [mark, mvp, move, publish] = bodies(next, seen);
    expect(
      await result(op(manager, mark as Record<string, unknown>)),
    ).toMatchObject({
      saved: true,
      changed: true,
    });
    expect(
      await result(op(manager, mvp as Record<string, unknown>)),
    ).toMatchObject({
      saved: true,
      changed: true,
    });
    const stale = await result(
      op(manager, {
        ...(move as Record<string, unknown>),
        expectedRevision: seen - 1,
      }),
    );
    expect(stale.conflict).toBeDefined();
    expect(
      await result(op(manager, move as Record<string, unknown>)),
    ).toMatchObject({
      saved: true,
    });
    expect(
      await result(
        op(manager, {
          ...(publish as Record<string, unknown>),
          expectedRevision: await rosterRevision(next),
        }),
      ),
    ).toMatchObject({ saved: true, changed: true });
    expect((await roster(next))?.state).toBe("published");
    const [other] = await players(next, W);
    const answered = {
      action: "availability-for",
      gameId: next,
      personId: other,
      status: "out",
      expectedVersion: 0,
    };
    expect(await op(plain, answered)).toEqual(REFUSED);
    expect(await result(op(manager, answered))).toMatchObject({
      saved: true,
      changed: true,
    });
    const recorded = await inServer((sql) => ({
      attendance: sql
        .exec<{ recorded_by: string }>("SELECT recorded_by FROM attendance")
        .toArray(),
      mvp: sql
        .exec<{ set_by: string }>("SELECT set_by FROM game_awards")
        .toArray(),
    }));
    expect(recorded.attendance).toEqual([{ recorded_by: manager.id }]);
    expect(recorded.mvp).toEqual([{ set_by: manager.id }]);
    expect((await snapshot(next, manager)).roster?.published?.by).toBe("Boss");
  });

  it("answers only for a player on that team, never for themselves, and says a manager did", async () => {
    await manage();
    const g = await game();
    const [one] = await players(g, W);
    const answers = () =>
      inServer((sql) =>
        sql
          .exec<{ person_id: string }>("SELECT person_id FROM availability")
          .toArray()
          .map((row) => row.person_id),
      );
    const before = await answers();
    const body = (personId: string) => ({
      action: "availability-for",
      gameId: g,
      personId,
      status: "in",
      expectedVersion: null,
    });
    // Their own id on a team they are not on, and a player of the other team: refused, nothing written.
    expect(await op(manager, body("mgr"))).toMatchObject({
      error: "You are not on this team.",
      code: "bad-input",
    });
    expect(await code(op(manager, body("riv")))).toBe("not-on-roster");
    expect(await answers()).toEqual(before);
    // The same op delivered twice answers once and tells the player once.
    const opId = crypto.randomUUID();
    const first = await result(
      op(
        manager,
        { ...body(one as string), status: "out", expectedVersion: 0 },
        opId,
      ),
    );
    const again = await result(
      op(
        manager,
        { ...body(one as string), status: "out", expectedVersion: 0 },
        opId,
      ),
    );
    expect(first).toMatchObject({ saved: true, changed: true });
    expect(again).toEqual(first);
    expect(await answeredNotices()).toHaveLength(1);
    const message = await inServer(
      (sql) =>
        sql
          .exec<{ message: string }>(
            "SELECT message FROM notices WHERE id LIKE '%:answered:%'",
          )
          .one().message,
    );
    expect(message).toContain("Boss (a manager) marked you Out");
    expect(message).not.toContain("Alternate");
    expect(await answers()).toEqual(before);
  });

  it("writes no roll-call row, award or lineup slot for a person off the team, for a Captain or a manager", async () => {
    await manage();
    const past = await game(nowSeconds() - 3600);
    await players(past, ...tenth);
    const g = await game();
    const ids = await players(g, ...tenth);
    await build(g);
    await publish(g);
    await reply(g, ids[1] as string, "out");
    await detect();
    const alert = (await snapshot(g)).alerts.find((a) => a.kind === "late-out");
    const offer = alert?.suggest as NonNullable<typeof alert>["suggest"];
    const written = () =>
      inServer((sql) => ({
        attendance: sql.exec("SELECT * FROM attendance").toArray(),
        awards: sql.exec("SELECT * FROM game_awards").toArray(),
        availability: sql.exec("SELECT * FROM availability").toArray(),
        roster: sql.exec("SELECT * FROM roster_slots").toArray(),
        revision: sql
          .exec<{ r: number }>(
            "SELECT gameday_revision r FROM games WHERE id = ?",
            g,
          )
          .one().r,
      }));
    const before = await written();
    for (const who of [skater, manager])
      for (const off of ["riv", "mgr", "nobody"]) {
        const name = `${who.name} ${off}`;
        const attempts: [Record<string, unknown>, string][] = [
          [
            {
              action: "attendance-mark",
              gameId: past,
              personId: off,
              status: "here",
              expectedVersion: null,
            },
            "not-on-roster",
          ],
          [
            {
              action: "mvp-set",
              gameId: past,
              personId: off,
              expectedVersion: null,
            },
            "not-on-roster",
          ],
          // A slot is named by its place; a person's id names none.
          [
            {
              action: "roster-move",
              gameId: g,
              from: off,
              to: "scratch",
              expectedRevision: await rosterRevision(g),
            },
            "bad-input",
          ],
          [
            {
              action: "roster-move",
              gameId: g,
              from: offer?.slot,
              to: off,
              expectedRevision: await rosterRevision(g),
            },
            "bad-input",
          ],
        ];
        for (const [body, refused] of attempts)
          expect(await code(op(who, body)), `${name} ${body.action}`).toBe(
            refused,
          );
        // The offer's place and revision with another person: the offer is the server's, so it is stale.
        const apply = await op(who, {
          action: "alert-apply",
          gameId: g,
          alertId: alert?.id,
          slot: offer?.slot,
          personId: off,
          revision: offer?.revision,
        });
        expect(
          "result" in apply ? apply.result : apply,
          name,
        ).not.toMatchObject({ saved: true });
      }
    expect(await written()).toEqual(before);
  });
});
