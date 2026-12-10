import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "../src/settings";
import { gamedayGame } from "../src/team/gameday";
import { teamModule } from "../src/team/module";
import {
  type AttendanceRow,
  CYCLE,
  classifyGameday,
  coalesceMark,
  effectiveMarks,
  type Mark,
  type MarkPayload,
  nextMark,
  type Payload,
} from "../web/apps/gameday/ops";
import { createQueue } from "../web/apps/queue-controller";
import { memoryStore, type Op, type QueueStore } from "../web/apps/queue-store";
import { guildId, userId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const teamRole = "100000000000000031";
const captainRole = "100000000000000041";
const captain: Actor = {
  id: "100000000000000201",
  name: "Cap",
  roles: [teamRole, captainRole],
  permissions: "0",
};
const HOUR = 3600;
const nowSeconds = () => Math.floor(Date.now() / 1000);

const inServer = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) => run(state.storage.sql));

let games = 0;
/** A game that started an hour ago for a team with three players on it. */
async function seedGame() {
  await workshop().bootstrap(guildId);
  const id = `cycle${++games}`;
  await runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue Team')",
    );
    sql.exec(
      "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      teamRole,
    );
    for (const [discord, person, roles] of [
      [captain.id, "cap", captain.roles],
      [userId, "me", [teamRole]],
      ["100000000000000202", "alt", [teamRole]],
    ] as const) {
      sql.exec(
        "INSERT OR IGNORE INTO people (id, name) VALUES (?, ?)",
        person,
        person,
      );
      sql.exec(
        "INSERT OR IGNORE INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        discord,
        person,
        JSON.stringify(roles),
      );
    }
    state.storage.kv.put("guild-id", guildId);
    const stored = state.storage.kv.get<object>("settings") ?? {};
    state.storage.kv.put("settings", {
      ...stored,
      timeZone: "America/Los_Angeles",
      captainRoleId: captainRole,
    });
    state.storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
    const startsAt = nowSeconds() - HOUR;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      id,
      startsAt,
      startsAt + HOUR,
    );
  });
  return id;
}

const attendance = (gameId: string) =>
  inServer((sql) =>
    sql
      .exec(
        "SELECT person_id personId, status, version FROM attendance WHERE game_id = ? ORDER BY person_id",
        gameId,
      )
      .toArray(),
  );

/** The device's queue against the real server: the answer of each op is what the server says. */
function device(
  gameId: string,
  options: { store?: QueueStore; online?: boolean; as?: Actor } = {},
) {
  const store = options.store ?? memoryStore();
  let online = options.online ?? true;
  const posted: {
    opId: string;
    status: Mark;
    expectedVersion: number | null;
  }[] = [];
  const conflicted = new Set<string>();
  const queue = createQueue<unknown>({
    store,
    name: "cycle",
    post: async (payload, opId) => {
      const body = payload as MarkPayload;
      posted.push({
        opId,
        status: body.status,
        expectedVersion: body.expectedVersion,
      });
      const answer = await workshop().submitGameday(options.as ?? captain, {
        opId,
        ...body,
      });
      if ("error" in answer) throw new Error(answer.error);
      return answer.result;
    },
    online: () => online,
    now: () => 5000,
    setTimer: () => 0,
    clearTimer: () => {},
    newId: () => crypto.randomUUID(),
    onChange: () => {},
    classify: classifyGameday,
    blocked: (op) => conflicted.has((op.payload as MarkPayload).personId),
  });
  /** The screen's send: one op per row, carrying the latest value. */
  const tap = async (
    personId: string,
    status: Mark,
    expectedVersion: number | null = null,
  ) => {
    const payload: MarkPayload = {
      action: "attendance-mark",
      gameId,
      personId,
      status,
      expectedVersion,
      deviceAt: 1,
    };
    const merged = coalesceMark(payload, queue.ops(), queue.sending(), (op) =>
      conflicted.has((op.payload as MarkPayload).personId),
    );
    if (merged) return void (await queue.update(merged));
    await queue.enqueue(payload);
  };
  return {
    queue,
    store,
    posted,
    conflicted,
    tap,
    setOnline: (value: boolean) => {
      online = value;
    },
  };
}

