import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { env as bindings } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SERVER_PAUSED } from "../src/copy";
import type { Env } from "../src/env";
import {
  deletable,
  FILM_FOLDERS,
  filmPrefix,
  storeMayGo,
  TEACHING_STORES,
} from "../src/server-deletion";
import { sha256Hex } from "../src/sha256";
import {
  type Lease,
  Leases,
  type Message,
} from "../src/team/coaching/places/lease";
import { HoneRunner } from "../src/team/coaching/runner";
import { Workshop } from "../src/workshop";
import { interaction, namespace } from "./helpers";
import { expectLogs, outbound } from "./setup";

const env = bindings as unknown as Env;
const DAY = 86_400_000;
const start = Date.parse("2030-01-01T12:00:00Z");
const ours = "100000000000000001";
const operator = "100000000000000900";
const left = "200000000000000001";
const second = "200000000000000002";
const present = "200000000000000099";
const person = "300000000000000001";
const removedTeam = "team-removed-long-ago";
const directory = () => namespace().getByName("member-directory");
const at = (day: number) => vi.setSystemTime(start + day * DAY);

let application: string;
let guild: (id: string) => Response | Promise<Response>;
const unknownGuild = () =>
  Response.json({ code: 10004, message: "Unknown Guild" }, { status: 404 });
let listed: string[];
beforeEach(() => {
  application = ours;
  guild = unknownGuild;
  listed = [present];
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith("/applications/@me"))
      return Response.json({ id: application });
    if (url.includes("/users/@me/guilds"))
      return Response.json(
        listed.map((id) => ({ id, name: "Club", icon: null })),
      );
    const id = /\/guilds\/(\d+)$/.exec(url)?.[1];
    if (id) return guild(id);
    if (url.includes("/emojis")) return Response.json({ items: [] });
    return Response.json([]);
  });
});
afterEach(() => {
  TEACHING_STORES.length = 0;
});

/** The directory finished a complete pass just now: `present` is listed, these are not. */
const passed = (gone: string[] = [left], finished = Date.now()) =>
  runInDurableObject(directory(), (_, { storage: { sql } }) => {
    const gen =
      sql
        .exec<{ gen: number | null }>(
          "SELECT MAX(gen) AS gen FROM platform_sync",
        )
        .one().gen ?? 1;
    sql.exec(
      "INSERT OR REPLACE INTO platform_sync (gen, started_at, finished_at) VALUES (?, ?, ?)",
      gen + 1,
      finished,
      finished,
    );
    for (const id of [present, ...gone])
      sql.exec(
        `INSERT INTO platform_servers (guild_id, name, installed_at, updated_at, last_seen_gen, removed_at) VALUES (?, 'Club', 0, 0, ?, ?)
         ON CONFLICT(guild_id) DO UPDATE SET last_seen_gen = excluded.last_seen_gen, removed_at = excluded.removed_at`,
        id,
        id === present ? gen + 1 : 1,
        id === present ? null : 1,
      );
  });

const film = (serverId: string, teamId: string) =>
  FILM_FOLDERS.map((folder) => `${filmPrefix(folder, serverId, teamId)}a/b`);
const kept = async (keys: string[]) =>
  (await Promise.all(keys.map((key) => env.HONE_FILM.head(key)))).filter(
    Boolean,
  ).length;

/** A server with a team, credits of a team removed long ago, and that team's film. */
async function server(id = left) {
  await namespace().getByName(id).bootstrap(id, { name: "Club" });
  await runInDurableObject(
    namespace().getByName(id),
    (_, { storage: { sql } }) => {
      sql.exec("INSERT INTO teams (id, name) VALUES ('team-now', 'Owls')");
      for (const [reference, amount, state] of [
        ["a", 50, "granted"],
        ["b", 20, "used"],
        ["c", 5, "used"],
      ] as const)
        sql.exec(
          "INSERT INTO credit_entries (team_id, account, reference, month, created_at, amount, included, feature, operator_id, state, settled_at) VALUES (?, ?, ?, '2029-12', 0, ?, 0, ?, ?, ?, 1)",
          removedTeam,
          person,
          reference,
          amount,
          state === "granted" ? null : "film",
          state === "granted" ? operator : null,
          state,
        );
    },
  );
  for (const key of [...film(id, removedTeam), ...film(id, "team-now")])
    await env.HONE_FILM.put(key, "film");
}
const leave = (id = left) => namespace().getByName(id).forgetServer();
/** The alarm; an object whose store was deleted ends with it. */
const alarm = (id = left) =>
  runDurableObjectAlarm(namespace().getByName(id)).catch(() => undefined);
