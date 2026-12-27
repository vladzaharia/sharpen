import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
  SELF,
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
import { pruneWebReceipts } from "../src/core/ledger";
import { originOf } from "../src/hosts";
import { CANONICAL_ORIGIN } from "../src/origin";
import type { Actor } from "../src/settings";
import { applyDisciplineAction } from "../src/team/discipline";
import {
  GAMEDAY_ACTIONS,
  gamedayGame,
  gamedayWake,
  moveGamedayPerson,
  mvpCandidates,
  OP_AGE_MS,
  pruneGamedayOps,
  pruneInteractionReplies,
  REFUSAL_STATUS,
} from "../src/team/gameday";
import { deleteGame, type Who } from "../src/team/games";
import { moveDependents } from "../src/team/league/sync";
import { teamModule } from "../src/team/module";
import { guildId, interaction, userId, workshop } from "./helpers";
import { signedIn, type TestSession } from "./session";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const teamRole = "100000000000000031";
const otherRole = "100000000000000032";
const captainRole = "100000000000000041";
const alternateRole = "100000000000000042";
const managerRole = "100000000000000043";
const operatorRole = "100000000000000044";
const actor = (id: string, name: string, roles: string[]): Actor => ({
  id,
  name,
  roles,
  permissions: "0",
});
const captain = actor("100000000000000201", "Cap", [teamRole, captainRole]);
const alternate = actor("100000000000000202", "Alt", [teamRole, alternateRole]);
const player = actor(userId, "Skater", [teamRole]);
const rival = actor("100000000000000204", "Rival", [otherRole, captainRole]);
const manager = actor("100000000000000205", "Boss", [managerRole]);
const sharpener = actor("100000000000000206", "Sharp", [operatorRole]);
// A manager of another server holds that server's role, which this one does not list.
const elsewhere = actor("100000000000000207", "Away", ["100000000000000099"]);
const PEOPLE: [Actor, string][] = [
  [captain, "cap"],
  [alternate, "alt"],
  [player, "me"],
  [rival, "riv"],
  [manager, "mgr"],
];
const nowSeconds = () => Math.floor(Date.now() / 1000);
const HOUR = 3600;

const inServer = <T>(
  run: (sql: SqlStorage, storage: DurableObjectStorage) => T,
) =>
  runInDurableObject(workshop(), (_, state) =>
    run(state.storage.sql, state.storage),
  );

async function seed(on = true) {
  await workshop().bootstrap(guildId);
  await inServer((sql, storage) => {
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue Team'), ('t2', 'Red Team')",
    );
    for (const [team, role] of [
      ["t1", teamRole],
      ["t2", otherRole],
    ])
      sql.exec(
        "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        team,
        role,
      );
    for (const [who, person] of PEOPLE) {
      sql.exec(
        "INSERT OR IGNORE INTO people (id, name) VALUES (?, ?)",
        person,
        who.name,
      );
      sql.exec(
        "INSERT OR IGNORE INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        who.id,
        person,
        JSON.stringify(who.roles),
      );
    }
    // A sub with no account and no team: never a roll-call or MVP choice.
    sql.exec("INSERT OR IGNORE INTO people (id, name) VALUES ('sub', 'Sub')");
    storage.kv.put("guild-id", guildId);
    const stored = storage.kv.get<object>("settings") ?? {};
    storage.kv.put("settings", {
      ...stored,
      timeZone: "America/Los_Angeles",
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      managerRoleIds: [managerRole],
      operatorRoleId: operatorRole,
      team: {
        quietStart: "22:00",
        quietEnd: "08:00",
      },
    });
    storage.kv.put("modules", { team: { on, at: 0, by: "test" } });
  });
}

let games = 0;
const game = (
  startsAt: number,
  teamId = "t1",
  extra: Record<string, string> = {},
) =>
  inServer((sql) => {
    const id = `g${++games}`;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      id,
      teamId,
      startsAt,
      startsAt + HOUR,
    );
    for (const [column, value] of Object.entries(extra))
      sql.exec(`UPDATE games SET ${column} = ? WHERE id = ?`, value, id);
    return id;
  });

const op = (who: Actor, body: Record<string, unknown>, opId?: string) =>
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
  conflict: { current: Record<string, unknown>; by: string; at: number };
  revision: number;
};
const result = async (outcome: ReturnType<typeof op>) => {
  const value = await outcome;
  if ("error" in value) throw new Error(value.error);
  return value.result as Saved & Conflicted;
};
const refusal = async (outcome: ReturnType<typeof op>) => {
  const value = await outcome;
  return "error" in value ? value.error : "";
};
const mark = (
  gameId: string,
  personId: string,
  status: string | null,
  expectedVersion: number | null,
) => ({
  action: "attendance-mark",
  gameId,
  personId,
  status,
  expectedVersion,
});
const rows = (table: string) =>
  inServer((sql) => sql.exec(`SELECT * FROM ${table}`).toArray());
const revision = (gameId: string) =>
  inServer(
    (sql) =>
      sql
        .exec<{ r: number }>(
          "SELECT gameday_revision r FROM games WHERE id = ?",
          gameId,
        )
        .one().r,
  );

describe("attendance-mark", () => {
  it("sets, conflicts, accepts a stale write of the stored value, and keeps the version across a clear", async () => {
    await seed();
    const g = await game(nowSeconds() - HOUR);
    const first = await result(op(captain, mark(g, "me", "here", null)));
    expect(first).toMatchObject({
      saved: true,
      changed: true,
      current: { status: "here", source: "roll-call", by: "Cap", version: 0 },
    });
    const late = await result(op(alternate, mark(g, "me", "late", 0)));
    expect(late.current).toMatchObject({
      status: "late",
      by: "Alt",
      version: 1,
    });
    // The captain still holds version 0: a different value is a conflict, not a silent overwrite.
    const stale = await result(op(captain, mark(g, "me", "excused", 0)));
    expect(stale.conflict).toMatchObject({
      current: { status: "late", version: 1 },
      by: "Alt",
      at: nowSeconds(),
    });
    // A stale write of the value already stored succeeds without a change.
    const same = await result(op(captain, mark(g, "me", "late", 0)));
    expect(same).toMatchObject({ saved: true, changed: false });
    expect(same.current).toMatchObject({ version: 1 });
    // A first write against a row that exists is stale too.
    expect(
      (await result(op(captain, mark(g, "me", "no_show", null)))).conflict,
    ).toBeDefined();
    const cleared = await result(op(captain, mark(g, "me", null, 1)));
    expect(cleared.current).toMatchObject({ status: null, version: 2 });
    const again = await result(op(alternate, mark(g, "me", null, 1)));
    expect(again).toMatchObject({ saved: true, changed: false });
    const after = await result(op(alternate, mark(g, "me", "here", 2)));
    expect(after.current).toMatchObject({ status: "here", version: 3 });
    expect(await rows("attendance")).toHaveLength(1);
  });

  it("refuses a status, a person or a version it does not know", async () => {
    await seed();
    const g = await game(nowSeconds());
    expect(await refusal(op(captain, mark(g, "me", "present", null)))).toBe(
      "Choose Here, Late, No-show or Excused.",
    );
    expect(await refusal(op(captain, mark(g, "sub", "here", null)))).toBe(
      "That player is not on this team.",
    );
    expect(await refusal(op(captain, mark(g, "riv", "here", null)))).toBe(
      "That player is not on this team.",
    );
    expect(await refusal(op(captain, mark(g, "me", "here", -1)))).toBe(
      "This request is out of date.",
    );
    expect(await refusal(op(captain, mark("nope", "me", "here", null)))).toBe(
      "Captains and Alternates only.",
    );
    expect(
      await refusal(op(captain, { action: "lineup-swap", gameId: g })),
    ).toBe("Unknown action.");
    expect(await rows("attendance")).toEqual([]);
    expect(await rows("gameday_ops")).toEqual([]);
  });

  it("names a sub the game already lists", async () => {
    await seed();
    const g = await game(nowSeconds());
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, set_by, set_at, first_set_at, source) VALUES (?, 'sub', 'in', 'cap', 0, 0, 'web')",
        g,
      ),
    );
    expect(
      (await result(op(captain, mark(g, "sub", "here", null)))).saved,
    ).toBe(true);
  });

  it("logs a mark made after Confirm Attendance on the game", async () => {
    await seed();
    const g = await game(nowSeconds() - HOUR);
    await result(op(captain, { action: "attendance-confirm", gameId: g }));
    await result(op(captain, mark(g, "me", "late", null)));
    expect(
      await inServer((sql) =>
        sql
          .exec(
            "SELECT field, before, after, source FROM game_changes WHERE game_id = ?",
            g,
          )
          .toArray(),
      ),
    ).toEqual([
      { field: "attendance:me", before: null, after: "late", source: "person" },
    ]);
  });
});