const bodies = (ops: Op[]) => ops.map((op) => op.payload as MarkPayload);

describe("the disc's cycle", () => {
  it("goes Not marked, Here, Late, No-show, Excused, Not marked", () => {
    const seen: Mark[] = [null];
    for (let i = 0; i < 5; i++) seen.push(nextMark(seen[i] ?? null));
    expect(seen).toEqual([null, "here", "late", "no_show", "excused", null]);
    expect(CYCLE).toEqual([null, "here", "late", "no_show", "excused"]);
  });

  it("starts a running-late player at Late, then carries on", () => {
    expect(nextMark(null, true)).toBe("late");
    expect(nextMark("late", true)).toBe("no_show");
    // Running late changes nothing once the player is marked.
    expect(nextMark("here", true)).toBe("late");
    expect(nextMark("excused", true)).toBeNull();
  });
});

describe("rapid taps on a row", () => {
  it("are one queued op carrying the latest value", async () => {
    const g = await seedGame();
    const d = device(g, { online: false });
    await d.tap("me", "here");
    await d.tap("me", "late");
    await d.tap("me", "no_show");
    await d.tap("alt", "here");
    expect(bodies(d.queue.ops()).map((p) => [p.personId, p.status])).toEqual([
      ["me", "no_show"],
      ["alt", "here"],
    ]);
    // The screen reads the latest value from the one op.
    const marks = effectiveMarks([], d.queue.ops(), g, ["me", "alt"]);
    expect(marks.get("me")?.status).toBe("no_show");
    d.setOnline(true);
    await d.queue.replay();
    expect(d.posted.map((p) => [p.status, p.expectedVersion])).toEqual([
      ["no_show", null],
      ["here", null],
    ]);
    expect(await attendance(g)).toEqual([
      { personId: "alt", status: "here", version: 0 },
      { personId: "me", status: "no_show", version: 0 },
    ]);
  });

  it("start a new op once the first is on the wire, or after a bulk mark", async () => {
    const g = await seedGame();
    const d = device(g, { online: false });
    await d.tap("me", "here");
    const [first] = d.queue.ops();
    expect(
      coalesceMark(
        {
          action: "attendance-mark",
          gameId: g,
          personId: "me",
          status: "late",
          expectedVersion: null,
          deviceAt: 2,
        },
        d.queue.ops(),
        first?.opId ?? null,
        () => false,
      ),
    ).toBeUndefined();
    await d.queue.enqueue({
      action: "attendance-all-showed",
      gameId: g,
      noShow: [],
    });
    await d.tap("me", "late");
    expect(bodies(d.queue.ops()).map((p) => p.action)).toEqual([
      "attendance-mark",
      "attendance-all-showed",
      "attendance-mark",
    ]);
  });

  it("do not merge into a row that is waiting for review", async () => {
    const g = await seedGame();
    const d = device(g, { online: false });
    await d.tap("me", "here");
    d.conflicted.add("me");
    await d.tap("me", "late");
    expect(d.queue.ops()).toHaveLength(2);
  });

  it("meet a conflict mid-cycle: the latest value is what is held, and the other answer stands", async () => {
    const g = await seedGame();
    const d = device(g, { online: false });
    await d.tap("me", "here");
    await d.tap("me", "late");
    // Another Captain marks the player Excused before this device is back.
    const other = await workshop().submitGameday(captain, {
      opId: crypto.randomUUID(),
      action: "attendance-mark",
      gameId: g,
      personId: "me",
      status: "excused",
      expectedVersion: null,
    });
    expect("error" in other).toBe(false);
    let answer: unknown;
    const conflict = createQueue<unknown>({
      store: d.store,
      name: "cycle",
      post: async (payload, opId) => {
        const result = await workshop().submitGameday(captain, {
          opId,
          ...(payload as object),
        });
        if ("error" in result) throw new Error(result.error);
        answer = result.result;
        return result.result;
      },
      online: () => true,
      now: () => 5000,
      setTimer: () => 0,
      clearTimer: () => {},
      newId: () => "x",
      onChange: () => {},
      classify: classifyGameday,
    });
    await conflict.replay();
    expect(answer).toMatchObject({
      conflict: { current: { status: "excused", version: 0 } },
    });
    expect(await attendance(g)).toEqual([
      { personId: "me", status: "excused", version: 0 },
    ]);
  });
});