const read = (id = left) =>
  runInDurableObject(namespace().getByName(id), async (_, { storage }) => ({
    guild: storage.kv.get("guild-id"),
    since: storage.kv.get<number>("absent-since"),
    floor: storage.kv.get<number>("deletion-floor"),
    state: storage.kv.get<{ step?: string; first?: number }>("deletion"),
    teams: storage.sql.exec("SELECT id FROM teams").toArray().length,
    alarm: await storage.getAlarm(),
  }));
const put = (key: string, value: unknown, id = left) =>
  runInDurableObject(namespace().getByName(id), (_, { storage }) => {
    storage.kv.put(key, value);
  });
const rows = (query: string, name = "member-directory") =>
  runInDurableObject(namespace().getByName(name), (_, { storage }) =>
    storage.sql.exec(query).toArray(),
  );
/** One whole pass of the directory over the servers Discord lists. */
async function pass() {
  await directory().bootstrapGuildDirectory();
  await runInDurableObject(directory(), (_, { storage: { kv } }) => {
    kv.put("guild-sync", { ...kv.get<object>("guild-sync"), next: 0 });
  });
  await runDurableObjectAlarm(directory());
}
const entry = async (id = left) =>
  (await directory().platformServers(null)).servers.find(
    (one) => one.id === id,
  );
/** Left on day 0, asked on day 89. */
async function asked(id = left) {
  at(0);
  await leave(id);
  await alarm(id);
  at(89);
  await passed([id]);
  await alarm(id);
}
async function due(id = left) {
  await asked(id);
  at(90);
  await passed([id]);
}
const gone = async (id = left) => (await read(id)).guild === undefined;

describe("the count", () => {
  it("deletes nothing before 90 days and asks the day before", async () => {
    await server();
    await leave();
    // Until the grace of 7 days ends the member check still wakes it.
    at(8);
    await alarm();
    expect((await read()).alarm).toBe(start + 89 * DAY);
    at(88);
    await passed();
    await alarm();
    expect((await read()).state).toBeUndefined();
    at(89);
    await passed();
    await alarm();
    expect(await read()).toMatchObject({
      guild: left,
      teams: 1,
      alarm: start + 90 * DAY,
      state: { first: start + 89 * DAY },
    });
    expect(await kept(film(left, removedTeam))).toBe(FILM_FOLDERS.length);
  });

  it("starts again after a return on day 89", async () => {
    await server();
    await asked();
    await namespace().getByName(left).bootstrap(left, { name: "Club" });
    at(90);
    await passed();
    await alarm();
    expect(await read()).toMatchObject({ guild: left, teams: 1 });
    await leave();
    at(178);
    await passed();
    await alarm();
    expect(await read()).toMatchObject({
      guild: left,
      since: start + 90 * DAY,
    });
    expect((await read()).state).toBeUndefined();
  });

  it("stops at a press", async () => {
    await server();
    await asked();
    at(90);
    await passed();
    await namespace()
      .getByName(left)
      .handle(interaction({ guild_id: left, data: { name: "sharpen" } }));
    await alarm();
    expect(await read()).toMatchObject({ guild: left, teams: 1 });
    expect((await read()).since).toBeUndefined();
  });

  it("gives a server that had already left 30 days", async () => {
    await server();
    await leave();
    await runInDurableObject(
      namespace().getByName(left),
      async (_, { storage }) => {
        storage.kv.put("absent-since", start - 200 * DAY);
        storage.kv.delete("deletion-floor");
        await storage.deleteAlarm();
      },
    );
    await evictDurableObject(namespace().getByName(left));
    await leave();
    expect(await read()).toMatchObject({
      floor: start + 30 * DAY,
      alarm: expect.any(Number),
    });
    at(10);
    await evictDurableObject(namespace().getByName(left));
    expect((await read()).floor).toBe(start + 30 * DAY);
    at(28.9);
    await passed();
    await alarm();
    expect((await read()).state).toBeUndefined();
  });

  it("asks on two different days, however late the first is", async () => {
    await server();
    await leave();
    at(120);
    await passed();
    await alarm();
    expect((await read()).alarm).toBe(start + 121 * DAY);
    at(120.9);
    await passed();
    await alarm();
    expect(await gone()).toBe(false);
    at(121);
    await passed();
    await alarm();
    expect(await gone()).toBe(true);
  });

  it("waits while an operator holds it, with the reason in the audit", async () => {
    await server();
    await due();
    const hold = (reason: string | null, guildId = left) =>
      directory().platformHoldDeletion({
        guildId,
        operatorId: operator,
        reason,
      });
    await runInDurableObject(directory(), (instance) => {
      expect(() =>
        instance.platformHoldDeletion({
          guildId: left,
          operatorId: operator,
          reason: "  ",
        }),
      ).toThrow("reason");
    });
    expect(await hold("An open question", second)).toBe(false);
    expect(await hold("An open question")).toBe(true);
    await alarm();
    expect(await gone()).toBe(false);
    expect(await hold(null)).toBe(true);
    vi.setSystemTime(Date.now() + 3_600_000);
    await alarm();
    expect(await gone()).toBe(true);
    expect(await hold("Too late")).toBe(false);
    expect(
      await rows("SELECT operator_id, action, detail FROM platform_audit"),
    ).toMatchObject([
      {
        operator_id: operator,
        action: "deletion-hold",
        detail: "An open question",
      },
      { operator_id: operator, action: "deletion-release", detail: null },
      { operator_id: "system", action: "deleted" },
    ]);
  });
});