describe("attendance-confirm and attendance-all-showed", () => {
  it("confirms once and marks only the unmarked lineup", async () => {
    await seed();
    const g = await game(nowSeconds() - HOUR);
    await inServer((sql) => {
      for (const person of ["me", "alt", "cap"])
        sql.exec(
          "INSERT INTO availability (game_id, person_id, status, set_by, set_at, first_set_at, source) VALUES (?, ?, ?, ?, 0, 0, 'web')",
          g,
          person,
          person === "cap" ? "out" : "in",
          person,
        );
    });
    await result(op(captain, mark(g, "me", "late", null)));
    const all = await result(
      op(alternate, {
        action: "attendance-all-showed",
        gameId: g,
        noShow: ["alt"],
      }),
    );
    expect(all).toMatchObject({
      saved: true,
      changed: true,
      current: {
        marked: 1,
        skipped: [],
        confirmed: { by: "Alt", at: nowSeconds() },
      },
    });
    expect(
      await inServer((sql) =>
        sql
          .exec(
            "SELECT person_id, status, source FROM attendance ORDER BY person_id",
          )
          .toArray(),
      ),
    ).toEqual([
      { person_id: "alt", status: "no_show", source: "confirm" },
      { person_id: "me", status: "late", source: "roll-call" },
    ]);
    vi.setSystemTime(Date.now() + 60_000);
    const confirm = await result(
      op(captain, { action: "attendance-confirm", gameId: g }),
    );
    expect(confirm).toMatchObject({
      changed: false,
      current: { by: "Alt", at: nowSeconds() - 60 },
    });
  });

  it("uses the roster without Scratch once one exists", async () => {
    await seed();
    const g = await game(nowSeconds() - HOUR);
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO rosters (game_id, state, revision, updated_by, updated_at) VALUES (?, 'draft', 1, 'cap', 0)",
        g,
      );
      sql.exec(
        "INSERT INTO roster_slots (game_id, slot, person_id, position, line) VALUES (?, 'L1C', 'me', 'C', 1), (?, 'SC1', 'alt', 'X', 0)",
        g,
        g,
      );
    });
    await result(op(captain, { action: "attendance-all-showed", gameId: g }));
    expect(
      await inServer((sql) =>
        sql.exec("SELECT person_id, status FROM attendance").toArray(),
      ),
    ).toEqual([{ person_id: "me", status: "here" }]);
  });
});

describe("mvp-set", () => {
  it("sets, conflicts and clears by version", async () => {
    await seed();
    const g = await game(nowSeconds() - HOUR);
    const set = (personId: string | null, expectedVersion: number | null) => ({
      action: "mvp-set",
      gameId: g,
      personId,
      expectedVersion,
    });
    expect((await result(op(captain, set("me", null)))).current).toMatchObject({
      personId: "me",
      by: "Cap",
      version: 0,
    });
    expect(
      (await result(op(alternate, set("alt", null)))).conflict,
    ).toMatchObject({
      current: { personId: "me" },
      by: "Cap",
    });
    expect(await result(op(alternate, set("me", null)))).toMatchObject({
      saved: true,
      changed: false,
    });
    expect((await result(op(alternate, set("alt", 0)))).current).toMatchObject({
      personId: "alt",
      version: 1,
    });
    expect((await result(op(captain, set(null, 1)))).current).toMatchObject({
      personId: null,
      version: 2,
    });
    expect(await refusal(op(captain, set("sub", 2)))).toBe(
      "That player is not on this team.",
    );
  });

  it("takes the MVP back once that player is marked as not there", async () => {
    await seed();
    const g = await game(nowSeconds() - HOUR);
    const set = {
      action: "mvp-set",
      gameId: g,
      personId: "me",
      expectedVersion: null,
    };
    await result(op(captain, set));
    await result(op(captain, mark(g, "me", "no_show", null)));
    // Version 1: a device still holding the award is told it changed.
    expect(
      (await result(op(alternate, { ...set, personId: "alt" }))).conflict,
    ).toMatchObject({ current: { personId: null, version: 1 }, by: "Cap" });
  });
});

describe("who may act", () => {
  it("only the team's Captain or Alternate or a manager, never a player or another team", async () => {
    await seed();
    const g = await game(nowSeconds());
    for (const who of [player, rival])
      expect(await refusal(op(who, mark(g, "me", "here", null)))).toBe(
        "Captains and Alternates only.",
      );
    expect(await rows("attendance")).toEqual([]);
    expect(await rows("gameday_ops")).toEqual([]);
  });

  it("reads rank when the op is applied: a Captain demoted after queueing is refused", async () => {
    await seed();
    const g = await game(nowSeconds());
    const queued = crypto.randomUUID();
    const demoted = { ...captain, roles: [teamRole] };
    expect(
      await refusal(op(demoted, mark(g, "me", "here", null), queued)),
    ).toBe("Captains and Alternates only.");
    expect(await rows("attendance")).toEqual([]);
    expect(await rows("gameday_ops")).toEqual([]);
  });
});

describe("opId", () => {
  it("replays to the same stored result and writes once, a conflict included", async () => {
    await seed();
    const g = await game(nowSeconds());
    const id = crypto.randomUUID();
    const first = await op(captain, mark(g, "me", "here", null), id);
    // Duplicate delivery: the same op, even with another body, answers what it answered.
    expect(await op(captain, mark(g, "me", "late", 0), id)).toEqual(first);
    expect(await rows("attendance")).toMatchObject([
      { status: "here", version: 0 },
    ]);
    const conflictId = crypto.randomUUID();
    const conflict = await op(
      alternate,
      mark(g, "me", "late", null),
      conflictId,
    );
    await result(op(captain, mark(g, "me", "excused", 0)));
    expect(
      await op(alternate, mark(g, "me", "late", null), conflictId),
    ).toEqual(conflict);
    // An opId is the caller's own.
    expect(
      (await result(op(alternate, mark(g, "alt", "here", null), id))).current,
    ).toMatchObject({ personId: "alt" });
    expect(await rows("gameday_ops")).toHaveLength(4);
    expect(
      await refusal(op(captain, mark(g, "me", "here", 1), "not-a-uuid")),
    ).toBe("This request is out of date.");
  });

  it("survives a restart between ops", async () => {
    await seed();
    const g = await game(nowSeconds());
    const id = crypto.randomUUID();
    const first = await op(captain, mark(g, "me", "here", null), id);
    await evictDurableObject(workshop());
    expect(await op(captain, mark(g, "me", "here", null), id)).toEqual(first);
    await evictDurableObject(workshop());
    expect(
      (await result(op(captain, mark(g, "me", "late", 0)))).current,
    ).toMatchObject({ status: "late", version: 1 });
  });

  it("two Captains or Alternates at once: one write wins, the other gets its conflict", async () => {
    await seed();
    const g = await game(nowSeconds());
    const [a, b] = await Promise.all([
      result(op(captain, mark(g, "me", "here", null))),
      result(op(alternate, mark(g, "me", "late", null))),
    ]);
    expect([a.saved, b.saved].filter(Boolean)).toHaveLength(1);
    const lost = a.saved ? b : a;
    expect(lost.conflict.current).toMatchObject({ version: 0 });
    expect(await rows("attendance")).toHaveLength(1);
  });

  it("prunes ops after 7 days from the team tick", async () => {
    await seed();
    const g = await game(nowSeconds());
    const id = crypto.randomUUID();
    await op(captain, mark(g, "me", "here", null), id);
    const created = Date.now();
    expect(await inServer((sql) => gamedayWake(sql))).toEqual([
      (Math.floor((created + OP_AGE_MS) / 86400_000) + 1) * 86400_000,
    ]);
    const alarm = async () => {
      await inServer((_, storage) => storage.setAlarm(Date.now()));
      await runDurableObjectAlarm(workshop());
    };
    vi.setSystemTime(created + OP_AGE_MS - 1000);
    await alarm();
    expect(await rows("gameday_ops")).toHaveLength(1);
    vi.setSystemTime(created + OP_AGE_MS + 1000);
    await alarm();
    expect(await rows("gameday_ops")).toEqual([]);
    expect(await inServer((sql) => gamedayWake(sql))).toEqual([]);
    // The mark stays; only its replay record went.
    expect(await rows("attendance")).toHaveLength(1);
  });
});