describe("a restart", () => {
  it("replays the one coalesced op from the store", async () => {
    const g = await seedGame();
    const store = memoryStore();
    const before = device(g, { store, online: false });
    await before.tap("me", "here");
    await before.tap("me", "late");
    before.queue.dispose();
    const after = device(g, { store });
    await after.queue.replay();
    expect(after.posted.map((p) => p.status)).toEqual(["late"]);
    expect(await attendance(g)).toEqual([
      { personId: "me", status: "late", version: 0 },
    ]);
    expect(after.queue.ops()).toEqual([]);
  });

  it("applies a duplicate delivery of the same op once", async () => {
    const g = await seedGame();
    const body = {
      opId: crypto.randomUUID(),
      action: "attendance-mark",
      gameId: g,
      personId: "me",
      status: "no_show",
      expectedVersion: null,
    };
    await workshop().submitGameday(captain, body);
    const again = await workshop().submitGameday(captain, body);
    expect("error" in again).toBe(false);
    expect(await attendance(g)).toEqual([
      { personId: "me", status: "no_show", version: 0 },
    ]);
  });
});

describe("a No-show reached by cycling", () => {
  it("is saved as No-show, leaves To mark, and is no MVP choice", async () => {
    const g = await seedGame();
    const d = device(g, { online: false });
    // Here, Late, No-show, each answered before the next tap.
    let version: number | null = null;
    for (const status of ["here", "late", "no_show"] as const) {
      await d.tap("me", status, version);
      d.setOnline(true);
      await d.queue.replay();
      d.setOnline(false);
      version = version === null ? 0 : version + 1;
    }
    expect(d.posted.map((p) => [p.status, p.expectedVersion])).toEqual([
      ["here", null],
      ["late", 0],
      ["no_show", 1],
    ]);
    const saved = await attendance(g);
    expect(saved).toEqual([{ personId: "me", status: "no_show", version: 2 }]);
    // Counted: not "to mark", marked as a no-show, never offered for MVP.
    const marks = effectiveMarks(saved as AttendanceRow[], [], g, [
      "me",
      "alt",
    ]);
    const missing = ["me", "alt"].filter((id) => !marks.get(id)?.status);
    expect(missing).toEqual(["alt"]);
    expect(
      ["me", "alt"].filter((id) => marks.get(id)?.status === "no_show"),
    ).toEqual(["me"]);
    const candidates = await inServer(
      (sql) =>
        (
          gamedayGame(
            sql,
            { discordId: captain.id, rank: () => "captain" } as never,
            g,
            null,
            "America/Los_Angeles",
            nowSeconds(),
          ) as { mvpCandidates: string[] }
        ).mvpCandidates,
    );
    expect(candidates).not.toContain("me");
  });
});

describe("a held mark", () => {
  it("stops being retried by itself after a few refusals", async () => {
    const g = await seedGame();
    const store = memoryStore();
    let tries = 0;
    let timers = 0;
    let online = false;
    const queue = createQueue<unknown>({
      store,
      name: "held",
      post: async () => {
        tries += 1;
        throw Object.assign(new Error("Captains and Alternates only."), {
          status: 403,
        });
      },
      online: () => online,
      now: () => 5000,
      setTimer: (run) => {
        timers += 1;
        void run;
        return timers;
      },
      clearTimer: () => {},
      newId: () => "h1",
      onChange: () => {},
      classify: classifyGameday,
    });
    await queue.enqueue({
      action: "attendance-mark",
      gameId: g,
      personId: "me",
      status: "here",
      expectedVersion: null,
      deviceAt: 1,
    } satisfies Payload);
    online = true;
    for (let i = 0; i < 10; i++) await queue.replay();
    expect(tries).toBe(10);
    expect(timers).toBe(4);
    expect(queue.ops()).toHaveLength(1);
  });
});