describe("the questions right before", () => {
  const answer = (status: number, code?: number) => () =>
    Response.json({ code, message: "No" }, { status });
  it.each<[string, () => Response | Promise<Response>]>([
    ["401", answer(401, 0)],
    ["403 with another code", answer(403, 50013)],
    ["404 with another code", answer(404, 0)],
    [
      "429",
      () =>
        Response.json(
          { retry_after: 1, global: false, message: "Slow" },
          { status: 429, headers: { "Retry-After": "1" } },
        ),
    ],
    ["500", answer(500)],
    ["a page", () => new Response("<html></html>", { status: 200 })],
    ["another server", () => Response.json({ id: second })],
    ["no answer", () => Promise.reject(new TypeError("Network"))],
  ])("keeps the records at %s", async (_, response) => {
    await server();
    await due();
    guild = response;
    await alarm();
    expect(await read()).toMatchObject({ guild: left, teams: 1, since: start });
    expect((await read()).alarm).toBeGreaterThan(Date.now());
    expect((await read()).state?.step).toBeUndefined();
    expect(await kept(film(left, removedTeam))).toBe(FILM_FOLDERS.length);
  });

  it("keeps the records with another application's token", async () => {
    await server();
    await due();
    application = "100000000000000009";
    await alarm();
    expect((await read()).state?.step).toBeUndefined();
    expect(await gone()).toBe(false);
  });

  it("ends the departure when Discord shows the server", async () => {
    await server();
    await due();
    guild = (id) => Response.json({ id });
    await alarm();
    expect(await read()).toMatchObject({ guild: left, teams: 1 });
    expect((await read()).since).toBeUndefined();
  });

  it("takes a refusal of access as gone", async () => {
    await server();
    await due();
    guild = answer(403, 50001);
    await alarm();
    expect(await gone()).toBe(true);
  });

  it.each<[string, () => Promise<unknown>]>([
    [
      "the last pass is a day old",
      () => rows(`UPDATE platform_sync SET finished_at = ${start + 89 * DAY}`),
    ],
    [
      "no pass finished",
      () => rows("UPDATE platform_sync SET finished_at = NULL"),
    ],
    [
      "nobody was listed",
      () => rows("UPDATE platform_servers SET last_seen_gen = 1"),
    ],
    [
      "it was listed",
      () => rows("UPDATE platform_servers SET last_seen_gen = 9"),
    ],
    [
      "a list waits for an operator",
      () => put("departure-hold", { gen: 1 }, "member-directory"),
    ],
  ])("keeps the records when %s", async (_, change) => {
    await server();
    await due();
    await change();
    await alarm();
    expect(await gone()).toBe(false);
    expect((await read()).state?.step).toBeUndefined();
  });

  it("begins three servers a day", async () => {
    const list = Array.from({ length: 20 }, (_, i) =>
      String(200000000000000100n + BigInt(i)),
    );
    await passed(list);
    const ask = (id: string) => directory().platformDeletionAsk(id, 1, true);
    const day = async () => {
      const yes: string[] = [];
      for (const id of list) if (await ask(id)) yes.push(id);
      return yes;
    };
    expect(await day()).toEqual(list.slice(0, 3));
    // Asked again, the same three go on.
    expect(await day()).toEqual(list.slice(0, 3));
    expect(
      await rows(
        "SELECT 1 FROM platform_servers WHERE deletion_waiting_at IS NOT NULL",
      ),
    ).toHaveLength(17);
    vi.setSystemTime(Date.now() + DAY);
    await passed(list);
    expect(await day()).toEqual(list.slice(0, 6));
  });
});