describe("the game", () => {
  it("shows a Captain a suspended player's issue and the start minimum, and no one else", async () => {
    await seed();
    const g = await game(nowSeconds() + HOUR, "t1", {
      local_date: "2030-02-01",
    });
    await inServer((sql) =>
      sql.exec(
        `INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at)
         VALUES (?, 'me', 'in', 'card', 'me', 0, 0)`,
        g,
      ),
    );
    const asManager: Who = {
      access: { manager: true },
      actorId: "100000000000000300",
      rank: () => null,
    };
    await inServer((sql) =>
      applyDisciplineAction(
        {
          sql,
          who: asManager,
          personId: undefined,
          now: nowSeconds(),
          zone: "America/Los_Angeles",
        },
        { action: "susp-add", teamId: "t1", personId: "me", games: 2 },
      ),
    );
    const read = await workshop().gamedayGame(captain, g, null);
    const snapshot = (
      read as {
        game: {
          startMinimum: number | null;
          now: number;
          people: { id: string; issues: { kind: string; hard: boolean }[] }[];
        };
      }
    ).game;
    expect(snapshot.people.find((p) => p.id === "me")?.issues).toMatchObject([
      { kind: "suspended", hard: true },
    ]);
    expect(read.game).toMatchObject({
      information: { seated: [], out: 1, maybe: 0, waitlist: 0 },
    });
    expect("startMinimum" in snapshot).toBe(true);
    expect(snapshot.now).toBeGreaterThan(0);
    // A player is refused on the game, today and Home reads, and the body names no issue.
    const bodies = [
      await workshop().gamedayGame(player, g, null),
      await workshop().gamedayToday(player),
      await workshop().gamedayHome(player, "t1"),
    ];
    for (const body of bodies) {
      expect(JSON.stringify(body)).not.toMatch(/issues|suspended/);
    }
    expect(bodies[0]).toMatchObject({ code: "not-captain", game: null });
    // Another team's Captain is refused the game.
    expect(await workshop().gamedayGame(rival, g, null)).toMatchObject({
      code: "not-captain",
      game: null,
    });
  });

  it("reads only our scored goals for a final game, in the viewer’s own authorized snapshot", async () => {
    await seed();
    const id = await game(nowSeconds() - 2 * HOUR);
    await inServer((sql) => {
      sql.exec(
        `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, person_id,
          sheet_name, sheet_number, goals, assists, pim, goalie, shots_against, saves, goals_against, source, sheet_hash, fetched_at)
         VALUES ('team', 't1', ?1, 'cap-ref', 't1', 'cap', 'Cap', '7', 1, 0, 2, 0, NULL, NULL, NULL, 'upload', 'h', 0),
                ('team', 't1', ?1, 'alt-ref', 't1', 'alt', 'Alt', '8', 0, 1, 0, 1, 23, 22, 1, 'upload', 'h', 0)`,
        id,
      );
      sql.exec(
        `INSERT INTO game_goals (provider, league_ref, game_ref, seq, league_team_ref, period, clock, scorer_ref, assist1_ref, source)
         VALUES ('team', 't1', ?1, 1, 'opponent', '1', '01:59', 'opp', NULL, 'upload'),
                ('team', 't1', ?1, 2, 't1', 'OT', '03:12', 'cap-ref', 'alt-ref', 'upload')`,
        id,
      );
    });
    const read = (who: Actor) => workshop().gamedayGame(who, id, null);
    expect((await read(captain)).game).not.toHaveProperty("goalRows");
    await inServer((sql) =>
      sql.exec("UPDATE games SET status = 'final' WHERE id = ?", id),
    );
    const goal = {
      period: null,
      overtime: true,
      time: "03:12",
      scorer: "Cap",
      numeral: "7",
      assists: ["Alt"],
      assistNumerals: ["8"],
      scorerId: "cap",
      assistIds: ["alt"],
    };
    for (const who of [captain, alternate, manager]) {
      const snapshot = (await read(who)).game;
      if (who === captain)
        expect(snapshot).toMatchObject({
          myLine: { goalie: false, goals: 1, assists: 0, points: 1, pim: 2 },
        });
      if (who === alternate)
        expect(snapshot).toMatchObject({
          myLine: { goalie: true, saves: 22, goalsAgainst: 1 },
        });
      if (who === manager)
        expect(snapshot).toMatchObject({ myLine: undefined });
      expect(snapshot).toHaveProperty("goalRows", [
        who === captain ? { ...goal, mine: true } : goal,
      ]);
    }
    for (const who of [player, sharpener, rival]) {
      expect(await read(who)).toMatchObject({
        game: null,
        code: "not-captain",
      });
    }
    expect(JSON.stringify(await workshop().gamedayToday(captain))).not.toMatch(
      /goalRows|information/,
    );
    await inServer((sql) =>
      sql.exec("UPDATE games SET status = 'forfeit' WHERE id = ?", id),
    );
    expect((await read(alternate)).game).toHaveProperty("goalRows", [goal]);
  });

  it("counts seated, waiting and held answers separately on a single-game read", async () => {
    await seed();
    const id = await game(nowSeconds() + HOUR);
    await inServer((sql) =>
      sql.exec(
        `INSERT INTO availability (game_id, person_id, status, wait_seq, reconfirm, source, set_by, set_at, first_set_at)
       VALUES (?1, 'cap', 'in', NULL, 0, 'card', 'cap', 0, 0),
              (?1, 'alt', 'in', 1, 0, 'card', 'alt', 0, 0),
              (?1, 'me', 'in', NULL, 1, 'card', 'me', 0, 0)`,
        id,
      ),
    );
    expect(
      (await workshop().gamedayGame(alternate, id, null)).game,
    ).toMatchObject({
      information: {
        seated: ["cap"],
        maybe: 0,
        out: 0,
        noReply: 1,
        waitlist: 1,
      },
    });
  });

  it("refuses an op for a cancelled or postponed game", async () => {
    await seed();
    const cancelled = await game(nowSeconds(), "t1", { status: "cancelled" });
    const postponed = await game(nowSeconds(), "t1", { status: "postponed" });
    expect(
      await refusal(op(captain, mark(cancelled, "me", "here", null))),
    ).toBe("Game cancelled.");
    expect(
      await refusal(
        op(captain, {
          action: "mvp-set",
          gameId: postponed,
          personId: "me",
          expectedVersion: null,
        }),
      ),
    ).toBe("Game postponed.");
    expect(await rows("gameday_ops")).toEqual([]);
  });

  it("applies ops before the season starts and sends nothing", async () => {
    await seed();
    const g = await game(nowSeconds() - HOUR, "t1", {
      provider: "khl",
      league_ref: "l1",
      season_ref: "s-future",
    });
    await result(op(captain, mark(g, "me", "here", null)));
    await result(op(captain, { action: "attendance-all-showed", gameId: g }));
    await result(
      op(captain, {
        action: "mvp-set",
        gameId: g,
        personId: "me",
        expectedVersion: null,
      }),
    );
    expect(await rows("notices")).toEqual([]);
    expect(await rows("ca_alerts")).toEqual([]);
  });

  it("closes room reporting on a Rally poll when the game ends without a schedule edit", async () => {
    await seed();
    const start = nowSeconds() + HOUR;
    const id = await game(start, "t1", { rink: "KCI Smrt" });
    const initial = (await workshop().gamedayGame(captain, id, null)).game;
    if (!initial || "unchanged" in initial) throw new Error("Missing game");
    expect(initial.room).toMatchObject({ label: null, canReport: true });
    vi.setSystemTime((start + HOUR) * 1000);
    const poll = await workshop().gamedayGame(
      captain,
      id,
      initial.revision,
      initial.audience,
    );
    expect(poll.game).toMatchObject({
      id,
      revision: initial.revision,
      room: { canReport: false, revision: "" },
    });
  });

  it("samples the Workshop clock on each Rally read even when the game is unchanged", async () => {
    await seed();
    const start = nowSeconds() + 38 * 60;
    const id = await game(start);
    const initial = await workshop().gamedayGame(captain, id, null);
    expect(initial.game).toMatchObject({ now: start - 38 * 60 });
    const since = initial.game?.revision ?? null;
    for (const at of [start - 30 * 60, start]) {
      vi.setSystemTime(at * 1000);
      const [poll, home, subs] = await Promise.all([
        workshop().gamedayGame(captain, id, since),
        workshop().gamedayHome(alternate, "t1"),
        workshop().gamedaySubs(captain, { team: "t1", game: id }),
      ]);
      expect(poll.game).toEqual({ unchanged: true, revision: since, now: at });
      expect(home.view).toMatchObject({ now: at, today: { id, now: at } });
      expect(subs.view).toMatchObject({ now: at, game: { startsAt: start } });
    }
  });

  it("moves its poll revision on every Game day change, a card answer included", async () => {
    await seed();
    const g = await game(nowSeconds() + HOUR);
    const read = (since: number | null) =>
      workshop().gamedayGame(captain, g, since);
    const start = await revision(g);
    expect(await read(start)).toMatchObject({
      error: null,
      code: null,
      game: { unchanged: true, revision: start },
      viewer: { discordId: captain.id },
    });
    await workshop().handle(
      interaction({
        member: {
          user: { id: userId, username: "Skater" },
          roles: [teamRole],
          permissions: "0",
        },
        type: 3,
        message: { id: "100000000000000050", flags: 64 },
        data: { custom_id: `tm:me:${g}:in` },
      }),
    );
    const answered = await revision(g);
    expect(answered).toBeGreaterThan(start);
    const snapshot = (await read(start)).game as {
      revision: number;
      answers: { personId: string; status: string }[];
    };
    expect(snapshot.revision).toBe(answered);
    expect(snapshot.answers).toMatchObject([{ personId: "me", status: "in" }]);
    const marked = await result(op(captain, mark(g, "me", "here", null)));
    expect(marked.revision).toBeGreaterThan(answered);
    expect(await revision(g)).toBe(marked.revision);
    const mvp = await result(
      op(captain, {
        action: "mvp-set",
        gameId: g,
        personId: "me",
        expectedVersion: null,
      }),
    );
    expect(mvp.revision).toBeGreaterThan(marked.revision);
    await inServer((sql) =>
      sql.exec("UPDATE games SET rink = 'Rink 2' WHERE id = ?", g),
    );
    expect(await revision(g)).toBeGreaterThan(mvp.revision);
    // Adding a rink opens room sharing. Only a poll with the current
    // audience and revision can reuse the snapshot.
    const now = await revision(g);
    const changed = (await read(now)).game;
    if (!changed || "unchanged" in changed)
      throw new Error("Missing room controls");
    expect(changed).toMatchObject({ revision: now, room: { canReport: true } });
    expect(
      await workshop().gamedayGame(captain, g, now, changed.audience),
    ).toMatchObject({ game: { unchanged: true, revision: now } });
    expect(await workshop().gamedayGame(player, g, null)).toEqual({
      error: "Captains and Alternates only.",
      code: "not-captain",
      game: null,
    });
    expect(await workshop().gamedayGame(captain, "nope", null)).toEqual({
      error: "Captains and Alternates only.",
      code: "not-captain",
      game: null,
    });
  });

  it("deletes with its roll call and MVP", async () => {
    await seed();
    const g = await game(nowSeconds() + HOUR);
    await result(op(captain, mark(g, "me", "here", null)));
    await result(
      op(captain, {
        action: "mvp-set",
        gameId: g,
        personId: "me",
        expectedVersion: null,
      }),
    );
    const deleted = await workshop().submitTeam(manager, {
      requestId: crypto.randomUUID(),
      action: "game-delete",
      id: g,
    });
    expect(deleted).toMatchObject({ result: {} });
    expect(await rows("games")).toEqual([]);
    expect(await rows("attendance")).toEqual([]);
    expect(await rows("game_awards")).toEqual([]);
  });
});

