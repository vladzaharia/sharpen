import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signCookie } from "../src/auth";
import type { Actor } from "../src/settings";
import { gamedayWake, OP_AGE_MS } from "../src/team/gameday";
import { teamModule } from "../src/team/module";
import { guildId, interaction, userId, workshop } from "./helpers";
import { expectLogs, outbound } from "./setup";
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
      team: {
        state: on ? "on" : "off",
        quietStart: "22:00",
        quietEnd: "08:00",
      },
    });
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
      "Game not found.",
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
    expect(
      await refusal(
        op(captain, {
          action: "attendance-all-showed",
          gameId: g,
          noShow: ["cap"],
        }),
      ),
    ).toBe("That player is not in the lineup.");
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
      current: { marked: 1, confirmed: { by: "Alt", at: nowSeconds() } },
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

  it("uses the roster without Not playing once one exists", async () => {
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
});

describe("who may act", () => {
  it("only the team's Captain or Alternate, never a player, another team or a manager", async () => {
    await seed();
    const g = await game(nowSeconds());
    for (const who of [player, rival, manager])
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
    const g = await game(nowSeconds() + 30 * 86400);
    const id = crypto.randomUUID();
    await op(captain, mark(g, "me", "here", null), id);
    const created = Date.now();
    expect(await inServer((sql) => gamedayWake(sql))).toEqual([
      created + OP_AGE_MS,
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

  it("moves its poll revision on every Game Day change, a card answer included", async () => {
    await seed();
    const g = await game(nowSeconds() + HOUR);
    const read = (since: number | null) =>
      workshop().gamedayGame(captain, g, since);
    const start = await revision(g);
    expect(await read(start)).toEqual({
      error: null,
      game: { unchanged: true, revision: start },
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
    // A replay does not move it.
    const now = await revision(g);
    expect(await read(now)).toMatchObject({ game: { unchanged: true } });
    expect(await workshop().gamedayGame(player, g, null)).toEqual({
      error: "Captains and Alternates only.",
      game: null,
    });
    expect(await workshop().gamedayGame(captain, "nope", null)).toEqual({
      error: null,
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
    expect(mine?.games.map((g) => [g.id, g.date])).toEqual([
      [tonight, "2030-01-01"],
    ]);
    expect(JSON.stringify(mine)).not.toContain("Red Team");
    expect((await today(rival))?.games.map((g) => g.id)).toEqual([red]);
    expect(await today(player)).toBeNull();
    expect(await today(manager)).toBeNull();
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

describe("/api/gameday", () => {
  const csrf = "gameday-csrf";
  const mockDiscord = (roles: string[]) =>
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
  const call = async (path: string, body?: Record<string, unknown>) => {
    const cookie = `sharpen_session=${await signCookie({ id: userId, name: "Skater", csrf, expires: Date.now() + 600000 }, "test-session-secret-at-least-32-characters")}`;
    const join = path.includes("?") ? "&" : "?";
    return SELF.fetch(`https://sharpen.example${path}${join}guild=${guildId}`, {
      method: body ? "POST" : "GET",
      headers: {
        Cookie: cookie,
        Origin: "https://sharpen.example",
        "Content-Type": "application/json",
        "X-CSRF-Token": csrf,
      },
      body: body && JSON.stringify(body),
    });
  };

  it("returns the shared refusal while Teams is off and leaves sharpening alone", async () => {
    expectLogs("request_failed:input");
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
      expect(response.status).toBe(400);
      expect(JSON.stringify(await response.json())).toContain("Teams are off.");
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
    expect((await call("/api/gameday/game?id=nope")).status).toBe(404);
  });

  it("refuses a player", async () => {
    vi.setSystemTime(Date.now() + 61_000);
    mockDiscord([teamRole]);
    await seed();
    const g = await game(nowSeconds() + HOUR);
    expect((await call("/api/gameday/today")).status).toBe(403);
    expect((await call(`/api/gameday/game?id=${g}`)).status).toBe(403);
    expectLogs("request_failed:input");
    const action = await call("/api/gameday/action", {
      opId: crypto.randomUUID(),
      ...mark(g, "me", "here", null),
    });
    expect(action.status).toBe(400);
    expect(await action.json()).toMatchObject({
      error: "Captains and Alternates only.",
    });
  });
});