describe("the deletion", () => {
  it("removes everything of this server, keeps the trace, and runs once", async () => {
    const line = vi.spyOn(console, "log");
    await server();
    await server(second);
    await runInDurableObject(
      namespace().getByName("label-directory"),
      (_, { storage: { sql } }) => {
        sql.exec(
          "INSERT INTO label_routes (code, guild_id, label_id) VALUES ('A', ?, '1'), ('B', ?, '2')",
          left,
          second,
        );
      },
    );
    await due();
    await alarm();
    expect(await read()).toEqual({
      guild: undefined,
      since: undefined,
      floor: undefined,
      state: undefined,
      teams: 0,
      alarm: null,
    });
    expect(
      await kept([...film(left, removedTeam), ...film(left, "team-now")]),
    ).toBe(0);
    expect(await kept(film(second, removedTeam))).toBe(FILM_FOLDERS.length);
    expect((await read(second)).teams).toBe(1);
    expect(
      await rows("SELECT code FROM label_routes", "label-directory"),
    ).toEqual([{ code: "B" }]);
    expect(
      await rows(
        `SELECT name, icon, summary, deleted_at FROM platform_servers WHERE guild_id = '${left}'`,
      ),
    ).toEqual([
      { name: null, icon: null, summary: null, deleted_at: start + 90 * DAY },
    ]);
    expect(await rows("SELECT * FROM platform_credits")).toEqual([
      {
        guild_id: left,
        left_at: start,
        month: "2029-12",
        granted: 50,
        used: 25,
      },
    ]);
    await alarm();
    const trace = await rows("SELECT * FROM platform_audit");
    expect(trace).toHaveLength(1);
    expect(trace[0]).toMatchObject({
      action: "deleted",
      guild_id: left,
      at: start + 90 * DAY,
    });
    expect(JSON.parse(String(trace[0]?.detail))).toEqual({
      leftAt: start,
      tables: expect.any(Number),
      rows: expect.any(Number),
      files: 2 * FILM_FOLDERS.length,
    });
    const lines = line.mock.calls
      .map(([text]) => String(text))
      .filter((text) => text.includes("server_records_deleted"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toMatch(/Owls|Club|team-|3000000000/);
    line.mockRestore();
  });

  it("is left alone by the next pass and starts anew when the bot returns", async () => {
    await server();
    await due();
    await alarm();
    await pass();
    expect(await entry()).toMatchObject({
      name: null,
      deletedAt: start + 90 * DAY,
    });
    expect(await read()).toMatchObject({ guild: undefined, since: undefined });
    listed = [present, left];
    await pass();
    expect(await entry()).toMatchObject({ deletedAt: null, removedAt: null });
  });

  it("stays deleted when somebody only opens it, and starts anew at a press", async () => {
    await server();
    await due();
    await alarm();
    const deleted = await entry();
    expect(deleted).toMatchObject({
      deletedAt: start + 90 * DAY,
      removedAt: expect.any(Number),
    });
    const stub = namespace().getByName(left);
    const sent = async () => {
      vi.setSystemTime(Date.now() + 16 * 60_000);
      await runInDurableObject(stub, (_, { storage }) =>
        storage.setAlarm(Date.now()),
      );
      await alarm();
      return runInDurableObject(stub, (_, { storage }) =>
        storage.kv.get("summary-sent"),
      );
    };
    await stub.ensureBootstrapped(left);
    expect(await sent()).toBe(Date.now());
    expect(await entry()).toEqual(deleted);
    await stub.handle(
      interaction({ guild_id: left, data: { name: "sharpen" } }),
    );
    expect(await sent()).toBe(Date.now());
    expect(await entry()).toMatchObject({ deletedAt: null, removedAt: null });
  });

  it.each([
    "jobs",
    "film",
    "teaching",
    "logos",
    "equipment",
    "feeds",
    "labels",
    "last-film",
    "directory",
  ])("goes on after a restart in the step %s", async (step) => {
    await server();
    await due();
    // Everything before was done once and may be done again.
    await runInDurableObject(
      namespace().getByName(left),
      (_, { storage: { kv } }) => {
        kv.put("deletion", { ...kv.get<object>("deletion"), step });
      },
    );
    await evictDurableObject(namespace().getByName(left));
    await alarm();
    expect(await gone()).toBe(true);
    expect(await rows("SELECT * FROM platform_audit")).toHaveLength(1);
  });

  it("tries a failed step again and keeps the store until then", async () => {
    let fail = true;
    const calls: unknown[] = [];
    TEACHING_STORES.push(async (_, serverId, teams) => {
      calls.push([serverId, [...teams].sort()]);
      if (fail) throw new Error("Unavailable");
    });
    await server();
    await due();
    expectLogs("server_deletion_waits");
    await alarm();
    expect(await read()).toMatchObject({
      guild: left,
      teams: 1,
      state: { step: "teaching" },
    });
    fail = false;
    vi.setSystemTime(Date.now() + 3_600_000);
    await alarm();
    expect(await gone()).toBe(true);
    expect(calls).toEqual(
      Array(2).fill([left, ["team-now", removedTeam].sort()]),
    );
  });

  it("stops between two steps when the bot is back", async () => {
    TEACHING_STORES.push(async () => {
      await namespace().getByName(left).bootstrap(left, { name: "Club" });
    });
    await server();
    await due();
    await alarm();
    expect(await read()).toMatchObject({ guild: left, teams: 1 });
    expect((await read()).since).toBeUndefined();
    await alarm();
    expect((await read()).state).toBeUndefined();
    expect(
      await rows("SELECT 1 FROM platform_servers WHERE deleted_at IS NOT NULL"),
    ).toEqual([]);
  });

  it("takes the directory's word back when the bot returns before the store goes", async () => {
    await server();
    await due();
    await alarm();
    const state = { since: start, first: 1, files: 0, next: 0 };
    await server();
    await put("deletion", { ...state, step: "store", recorded: true });
    await runInDurableObject(namespace().getByName(left), (_, { storage }) =>
      storage.setAlarm(Date.now()),
    );
    await alarm();
    expect(await read()).toMatchObject({ guild: left, teams: 1 });
    expect((await read()).state).toBeUndefined();
    expect(
      await rows("SELECT 1 FROM platform_servers WHERE deleted_at IS NOT NULL"),
    ).toEqual([]);
    expect(await rows("SELECT action FROM platform_audit ORDER BY id")).toEqual(
      [{ action: "deleted" }, { action: "deletion-stopped" }],
    );
  });

  it("asks once more in the turn that deletes the store", async () => {
    const may = (change: Record<string, unknown>, name = left) => {
      const kv = new Map<string, unknown>(
        Object.entries({
          "guild-id": left,
          "absent-since": start,
          "deletion-floor": start,
          deletion: { since: start, step: "store", files: 0, next: 0 },
          ...change,
        }),
      );
      return !!storeMayGo(name, kv as unknown as DurableObjectStorage["kv"]);
    };
    at(90);
    expect(may({})).toBe(true);
    expect(may({ "absent-since": undefined })).toBe(false);
    expect(may({ "absent-since": start + 1 })).toBe(false);
    expect(may({ "last-interaction": start + 1 })).toBe(false);
    expect(may({ "deletion-floor": start + 91 * DAY })).toBe(false);
    expect(may({ deletion: { since: start, step: "directory" } })).toBe(false);
    expect(may({}, second)).toBe(false);
    at(89.9);
    expect(may({})).toBe(false);
  });

  const hold = (reason: string | null) =>
    directory().platformHoldDeletion({
      guildId: left,
      operatorId: operator,
      reason,
    });

  it("stops at the next step when an operator holds it, and goes on when let go", async () => {
    await server();
    const pool = env.EQUIPMENT_POOLS.getByName(`private:${left}`);
    const rings = () =>
      runInDurableObject(
        pool,
        (_, { storage: { sql } }) =>
          sql.exec("SELECT id FROM rings").toArray().length,
      );
    await runInDurableObject(pool, (_, { storage: { sql } }) => {
      sql.exec(
        "INSERT OR REPLACE INTO pool (id, owner, revision) VALUES (1, ?, 1)",
        left,
      );
      sql.exec("INSERT OR IGNORE INTO members VALUES (?)", left);
      sql.exec("INSERT INTO rings (id, enabled) VALUES ('half', 1)");
    });
    TEACHING_STORES.push(async () => {
      await hold("A question");
    });
    await due();
    await alarm();
    expect((await read()).state?.step).toBe("logos");
    vi.setSystemTime(Date.now() + 3_600_000);
    await alarm();
    expect((await read()).state?.step).toBe("logos");
    expect(await rings()).toBe(1);
    await hold(null);
    vi.setSystemTime(Date.now() + 3_600_000);
    await alarm();
    expect(await gone()).toBe(true);
    expect(await rings()).toBe(0);
  });

  it("stops at the next page of film when an operator holds it", async () => {
    await server();
    await due();
    const remove = env.HONE_FILM.delete.bind(env.HONE_FILM);
    const spy = vi
      .spyOn(env.HONE_FILM, "delete")
      .mockImplementationOnce(async (keys) => {
        await remove(keys);
        await hold("A question");
      });
    await alarm();
    expect(spy).toHaveBeenCalledTimes(1);
    expect((await read()).state?.step).toBe("film");
    expect(
      await kept([...film(left, removedTeam), ...film(left, "team-now")]),
    ).toBe(2 * FILM_FOLDERS.length - 1);
  });

  const reading = () =>
    runInDurableObject(
      namespace().getByName(left),
      (_, { storage: { sql } }) => {
        sql.exec(
          `INSERT INTO hone_jobs (id, team_id, fixture, level, kind, owner, state, created, updated, starts_at, home_ref, away_ref, home_name, away_name, request, quote)
           VALUES ('job', 'team-now', 'f', 'own', 'game', ?, 'reading', 0, 0, 0, 'h', 'a', 'H', 'A', '{}', '{}')`,
          person,
        );
      },
    );
  const reader = () =>
    env.HONE_RUNNERS.getByName(
      `${filmPrefix("x", left, "team-now").split("/")[1]}:job`,
    );

  it("stops the film jobs still at work", async () => {
    await server();
    await reading();
    await due();
    await alarm();
    expect(await gone()).toBe(true);
    const job = reader();
    expect(
      await runInDurableObject(job, async (_, { storage }) => [
        storage.kv.get("closed"),
        await storage.getAlarm(),
      ]),
    ).toEqual([true, null]);
  });

  it("ends the lease of a job still at work, and nothing stays of its pieces", async () => {
    await server();
    await reading();
    await due();
    const job = reader();
    const made = new WeakMap<object, Leases>();
    const leasesOf = (state: DurableObjectState) => {
      const leases =
        made.get(state) ??
        new Leases({
          id: state.id.toString(),
          storage: state.storage,
          film: env.HONE_FILM,
          settled: async () => {},
          ended: () => {},
        });
      made.set(state, leases);
      return leases;
    };
    let pass = "";
    const say = (message: Message) =>
      runInDurableObject(job, (_, state) =>
        leasesOf(state).answer(
          1,
          sha256Hex(new TextEncoder().encode(pass)),
          message,
        ),
      );
    const program = "0123456789abcdef";
    await runInDurableObject(job, async (_, state) => {
      const leases = leasesOf(state);
      const film = { request: { recording: "recording", feeds: [] } };
      await leases.open(
        "own",
        film as unknown as Parameters<Leases["open"]>[1],
        { package: "package", deadline: Date.now() + DAY },
        () => {},
      );
      pass = leases.hand("own")?.pass ?? "";
    });
    await say({ do: "begin", package: "package", program, walls: true });
    await runInDurableObject(job, (_, state) => {
      leasesOf(state)
        .ask(1, "/clip/1")
        .catch(() => {});
    });
    const { json } = await say({ do: "calls", have: [], paused: false });
    const { id } = (json as { calls: [{ id: string }] }).calls[0];
    const piece = { k: 1, of: 2, size: 4, status: 200, type: "", headers: {} };
    const { key = "" } = await say({ do: "piece", id, piece });
    await env.HONE_FILM.put(key, "film");
    const held = { mark: "mark", key };
    expect(await say({ do: "landed", id, piece, held })).toMatchObject({
      kept: true,
    });
    const folder = async () =>
      (await env.HONE_FILM.list({ prefix: "lease/" })).objects.length;
    expect(await folder()).toBe(1);

    // What the runner does with its leases when it is stopped.
    const { stop } = HoneRunner.prototype;
    vi.spyOn(HoneRunner.prototype, "stop").mockImplementation(async function (
      this: HoneRunner,
    ) {
      const leases = leasesOf(
        (this as unknown as { ctx: DurableObjectState }).ctx,
      );
      leases.end("stopped");
      await stop.call(this);
      await leases.settle();
    });
    // The lease's folder cannot be deleted once: the server waits, and the job is stopped again.
    const remove = env.HONE_FILM.delete.bind(env.HONE_FILM);
    let failed = false;
    vi.spyOn(env.HONE_FILM, "delete").mockImplementation(async (keys) => {
      if (!failed && [keys].flat().some((k) => k.startsWith("lease/"))) {
        failed = true;
        throw new Error("Unavailable");
      }
      return remove(keys);
    });
    expectLogs("server_deletion_waits");
    await alarm();
    expect(failed).toBe(true);
    expect(await folder()).toBe(1);
    vi.setSystemTime(Date.now() + 3_600_000);
    await alarm();
    expect(await gone()).toBe(true);
    expect(await folder()).toBe(0);
    expect(await say({ do: "piece", id, piece })).toEqual({ status: 410 });
    const [lease] = await runInDurableObject(
      job,
      (_, { storage }) => storage.kv.get<Lease[]>("leases") ?? [],
    );
    expect(lease).toMatchObject({ ended: { why: "stopped" }, step: 3 });
  });

  it("waits when the team records did not start", async () => {
    await server();
    await due();
    await put("module-broken:team", "0001");
    expectLogs("server_deletion_waits");
    await alarm();
    expect((await read()).guild).toBe(left);
    expect(await kept(film(left, removedTeam))).toBe(FILM_FOLDERS.length);
  });

  it("never lists film without a server and a team", () => {
    expect(() => filmPrefix("clips", "", "team")).toThrow();
    expect(() => filmPrefix("clips", left, "")).toThrow();
  });
});

describe("a pause", () => {
  const press = () =>
    namespace()
      .getByName(left)
      .handle(interaction({ guild_id: left, data: { name: "sharpen" } }));
  const paused = () =>
    runInDurableObject(namespace().getByName(left), (_, { storage }) =>
      storage.kv.get("suspended"),
    );
  beforeEach(async () => {
    await server();
    await passed([left]);
    await rows("UPDATE platform_servers SET removed_at = NULL");
  });

  it("is there again when a pass brings the server back", async () => {
    await namespace().getByName(left).platformSuspend(true, operator);
    await due();
    await alarm();
    expect(await gone()).toBe(true);
    listed = [present, left];
    await pass();
    expect((await read()).guild).toBe(left);
    expect(await paused()).toBe(start);
    expect(await entry()).toMatchObject({ deletedAt: null });
    await namespace().getByName(left).platformSuspend(false, operator);
    await evictDurableObject(namespace().getByName(left));
    expect(await paused()).toBeUndefined();
  });

  it("answers the first press before any pass", async () => {
    await namespace().getByName(left).platformLeave(operator);
    await namespace().getByName(left).platformLeaveEnded();
    await due();
    await alarm();
    expect(await gone()).toBe(true);
    expect(JSON.stringify(await press())).toContain(SERVER_PAUSED);
    expect(await paused()).toBe(start);
  });

  it("is not made up for a server that had none", async () => {
    await due();
    await alarm();
    expect(await gone()).toBe(true);
    expect(await paused()).toBeUndefined();
    expect(JSON.stringify(await press())).not.toContain(SERVER_PAUSED);
  });
});

describe("shared equipment", () => {
  const pool = () => env.EQUIPMENT_POOLS.getByName("shared");
  const counts = () =>
    runInDurableObject(pool(), (_, { storage: { sql } }) => ({
      members: sql.exec("SELECT guild_id FROM members").toArray().length,
      rings: sql.exec("SELECT id FROM rings").toArray().length,
      actors: sql
        .exec<{ actor_id: string | null }>(
          "SELECT actor_id FROM history ORDER BY hollow_id",
        )
        .toArray()
        .map((row) => row.actor_id),
    }));
  const other = "300000000000000002";
  beforeEach(async () => {
    await runInDurableObject(pool(), (_, { storage: { sql } }) => {
      sql.exec("INSERT INTO pool (id, owner, revision) VALUES (1, ?, 1)", left);
      sql.exec("INSERT INTO members VALUES (?), (?)", left, second);
      sql.exec("INSERT INTO rings (id, enabled) VALUES ('half', 1)");
      sql.exec(
        "INSERT INTO history (hollow_id, generation, actor_id) VALUES ('half', 1, ?), ('three', 1, ?)",
        person,
        other,
      );
    });
  });

  it("stays for the others when its owner goes, and goes with the last", async () => {
    await pool().leaveForGood(left, [person]);
    await pool().leaveForGood(left, [person]);
    expect(await counts()).toEqual({
      members: 1,
      rings: 1,
      actors: [null, other],
    });
    await pool().leaveForGood(second, [other]);
    expect(await counts()).toEqual({ members: 0, rings: 0, actors: [] });
  });

  it("goes when the last living server leaves by itself after its owner went", async () => {
    await pool().leaveForGood(left, [person]);
    await pool().detach(second);
    expect(await counts()).toEqual({ members: 0, rings: 0, actors: [] });
  });

  it("stays when everybody leaves while its owner is there", async () => {
    await pool().detach(second);
    await pool().detach(left);
    expect(await counts()).toEqual({
      members: 0,
      rings: 1,
      actors: [person, other],
    });
  });

  it("stays with its owner when another server goes", async () => {
    await pool().leaveForGood(second, [other]);
    expect(await counts()).toEqual({
      members: 1,
      rings: 1,
      actors: [person, null],
    });
  });
});

describe("other objects of the class", () => {
  it.each(["member-directory", "label-directory"])(
    "%s never deletes itself",
    async (name) => {
      await runInDurableObject(
        namespace().getByName(name),
        async (_, { storage }) => {
          storage.kv.put("absent-since", 1);
          storage.kv.put("deletion-floor", 1);
          storage.kv.put("deletion", {
            since: 1,
            step: "store",
            files: 0,
            next: 0,
          });
          storage.kv.put("kept", true);
          expect(deletable(name, storage.kv)).toBe(false);
          await storage.setAlarm(Date.now());
        },
      );
      await alarm(name);
      expect(
        await runInDurableObject(namespace().getByName(name), (_, state) =>
          state.storage.kv.get("kept"),
        ),
      ).toBe(true);
    },
  );

  it("a review server never deletes itself", async () => {
    expectLogs("team_logos_move_failed");
    const review = env.REVIEW_WORKSHOPS.getByName(left);
    await runInDurableObject(review, async (_, { storage }) => {
      storage.kv.put("guild-id", left);
      storage.kv.put("absent-since", 1);
      storage.kv.put("deletion-floor", 1);
      storage.kv.put("deletion", {
        since: 1,
        step: "store",
        files: 0,
        next: 0,
      });
      await storage.setAlarm(Date.now());
    });
    expect(
      await runInDurableObject(review, async (instance, { storage }) => {
        // Its own alarm clears the demo; the server's alarm must not either.
        await Workshop.prototype.alarm.call(instance);
        return storage.kv.get("guild-id");
      }),
    ).toBe(left);
  });
});