describe("today", () => {
  it("lists the current game of each team the caller is Captain or Alternate of, dated in the server's zone", async () => {
    await seed();
    // 2030-01-01 19:00 in Los Angeles is 2030-01-02 03:00 UTC.
    const tonight = await game(Date.UTC(2030, 0, 2, 3) / 1000);
    await game(Date.UTC(2030, 0, 6, 3) / 1000);
    const red = await game(Date.UTC(2030, 0, 3, 3) / 1000, "t2");
    await game(nowSeconds() + HOUR, "t1", { status: "cancelled" });
    const today = async (who: Actor) =>
      (await workshop().gamedayToday(who)).view;
    const mine = await today(captain);
    expect(mine?.date).toBe("2030-01-01");
    expect(mine?.canPlanTrips).toBe(true);
    expect(mine?.rules).toBe(false);
    expect((await today(alternate))?.canPlanTrips).toBe(true);
    expect(mine?.games.map((g) => [g.id, g.date])).toEqual([
      [tonight, "2030-01-01"],
    ]);
    expect(JSON.stringify(mine)).not.toContain("Red Team");
    expect((await today(rival))?.games.map((g) => g.id)).toEqual([red]);
    expect(await today(player)).toBeNull();
    // A manager may open any team to read it, but is Captain of none: no games of their own.
    const managed = await today(manager);
    expect(managed?.canPlanTrips).toBe(false);
    expect(managed?.games).toEqual([]);
    expect(managed?.teams.map((t) => t.id)).toEqual(["t1", "t2"]);
    // A game that started within 18 hours with roll call open stays current.
    vi.setSystemTime(Date.UTC(2030, 0, 2, 5));
    expect((await today(alternate))?.games.map((g) => g.id)).toEqual([tonight]);
    await result(
      op(alternate, { action: "attendance-confirm", gameId: tonight }),
    );
    await result(
      op(alternate, {
        action: "mvp-set",
        gameId: tonight,
        personId: "me",
        expectedVersion: null,
      }),
    );
    expect((await today(alternate))?.games.map((g) => g.id)).not.toContain(
      tonight,
    );
  });
});

describe("a manager opens a team's Game Day", () => {
  it("reads any team, and a Sharpener, a player and another server's manager read none", async () => {
    await seed();
    const home = (who: Actor, team: string) =>
      workshop().gamedayHome(who, team);
    expect((await home(manager, "t2")).view).toMatchObject({
      team: { id: "t2" },
    });
    for (const who of [sharpener, player, elsewhere]) {
      expect((await home(who, "t2")).view).toBeNull();
      expect((await workshop().gamedayToday(who)).view).toBeNull();
    }
  });
});

describe("/api/gameday", () => {
  let session: TestSession;
  beforeEach(async () => {
    session = await signedIn({ id: userId, name: "Skater" });
  });
  const mockDiscord = (roles: string[]) =>
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith(`/members/${captain.id}`))
        return Response.json({
          roles: captain.roles,
          user: { username: captain.name },
        });
      if (url.endsWith(`/members/${userId}`))
        return Response.json({ roles, user: { username: "Skater" } });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, name: "everyone", permissions: "0" },
        ]);
      if (url.endsWith(`/guilds/${guildId}`))
        return Response.json({ owner_id: "100000000000000099" });
      throw new Error("Unexpected network request");
    });
  const call = async (
    path: string,
    body?: Record<string, unknown>,
    origin = "https://sharpen.example",
    token = session.csrf,
  ) => {
    const join = path.includes("?") ? "&" : "?";
    return SELF.fetch(`${origin}${path}${join}guild=${guildId}`, {
      method: body ? "POST" : "GET",
      headers: {
        Cookie: session.cookie,
        Origin: origin,
        "Content-Type": "application/json",
        "X-CSRF-Token": token,
      },
      body: body && JSON.stringify(body),
    });
  };

  it("shares a Stride room with another signed-in teammate on Rally and takes their correction back", async () => {
    mockDiscord([teamRole]);
    await seed();
    const id = await game(nowSeconds() + HOUR, "t1", { rink: "KCI Smrt" });
    const stride = originOf(CANONICAL_ORIGIN, "player");
    const rally = originOf(CANONICAL_ORIGIN, "gameday");
    const path = "/api/player/action";
    type View = { csrf: string; room: { revision: string } };
    const read = async () => {
      const res = await call(`/api/player/games/${id}`, undefined, stride);
      expect(res.status).toBe(200);
      expect(res.headers.get("Cache-Control")).toContain("no-store");
      return (await res.json()) as View;
    };
    const report = (room: string, revision: string) => ({
      action: "report-room",
      gameId: id,
      requestId: crypto.randomUUID(),
      room,
      revision,
    });
    const body = report("8", (await read()).room.revision);
    expect((await call(path, body, stride, "stale")).status).toBe(403);
    expect(await (await call(path, body, stride)).json()).toMatchObject({
      room: { label: "8", source: "team", reportedBy: "Skater" },
    });

    const peer = await signedIn({ id: captain.id, name: captain.name });
    const headers = { Cookie: peer.cookie, Origin: rally };
    const res = await SELF.fetch(
      `${rally}/api/gameday/game?id=${id}&guild=${guildId}`,
      { headers },
    );
    expect(res.status).toBe(200);
    const other = (await res.json()) as View;
    expect(other).toMatchObject({ room: { label: "8", reportedBy: "Skater" } });
    const corrected = await SELF.fetch(`${rally}${path}?guild=${guildId}`, {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": "application/json",
        "X-CSRF-Token": other.csrf,
      },
      body: JSON.stringify(report("11", other.room.revision)),
    });
    expect(corrected.status).toBe(200);
    const expected = {
      room: { label: "11", source: "team", reportedBy: "Cap" },
    };
    expect(await corrected.json()).toMatchObject(expected);
    expect(await read()).toMatchObject(expected);
    expect(await (await call(path, body, stride)).json()).toMatchObject(
      expected,
    );
  });

  it("dismisses only for the signed-in account on either host and rechecks live access on replay", async () => {
    mockDiscord([teamRole, captainRole]);
    await seed();
    const gameId = await game(nowSeconds() + HOUR);
    const announcementId = crypto.randomUUID();
    const target = { team: "t1", gameId };
    await workshop().gamedayEventAction(captain, {
      ...target,
      action: "announcement-add",
      requestId: announcementId,
      text: "Side door",
    });
    const path = "/api/announcements/dismiss";
    const body = {
      ...target,
      announcementId,
      expectedVersion: 1,
      actorId: captain.id,
      personId: "cap",
    };
    const stride = originOf(CANONICAL_ORIGIN, "player");
    const rally = originOf(CANONICAL_ORIGIN, "gameday");
    expect(
      (
        await SELF.fetch(`${stride}${path}?guild=${guildId}`, {
          method: "POST",
        })
      ).status,
    ).toBe(401);
    expect((await call(path, body, stride, "another-session")).status).toBe(
      403,
    );
    expect(await rows("announcement_dismissals")).toEqual([]);
    for (const host of [stride, rally])
      expect(await (await call(path, body, host)).json()).toEqual({
        dismissed: true,
      });
    expect(await rows("announcement_dismissals")).toEqual([
      { announcement_id: announcementId, discord_id: userId, version: 1 },
    ]);
    mockDiscord([]);
    expect(await (await call(path, body, rally)).json()).toEqual({
      dismissed: false,
    });
  });

  it("returns the shared refusal while Teams is off and leaves sharpening alone", async () => {
    vi.setSystemTime(Date.now() + 61_000);
    mockDiscord([teamRole, captainRole]);
    await seed(false);
    const g = await game(nowSeconds() + HOUR);
    for (const response of [
      await call("/api/gameday/today"),
      await call(`/api/gameday/game?id=${g}`),
      await call("/api/gameday/action", {
        opId: crypto.randomUUID(),
        ...mark(g, "me", "here", null),
      }),
    ]) {
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({
        error: "Teams are off.",
        code: "teams-off",
      });
    }
    expect(await rows("attendance")).toEqual([]);
    const profile = await call("/api/profile");
    expect(profile.status).toBe(200);
  });

  it("serves today, the game and its ops to the team's Captain", async () => {
    vi.setSystemTime(Date.now() + 61_000);
    mockDiscord([teamRole, captainRole]);
    await seed();
    await inServer((sql) => {
      sql.exec("DELETE FROM profiles WHERE discord_id = ?", captain.id);
      sql.exec(
        "UPDATE profiles SET person_id = 'cap' WHERE discord_id = ?",
        userId,
      );
    });
    const g = await game(nowSeconds() + HOUR);
    const today = (await (await call("/api/gameday/today")).json()) as {
      games: { id: string; revision: number }[];
      timeZone: string;
      date: string;
    };
    expect(today).toMatchObject({
      timeZone: "America/Los_Angeles",
      date: "2030-01-01",
    });
    expect(today.games.map((x) => x.id)).toEqual([g]);
    const saved = (await (
      await call("/api/gameday/action", {
        opId: crypto.randomUUID(),
        ...mark(g, "alt", "here", null),
      })
    ).json()) as { saved: boolean; revision: number };
    expect(saved).toMatchObject({ saved: true });
    expect(
      await (
        await call(`/api/gameday/game?id=${g}&since=${saved.revision}`)
      ).json(),
    ).toMatchObject({ unchanged: true, revision: saved.revision });
    const full = (await (
      await call(`/api/gameday/game?id=${g}&since=0`)
    ).json()) as {
      attendance: { personId: string }[];
    };
    expect(full.attendance).toMatchObject([{ personId: "alt", by: "Cap" }]);
    // A game that does not exist and another team's game answer alike: same status, same body.
    const theirs = await game(nowSeconds(), "t2");
    const unseen = await call("/api/gameday/game?id=nope");
    const other = await call(`/api/gameday/game?id=${theirs}`);
    expect(unseen.status).toBe(403);
    expect(other.status).toBe(403);
    expect(await unseen.json()).toEqual(await other.json());
  });

  it("adds the viewer, who recorded each mark, the logos and the card link", async () => {
    vi.setSystemTime(Date.now() + 61_000);
    mockDiscord([teamRole, captainRole]);
    await seed();
    await inServer((sql) => {
      sql.exec("DELETE FROM profiles WHERE discord_id = ?", captain.id);
      sql.exec(
        "UPDATE profiles SET person_id = 'cap' WHERE discord_id = ?",
        userId,
      );
    });
    const g = await game(nowSeconds() + HOUR);
    const viewer = { discordId: userId, personId: "cap" };
    const today = (await (await call("/api/gameday/today")).json()) as {
      viewer: unknown;
    };
    expect(today.viewer).toEqual(viewer);
    await call("/api/gameday/action", {
      opId: crypto.randomUUID(),
      ...mark(g, "alt", "here", null),
    });
    await call("/api/gameday/action", {
      opId: crypto.randomUUID(),
      action: "attendance-confirm",
      gameId: g,
    });
    await call("/api/gameday/action", {
      opId: crypto.randomUUID(),
      action: "mvp-set",
      gameId: g,
      personId: "alt",
      expectedVersion: null,
    });
    type Full = {
      revision: number;
      viewer: unknown;
      attendance: { byId: string }[];
      rollCall: { byId: string | null };
      mvp: { byId: string };
      team: { logo: string | null };
      opponentLogo: string | null;
      cardUrl: string | null;
    };
    const read = async () =>
      (await (await call(`/api/gameday/game?id=${g}`)).json()) as Full;
    const full = await read();
    expect(full.viewer).toEqual(viewer);
    expect(full.attendance.map((row) => row.byId)).toEqual([userId]);
    expect(full.rollCall.byId).toBe(userId);
    expect(full.mvp.byId).toBe(userId);
    expect(full).toMatchObject({ opponentLogo: null, cardUrl: null });
    const unchanged = await (
      await call(`/api/gameday/game?id=${g}&since=${full.revision}`)
    ).json();
    expect(unchanged).toMatchObject({ unchanged: true, viewer });
    const teamId = await inServer(
      (sql) =>
        sql
          .exec<{ team_id: string }>(
            "SELECT team_id FROM games WHERE id = ?",
            g,
          )
          .one().team_id,
    );
    await inServer((sql) => {
      sql.exec(
        "UPDATE teams SET logo_emoji_id = '100000000000000777' WHERE id = ?",
        teamId,
      );
      sql.exec(
        "INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt) VALUES (?, 'card', 'c1', 'm1', 0, 0, 0)",
        `game:${g}:card`,
      );
    });
    const linked = await read();
    expect(linked.team.logo).toBe("/team-logos/100000000000000777.png");
    const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    outbound.mockImplementation(async () => new Response(png));
    const served = await SELF.fetch(
      `https://sharpen.example${linked.team.logo}`,
    );
    expect(served.status).toBe(200);
    expect(served.headers.get("Content-Type")).toBe("image/png");
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(png);
    expect(linked.cardUrl).toBe(
      `https://discord.com/channels/${guildId}/c1/m1`,
    );
  });

  it("refuses a player", async () => {
    vi.setSystemTime(Date.now() + 61_000);
    mockDiscord([teamRole]);
    await seed();
    const g = await game(nowSeconds() + HOUR);
    expect((await call("/api/gameday/today")).status).toBe(403);
    expect((await call(`/api/gameday/game?id=${g}`)).status).toBe(403);
    const action = await call("/api/gameday/action", {
      opId: crypto.randomUUID(),
      ...mark(g, "me", "here", null),
    });
    expect(action.status).toBe(403);
    expect(await action.json()).toEqual({
      error: "Captains and Alternates only.",
      code: "not-captain",
    });
  });
});

const refused = async (outcome: ReturnType<typeof op>) => {
  const value = await outcome;
  if (!("error" in value)) throw new Error("expected a refusal");
  return value as { error: string; code: string };
};

describe("a game that is gone", () => {
  const boss: Who = {
    access: { manager: true },
    actorId: "mgr",
    rank: () => null,
  };
  const remove = (id: string) => inServer((sql) => deleteGame(sql, boss, id));
  const absorb = (from: string, to: string) =>
    inServer((sql) => {
      moveDependents(sql, from, to);
      sql.exec("DELETE FROM games WHERE id = ?", from);
    });
  const read = (who: Actor, id: string) =>
    workshop().gamedayGame(who, id, null);
  const GONE = { error: "Game not found.", code: "unknown-game" };
  const UNSEEN = {
    error: "Captains and Alternates only.",
    code: "not-captain",
  };

  it("is unknown to those who may open its team, or the game it was merged into", async () => {
    await seed();
    const [deleted, merged, stands, chained, last] = [
      await game(nowSeconds()),
      await game(nowSeconds()),
      await game(nowSeconds()),
      await game(nowSeconds()),
      await game(nowSeconds()),
    ];
    await remove(deleted);
    await absorb(merged, stands);
    await absorb(chained, last);
    await remove(last);
    for (const who of [captain, alternate, manager]) {
      for (const id of [deleted, chained, last])
        expect(await read(who, id)).toEqual({ ...GONE, game: null });
      const { game: followed } = await read(who, merged);
      expect(followed).toMatchObject({ id: stands, teamId: "t1" });
      // What a device holds of the absorbed game says nothing about this one, though the numbers agree.
      const { revision, audience } = followed as unknown as {
        revision: number;
        audience: string;
      };
      const since = (id: string) =>
        workshop().gamedayGame(who, id, revision, audience);
      expect((await since(stands)).game).toHaveProperty("unchanged");
      expect((await since(merged)).game).toHaveProperty("id", stands);
      for (const body of [
        mark(deleted, "me", "here", null),
        mark(chained, "me", "here", null),
        { action: "game-nudge", gameId: deleted },
        { action: "lineup-method", gameId: deleted, method: "rotation" },
      ])
        expect(await refused(op(who, body))).toEqual(GONE);
    }
  });

  it("answers everybody else as an id that names nothing does", async () => {
    await seed();
    const [deleted, merged, stands] = [
      await game(nowSeconds()),
      await game(nowSeconds()),
      await game(nowSeconds()),
    ];
    await remove(deleted);
    await absorb(merged, stands);
    for (const who of [rival, player, sharpener, elsewhere])
      for (const id of [deleted, merged, stands, "nope"]) {
        expect(await read(who, id)).toEqual({ ...UNSEEN, game: null });
        expect(await refused(op(who, mark(id, "me", "here", null)))).toEqual(
          UNSEEN,
        );
      }
    expect(await read(captain, "nope")).toEqual({ ...UNSEEN, game: null });
  });

  it("is an id that names nothing once its seat or its week is over", async () => {
    await seed();
    const deleted = await game(nowSeconds());
    await remove(deleted);
    const former = { ...captain, roles: [teamRole] };
    expect(await read(former, deleted)).toEqual({ ...UNSEEN, game: null });
    await inServer((sql) =>
      pruneGamedayOps(sql, Date.now() + OP_AGE_MS + 1000),
    );
    expect(await read(captain, deleted)).toEqual({ ...UNSEEN, game: null });
  });
});
const lineup = (g: string, ...people: string[]) =>
  inServer((sql) => {
    for (const person of people)
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, set_by, set_at, first_set_at, source) VALUES (?, ?, 'in', ?, 0, 0, 'web')",
        g,
        person,
        person,
      );
  });
const allShowed = (gameId: string, noShow?: unknown) => ({
  action: "attendance-all-showed",
  gameId,
  noShow,
});

describe("refusal codes", () => {
  it("names every refusal with a stable code and a sentence for a person", async () => {
    await seed();
    const g = await game(nowSeconds());
    const cancelled = await game(nowSeconds(), "t1", { status: "cancelled" });
    const postponed = await game(nowSeconds(), "t1", { status: "postponed" });
    const archived = await game(nowSeconds(), "t1");
    await inServer((sql) =>
      sql.exec("UPDATE games SET archived_at = 1 WHERE id = ?", archived),
    );
    const far = await game(nowSeconds() + 3 * 86400);
    const codes = async (body: Record<string, unknown>, who = captain) =>
      (await refused(op(who, body))).code;
    expect(await codes(mark(g, "me", "here", null), player)).toBe(
      "not-captain",
    );
    expect(await codes(mark("nope", "me", "here", null))).toBe("not-captain");
    expect(await codes({ action: "attendance-confirm" })).toBe("not-captain");
    for (const closed of [cancelled, postponed, archived, far])
      expect(await codes(mark(closed, "me", "here", null))).toBe("game-closed");
    expect(await codes({ action: "lineup-swap", gameId: g })).toBe(
      "unknown-action",
    );
    expect(await codes(mark(g, "me", "present", null))).toBe("bad-input");
    expect(await codes(mark(g, "me", "here", -1))).toBe("bad-input");
    expect(await codes(allShowed(g, "cap"))).toBe("bad-input");
    expect(await codes(mark(g, "sub", "here", null))).toBe("not-on-roster");
    expect(await codes(mark(g, "riv", "here", null))).toBe("not-on-roster");
    for (const opId of ["not-a-uuid", "-".repeat(36), "x".repeat(36)])
      expect(
        (
          await refused(
            workshop().submitGameday(captain, {
              opId,
              ...mark(g, "me", "here", null),
            }),
          )
        ).code,
      ).toBe("bad-input");
    for (const sentence of [
      await refused(op(captain, mark(g, "me", "present", null))),
      await refused(op(captain, mark(g, "me", "here", -1))),
      await refused(op(captain, { action: "x", gameId: g })),
    ])
      expect(sentence.error).not.toMatch(
        /expectedVersion|personId|gameId|noShow|opId|deviceAt/,
      );
    expect(await rows("gameday_ops")).toEqual([]);
  });

  it("answers a game id that names no game and one of a team the caller may not open with the same refusal, on every read and action", async () => {
    await seed();
    const mine = await game(nowSeconds());
    const theirs = await game(nowSeconds(), "t2");
    const archived = await game(nowSeconds(), "t2");
    await inServer((sql) =>
      sql.exec("UPDATE games SET archived_at = 1 WHERE id = ?", archived),
    );
    const refusedBody = {
      error: "Captains and Alternates only.",
      code: "not-captain",
    };
    // The caller is Captain of t1 only: t2's game, an archived t2 game and an id that names nothing look alike.
    for (const id of ["nope", theirs, archived, ""]) {
      expect(await workshop().gamedayGame(captain, id, null)).toEqual({
        ...refusedBody,
        game: null,
      });
      for (const action of GAMEDAY_ACTIONS.filter((a) => a !== "game-add"))
        expect(
          await op(captain, { action, gameId: id, personId: "me" }),
          `${action} ${id}`,
        ).toEqual(refusedBody);
    }
    // A player with no seat gets the same for a game of their own team.
    expect(await workshop().gamedayGame(player, mine, null)).toEqual({
      ...refusedBody,
      game: null,
    });
    expect(await workshop().gamedayGame(player, "nope", null)).toEqual({
      ...refusedBody,
      game: null,
    });
    // The same status for both over HTTP's code table.
    expect(REFUSAL_STATUS[refusedBody.code as "not-captain"]).toBe(403);
  });

  it("refuses with teams-off while Teams is off", async () => {
    await seed(false);
    const g = await game(nowSeconds());
    expect(await refused(op(captain, mark(g, "me", "here", null)))).toEqual({
      error: "Teams are off.",
      code: "teams-off",
    });
  });

  it("keeps a refused op retryable: promoted, the same opId applies; a saved op replays after rank loss", async () => {
    await seed();
    const g = await game(nowSeconds());
    const id = crypto.randomUUID();
    const demoted = { ...captain, roles: [teamRole] };
    expect(
      (await refused(op(demoted, mark(g, "me", "here", null), id))).code,
    ).toBe("not-captain");
    const applied = await op(captain, mark(g, "me", "here", null), id);
    expect(applied).toMatchObject({ result: { saved: true, changed: true } });
    expect(await op(demoted, mark(g, "me", "here", null), id)).toEqual(applied);
    expect(await rows("attendance")).toHaveLength(1);
  });

  it("answers over HTTP with the status of the code; a conflict stays a 200", async () => {
    vi.setSystemTime(Date.now() + 61_000);
    const session = await signedIn({ id: userId, name: "Skater" });
    const roleList = [teamRole, captainRole];
    let roles = roleList;
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith(`/members/${userId}`))
        return Response.json({ roles, user: { username: "Skater" } });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, name: "everyone", permissions: "0" },
        ]);
      if (url.endsWith(`/guilds/${guildId}`))
        return Response.json({ owner_id: "100000000000000099" });
      throw new Error("Unexpected network request");
    });
    const call = async (
      path: string,
      body?: Record<string, unknown>,
      token = session.csrf,
    ) => {
      return SELF.fetch(`https://sharpen.example${path}&guild=${guildId}`, {
        method: body ? "POST" : "GET",
        headers: {
          Cookie: session.cookie,
          Origin: "https://sharpen.example",
          "Content-Type": "application/json",
          "X-CSRF-Token": token,
        },
        body: body && JSON.stringify(body),
      });
    };
    await seed();
    await inServer((sql) => {
      sql.exec("DELETE FROM profiles WHERE discord_id = ?", captain.id);
      sql.exec(
        "UPDATE profiles SET person_id = 'cap' WHERE discord_id = ?",
        userId,
      );
    });
    const g = await game(nowSeconds());
    const post = (body: Record<string, unknown>) =>
      call("/api/gameday/action?x=1", { opId: crypto.randomUUID(), ...body });
    const closed = await game(nowSeconds(), "t1", { status: "cancelled" });
    const cases: [Record<string, unknown>, number, string][] = [
      [mark("nope", "alt", "here", null), 403, "not-captain"],
      [mark(closed, "alt", "here", null), 409, "game-closed"],
      [{ action: "nope", gameId: g }, 400, "unknown-action"],
      [mark(g, "alt", "bad", null), 400, "bad-input"],
      [mark(g, "sub", "here", null), 409, "not-on-roster"],
    ];
    for (const [body, status, code] of cases) {
      const response = await post(body);
      expect(response.status).toBe(status);
      expect(await response.json()).toMatchObject({ code });
    }
    expect((await post(mark(g, "alt", "here", null))).status).toBe(200);
    await inServer((sql) =>
      sql.exec("UPDATE attendance SET version = 5 WHERE game_id = ?", g),
    );
    const conflict = await post(mark(g, "alt", "late", 0));
    expect(conflict.status).toBe(200);
    expect(await conflict.json()).toMatchObject({ conflict: { by: "Cap" } });
    // A rival Captain reads nothing; a manager reads and acts, the stale version a conflict as for a Captain.
    roles = [otherRole, captainRole];
    vi.setSystemTime(Date.now() + 61_000);
    expect((await call(`/api/gameday/game?id=${g}`)).status).toBe(403);
    roles = [managerRole];
    vi.setSystemTime(Date.now() + 61_000);
    expect((await call(`/api/gameday/game?id=${g}`)).status).toBe(200);
    const managed = await post(mark(g, "alt", "late", 0));
    expect(managed.status).toBe(200);
    expect(await managed.json()).toMatchObject({ conflict: { by: "Cap" } });
    roles = roleList;
    vi.setSystemTime(Date.now() + 61_000);
    const before = await rows("attendance");
    const stale = await call(
      "/api/gameday/action?x=1",
      { opId: crypto.randomUUID(), ...mark(g, "alt", "here", null) },
      "old-token",
    );
    expect(stale.status).toBe(403);
    expect(await stale.json()).toMatchObject({ code: "stale-page" });
    expect(await rows("attendance")).toEqual(before);
    expect(await rows("gameday_ops")).toHaveLength(3);
  });
});

describe("deviceAt", () => {
  it("is epoch milliseconds, kept only within 48 hours before and 5 minutes after, and decides nothing", async () => {
    await seed();
    const g = await game(nowSeconds());
    const at = (personId: string, deviceAt: unknown) =>
      result(op(captain, { ...mark(g, personId, "here", null), deviceAt }));
    const now = Date.now();
    const kept = await at("me", now - 3600_000);
    expect(kept.current).toMatchObject({ deviceAt: now - 3600_000 });
    expect((await at("alt", now - 49 * 3600_000)).current).toMatchObject({
      deviceAt: null,
    });
    expect((await at("cap", now + 6 * 60_000)).current).toMatchObject({
      deviceAt: null,
    });
    await result(op(captain, mark(g, "sub", "here", null))).catch(() => {});
    for (const bad of [Math.floor(now / 1000), 0, -5, now - 1.5, "1", NaN])
      expect(
        (
          await result(
            op(captain, { ...mark(g, "me", "late", 0), deviceAt: bad }),
          )
        ).saved,
      ).toBe(true);
    const row = (await rows("attendance")).find((r) => r.person_id === "me");
    expect(row).toMatchObject({ status: "late", device_at: null });
    expect(await rows("attendance")).toHaveLength(3);
  });
});

describe("attendance-all-showed", () => {
  it("applies to the lineup, reports skipped ids and returns per-row versions", async () => {
    await seed();
    const g = await game(nowSeconds() - HOUR);
    await lineup(g, "me", "alt", "cap");
    await result(op(captain, mark(g, "cap", "late", null)));
    const all = await result(
      op(captain, allShowed(g, ["alt", "riv", "sub", "gone", "alt"])),
    );
    expect(all.current).toMatchObject({
      marked: 2,
      skipped: ["riv", "sub", "gone"],
      rows: [
        { personId: "alt", status: "no_show", version: 0 },
        { personId: "cap", status: "late", version: 0 },
        { personId: "me", status: "here", version: 0 },
      ],
    });
    // The version a queued correction carries is the one all-showed returned.
    const fixed = await result(op(captain, mark(g, "me", "late", 0)));
    expect(fixed.current).toMatchObject({ status: "late", version: 1 });
  });

  it("replays, caps noShow at 100 and refuses a non-array", async () => {
    await seed();
    const g = await game(nowSeconds() - HOUR);
    await lineup(g, "me");
    const id = crypto.randomUUID();
    const first = await op(captain, allShowed(g), id);
    expect(await op(captain, allShowed(g, ["me"]), id)).toEqual(first);
    expect(await rows("attendance")).toHaveLength(1);
    const ids = Array.from({ length: 101 }, (_, i) => `p${i}`);
    expect((await refused(op(captain, allShowed(g, ids)))).code).toBe(
      "bad-input",
    );
    expect((await refused(op(captain, allShowed(g, { a: 1 })))).code).toBe(
      "bad-input",
    );
    expect(
      (await result(op(captain, allShowed(g, ids.slice(0, 100))))).saved,
    ).toBe(true);
  });
});

describe("ledger wake", () => {
  const DAY = 86400_000;
  const addOp = (id: string, createdAt: number) =>
    inServer((sql) =>
      sql.exec(
        "INSERT INTO gameday_ops (id, result, created_at) VALUES (?, '{}', ?)",
        id,
        createdAt,
      ),
    );
  it("is one time that never moves earlier as ops are added and cannot loop", async () => {
    await seed();
    const start = Date.now();
    await addOp("a", start);
    const first = await inServer((sql) => gamedayWake(sql));
    expect(first).toHaveLength(1);
    expect(first[0]).toBeGreaterThan(start + OP_AGE_MS);
    expect(first[0]).toBeLessThanOrEqual(start + OP_AGE_MS + DAY);
    for (let i = 1; i <= 40; i += 1) {
      await addOp(`b${i}`, start + i * 60_000);
      expect(await inServer((sql) => gamedayWake(sql))).toEqual(first);
    }
    // After the wake, one prune statement leaves the next wake in the future.
    const prunedAt = first[0] as number;
    await inServer((sql) => pruneGamedayOps(sql, prunedAt));
    const next = await inServer((sql) => gamedayWake(sql));
    expect(next.every((time) => time > prunedAt)).toBe(true);
    expect(next.length).toBeLessThanOrEqual(1);
  });
});

describe("kept Discord replies", () => {
  it("go once their interaction is seven days old, and no other receipt does", async () => {
    await seed();
    const at = Date.parse("2027-01-12T00:00:00Z");
    const id = (ms: number) => `tm-int:${BigInt(ms - 1420070400000) << 22n}`;
    const kept = await inServer((sql) => {
      for (const key of [id(at - OP_AGE_MS - 1000), id(at - 1000), "team:u:r"])
        sql.exec("INSERT INTO mutations VALUES (?, '{}')", key);
      pruneInteractionReplies(sql, at);
      return sql
        .exec<{ id: string }>("SELECT id FROM mutations ORDER BY id")
        .toArray()
        .map((row) => row.id);
    });
    expect(kept).toEqual(["team:u:r", id(at - 1000)].sort());
  });
});

describe("kept web receipts", () => {
  it("go seven days after they are first seen, and Discord's are left alone", async () => {
    await seed();
    const at = Date.parse("2027-01-12T00:00:00Z");
    const passes = await inServer((sql, storage) => {
      const ids = () =>
        sql
          .exec<{ id: string }>("SELECT id FROM mutations ORDER BY id")
          .toArray()
          .map((row) => row.id);
      for (const key of ["team:u:r", "tm-int:1", "sp-int:1"])
        sql.exec("INSERT INTO mutations VALUES (?, '{}')", key);
      pruneWebReceipts(storage, at);
      sql.exec("INSERT INTO mutations VALUES ('profile:u:r', '{}')");
      pruneWebReceipts(storage, at + 3 * 86_400_000);
      const early = ids();
      pruneWebReceipts(storage, at + OP_AGE_MS + 1);
      return [early, ids()];
    });
    expect(passes).toEqual([
      ["profile:u:r", "sp-int:1", "team:u:r", "tm-int:1"],
      ["profile:u:r", "sp-int:1", "tm-int:1"],
    ]);
  });
});

describe("the pass over kept web receipts", () => {
  it("runs at most once an hour", async () => {
    await seed();
    const at = Date.parse("2027-01-12T00:00:00Z");
    const seen = await inServer((sql, storage) => {
      const count = () =>
        sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM mutation_ages").one()
          .n;
      pruneWebReceipts(storage, at);
      const before = count();
      sql.exec("INSERT INTO mutations VALUES ('team:u:r', '{}')");
      pruneWebReceipts(storage, at + 59 * 60_000);
      const within = count();
      pruneWebReceipts(storage, at + 60 * 60_000);
      return [within - before, count() - before];
    });
    expect(seen).toEqual([0, 1]);
  });
});

describe("a game that merged away", () => {
  const attend = (
    sql: SqlStorage,
    g: string,
    p: string,
    status: string | null,
    version: number,
  ) =>
    sql.exec(
      "INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at, version) VALUES (?, ?, ?, 'roll-call', 'cap', 0, ?)",
      g,
      p,
      status,
      version,
    );
  const award = (
    sql: SqlStorage,
    g: string,
    p: string | null,
    version: number,
  ) =>
    sql.exec(
      "INSERT INTO game_awards (game_id, award, person_id, set_by, set_at, version) VALUES (?, 'mvp', ?, 'cap', 0, ?)",
      g,
      p,
      version,
    );

  it("keeps a real mark over a cleared one whichever side it is on, then the higher version", async () => {
    await seed();
    const manual = await game(nowSeconds());
    const league = await game(nowSeconds());
    await inServer((sql) => {
      attend(sql, manual, "me", null, 3);
      attend(sql, league, "me", "here", 0);
      attend(sql, manual, "alt", "late", 0);
      attend(sql, league, "alt", null, 4);
      attend(sql, manual, "cap", "late", 1);
      attend(sql, league, "cap", "excused", 2);
      attend(sql, manual, "sub", "here", 0);
      attend(sql, league, "sub", "late", 0);
      award(sql, manual, null, 2);
      moveDependents(sql, league, manual);
      sql.exec("DELETE FROM games WHERE id = ?", league);
    });
    expect(
      await inServer((sql) =>
        sql
          .exec(
            "SELECT person_id, status, version FROM attendance WHERE game_id = ? ORDER BY person_id",
            manual,
          )
          .toArray(),
      ),
    ).toEqual([
      { person_id: "alt", status: "late", version: 0 },
      { person_id: "cap", status: "excused", version: 2 },
      { person_id: "me", status: "here", version: 0 },
      { person_id: "sub", status: "here", version: 0 },
    ]);
  });

  it("keeps a real MVP over a cleared one", async () => {
    await seed();
    const manual = await game(nowSeconds());
    const league = await game(nowSeconds());
    await inServer((sql) => {
      award(sql, manual, null, 1);
      award(sql, league, "me", 0);
      moveDependents(sql, league, manual);
      sql.exec("DELETE FROM games WHERE id = ?", league);
    });
    expect(
      await inServer((sql) =>
        sql.exec("SELECT game_id, person_id FROM game_awards").toArray(),
      ),
    ).toEqual([{ game_id: manual, person_id: "me" }]);
  });

  it("answers ops still queued for the absorbed game against the survivor", async () => {
    await seed();
    const manual = await game(nowSeconds());
    const league = await game(nowSeconds());
    await inServer((sql) => {
      moveDependents(sql, league, manual);
      sql.exec("DELETE FROM games WHERE id = ?", league);
    });
    const moved = await result(op(captain, mark(league, "me", "here", null)));
    expect(moved.saved).toBe(true);
    expect((await rows("attendance"))[0]).toMatchObject({
      game_id: manual,
      person_id: "me",
    });
    // Chains follow, and the redirect goes with the 7-day prune.
    const third = await game(nowSeconds());
    await inServer((sql) => {
      moveDependents(sql, manual, third);
      sql.exec("DELETE FROM attendance WHERE game_id = ?", manual);
      sql.exec("DELETE FROM games WHERE id = ?", manual);
    });
    expect(
      (await result(op(captain, mark(league, "alt", "here", null)))).saved,
    ).toBe(true);
    vi.setSystemTime(Date.now() + OP_AGE_MS + 2 * DAY_MS);
    await inServer((sql) => pruneGamedayOps(sql, Date.now()));
    expect(
      (await refused(op(captain, mark(league, "cap", "here", null)))).code,
    ).toBe("not-captain");
  });
});
const DAY_MS = 86400_000;

describe("moveGamedayPerson", () => {
  it("moves attendance and awards, keeps the target's row on a collision and returns the dropped rows", async () => {
    await seed();
    const g1 = await game(nowSeconds());
    const g2 = await game(nowSeconds());
    const dropped = await inServer((sql) => {
      for (const [g, p, status] of [
        [g1, "alt", "late"],
        [g1, "me", "here"],
        [g2, "alt", "excused"],
      ])
        sql.exec(
          "INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at, version) VALUES (?, ?, ?, 'roll-call', 'cap', 0, 0)",
          g,
          p,
          status,
        );
      sql.exec(
        "INSERT INTO game_awards (game_id, award, person_id, set_by, set_at) VALUES (?, 'mvp', 'alt', 'cap', 0)",
        g1,
      );
      return moveGamedayPerson(sql, "alt", "me");
    });
    expect(dropped.attendance).toMatchObject([
      { game_id: g1, person_id: "alt", status: "late" },
    ]);
    expect(
      await inServer((sql) =>
        sql
          .exec(
            "SELECT game_id, person_id, status FROM attendance ORDER BY game_id",
          )
          .toArray(),
      ),
    ).toEqual([
      { game_id: g1, person_id: "me", status: "here" },
      { game_id: g2, person_id: "me", status: "excused" },
    ]);
    expect(await rows("game_awards")).toMatchObject([{ person_id: "me" }]);
  });
});

describe("triggers and the ledger", () => {
  it("moves the poll revision on rosters, alerts and a deleted answer", async () => {
    await seed();
    const g = await game(nowSeconds() + HOUR);
    const bumped = async (change: (sql: SqlStorage) => void) => {
      const before = await revision(g);
      await inServer((sql) => change(sql));
      expect(await revision(g)).toBeGreaterThan(before);
    };
    await bumped((sql) =>
      sql.exec(
        "INSERT INTO rosters (game_id, state, revision, updated_by, updated_at) VALUES (?, 'draft', 1, 'cap', 0)",
        g,
      ),
    );
    await bumped((sql) =>
      sql.exec("UPDATE rosters SET revision = 2 WHERE game_id = ?", g),
    );
    await lineup(g, "me");
    await bumped((sql) =>
      sql.exec("DELETE FROM availability WHERE game_id = ?", g),
    );
  });

  it("does not prune while Teams is off", async () => {
    await seed(false);
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO gameday_ops (id, result, created_at) VALUES ('old', '{}', 1)",
      ),
    );
    await inServer((_, storage) => storage.setAlarm(Date.now()));
    await runDurableObjectAlarm(workshop());
    expect(await rows("gameday_ops")).toHaveLength(1);
  });
});

describe("the MVP candidates in the snapshot", () => {
  it("completes wrap-up without an award when nobody showed and advances to the next game", async () => {
    await seed();
    const first = await game(nowSeconds() - 2 * HOUR);
    const second = await game(nowSeconds() + HOUR);
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, set_by, set_at, first_set_at, source) VALUES (?, 'me', 'in', 'me', 0, 0, 'web')",
        first,
      ),
    );
    expect(
      (await workshop().gamedayHome(alternate, "t1")).view?.today?.id,
    ).toBe(first);
    await result(
      op(captain, {
        action: "attendance-all-showed",
        gameId: first,
        noShow: ["me"],
      }),
    );
    const home = (await workshop().gamedayHome(alternate, "t1")).view;
    expect(home?.today?.id).toBe(second);
    expect(home?.played.find((game) => game.id === first)?.wrapUp).toBe(false);
    expect(home?.today?.wrapUp).toBe(true);
    expect(
      (await workshop().gamedayToday(alternate)).view?.games.map(
        (game) => game.id,
      ),
    ).toEqual([second]);
    await result(op(captain, mark(first, "me", "late", 0)));
    const again = (await workshop().gamedayHome(alternate, "t1")).view;
    // Today's game is not in `played`: it says itself whether it still waits.
    expect(again?.today).toMatchObject({ id: first, wrapUp: true });
    expect(again?.played.some((game) => game.id === first)).toBe(false);
  });

  const candidates = async (marks: [string, string][]) => {
    await seed();
    const g = await game(nowSeconds() - HOUR);
    return inServer((sql) => {
      for (const [person, status] of marks)
        sql.exec(
          "INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at, version) VALUES (?, ?, ?, 'roll-call', 'cap', 0, 0)",
          g,
          person,
          status,
        );
      const snapshot = gamedayGame(
        sql,
        { discordId: captain.id, rank: () => "captain" } as never,
        g,
        null,
        "America/Los_Angeles",
        Math.floor(Date.now() / 1000),
      ) as { mvpCandidates: string[] };
      return { app: snapshot.mvpCandidates, discord: mvpCandidates(sql, g) };
    });
  };

  it("is the list Discord offers: a late player, never a no-show or an unmarked one", async () => {
    const { app, discord } = await candidates([
      ["alt", "late"],
      ["cap", "no_show"],
    ]);
    expect(app).toEqual(discord);
    expect(app).toEqual(["alt"]);
  });

  it("falls back to everyone but the no-show while nobody is marked here", async () => {
    const { app, discord } = await candidates([["cap", "no_show"]]);
    expect(app).toEqual(discord);
    expect(app).not.toContain("cap");
    expect(app).toContain("me");
  });
});
