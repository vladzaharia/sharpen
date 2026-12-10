import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { SERVER_PAUSED } from "../src/copy";
import { MODULE_IDS } from "../src/core/module-registry";
import { cleanSummary, HEARTBEAT_MS, SUMMARY_KEYS } from "../src/core/platform";
import {
  admin,
  creation,
  due,
  guildId,
  namespace,
  nextId,
  registeredHandle,
  workshop,
} from "./helpers";
import { outbound } from "./setup";

const directory = () => namespace().getByName("member-directory");
const operator = "100000000000000900";
const A = "100000000000000011";
const B = "100000000000000012";

const rows = <T>(sql: string, ...bindings: unknown[]) =>
  runInDurableObject(directory(), (_, state) =>
    state.storage.sql
      .exec<Record<string, SqlStorageValue>>(sql, ...bindings)
      .toArray(),
  ) as Promise<T[]>;
const server = async (id: string) =>
  (
    await rows<{ removed_at: number | null; last_seen_gen: number | null }>(
      "SELECT removed_at, last_seen_gen FROM platform_servers WHERE guild_id = ?",
      id,
    )
  )[0];

/** Discord lists these servers, one page of at most 200. */
const listing = (...pages: (string[] | Error)[]) => {
  let page = 0;
  outbound.mockImplementation(async (input) => {
    if (!String(input).includes("/users/@me/guilds"))
      return new Response("{}", { status: 404 });
    const next = pages[Math.min(page++, pages.length - 1)];
    if (next instanceof Error) return new Response("{}", { status: 500 });
    return Response.json(
      (next ?? []).map((id) => ({ id, name: `Club ${id}`, icon: null })),
    );
  });
};
const pass = async (setup?: { after: string }) => {
  await directory().bootstrapGuildDirectory();
  await runInDurableObject(directory(), (_, state) => {
    const job = state.storage.kv.get<object>("guild-sync");
    state.storage.kv.put("guild-sync", {
      ...job,
      ...setup,
      next: 0,
    });
  });
  await runDurableObjectAlarm(directory());
};
const ids = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) =>
    String(200000000000000000n + BigInt(from + i)),
  );

describe("the summary has no member field", () => {
  it("lists counts and flags only", () => {
    expect([...SUMMARY_KEYS].sort()).toEqual(
      [
        "cantPost",
        "failedNotices",
        "failedPosts",
        "lastInteractionAt",
        "missingSlots",
        "modulesBroken",
        "modulesOn",
        "sessions",
        "teams",
      ].sort(),
    );
    const person =
      /user|member|avatar|email|message|text|nick|player|actor|by$|(^|_)id$/i;
    expect(SUMMARY_KEYS.filter((key) => person.test(key))).toEqual([]);
  });
  it("keeps the table to the server's own facts", async () => {
    const columns = Object.fromEntries(
      await Promise.all(
        ["platform_servers", "platform_sync", "platform_audit"].map(
          async (table) =>
            [
              table,
              (
                await rows<{ name: string }>(
                  `SELECT name FROM pragma_table_info('${table}')`,
                )
              )
                .map((c) => c.name)
                .sort(),
            ] as const,
        ),
      ),
    );
    expect(columns).toEqual({
      platform_servers: [
        "guild_id",
        "icon",
        "installed_at",
        "last_activity_at",
        "last_seen_gen",
        "name",
        "removed_at",
        "summary",
        "suspended_at",
        "suspended_by",
        "updated_at",
      ],
      platform_sync: ["finished_at", "gen", "started_at"],
      platform_audit: [
        "action",
        "at",
        "detail",
        "guild_id",
        "id",
        "operator_id",
      ],
    });
  });
  it("drops anything a caller adds", async () => {
    const dirty = {
      modulesOn: ["team", "nope"],
      sessions: 3,
      teams: -1,
      userId: "100000000000000004",
      name: "Skater",
      avatar: "abc",
      email: "a@b.c",
      message: "hello",
    };
    expect(Object.keys(cleanSummary(dirty)).sort()).toEqual(
      [...SUMMARY_KEYS].sort(),
    );
    await directory().reportSummary(A, dirty);
    const [row] = await rows<{ summary: string }>(
      "SELECT summary FROM platform_servers WHERE guild_id = ?",
      A,
    );
    expect(JSON.parse(row?.summary ?? "{}")).toEqual({
      ...cleanSummary({}),
      modulesOn: ["team"],
      sessions: 3,
    });
    expect(row?.summary).not.toMatch(
      /Skater|avatar|email|hello|100000000000000004/,
    );
  });
  it("is built by a server from counts and flags", async () => {
    await workshop().bootstrap(guildId);
    const summary = await workshop().platformSummary();
    expect(Object.keys(summary).sort()).toEqual(
      [...SUMMARY_KEYS, "suspended"].sort(),
    );
    expect(
      summary.modulesOn.every((id) =>
        (MODULE_IDS as readonly string[]).includes(id),
      ),
    ).toBe(true);
  });
});

describe("removal detection", () => {
  it("marks a server a complete pass did not list, and clears the mark when it is seen again", async () => {
    listing([A, B]);
    await pass();
    expect((await server(A))?.removed_at).toBeNull();
    expect((await server(B))?.removed_at).toBeNull();
    listing([A]);
    await pass();
    expect((await server(A))?.removed_at).toBeNull();
    expect((await server(B))?.removed_at).not.toBeNull();
    listing([A, B]);
    await pass();
    expect((await server(B))?.removed_at).toBeNull();
    const gens = await rows<{ finished_at: number | null }>(
      "SELECT finished_at FROM platform_sync ORDER BY gen",
    );
    expect(gens).toHaveLength(3);
    expect(gens.every((gen) => gen.finished_at !== null)).toBe(true);
  });
  it("marks nothing when a pass fails, even partway", async () => {
    listing([A, B]);
    await pass();
    // First page full, second page fails: the pass is not complete.
    const full = ids(0, 200);
    listing(full, new Error("down"));
    await pass();
    await pass();
    expect((await server(A))?.removed_at).toBeNull();
    expect((await server(B))?.removed_at).toBeNull();
    const [open] = await rows<{ finished_at: number | null }>(
      "SELECT finished_at FROM platform_sync ORDER BY gen DESC LIMIT 1",
    );
    expect(open?.finished_at).toBeNull();
    // A pass that fails on its first page marks nothing either.
    await runInDurableObject(directory(), (_, state) =>
      state.storage.kv.put("guild-sync", { after: "", next: 0, error: null }),
    );
    listing(new Error("down"));
    await pass();
    expect((await server(A))?.removed_at).toBeNull();
  }, 30_000);
  it("continues the same pass after a restart, and a page delivered twice changes nothing", async () => {
    const first = ids(0, 200);
    const second = ids(200, 3);
    listing(first, first, second);
    await pass();
    // The first page again, then the object restarts before the second.
    await pass({ after: "" });
    await evictDurableObject(directory());
    await pass();
    const [count] = await rows<{ n: number }>(
      "SELECT COUNT(*) AS n FROM platform_servers",
    );
    expect(count?.n).toBe(203);
    expect(
      await rows("SELECT gen, finished_at FROM platform_sync"),
    ).toHaveLength(1);
    expect(await server(second[0] as string)).toMatchObject({
      removed_at: null,
      last_seen_gen: 1,
    });
  }, 30_000);
});

describe("the heartbeat", () => {
  const tick = async () => {
    await workshop().bootstrap(guildId);
    outbound.mockImplementation(async () => Response.json([]));
    await runDurableObjectAlarm(workshop());
  };
  const updated = async () =>
    (
      await rows<{ updated_at: number }>(
        "SELECT updated_at FROM platform_servers WHERE guild_id = ?",
        guildId,
      )
    )[0]?.updated_at;
  it("reports after a tick, at most every 15 minutes", async () => {
    await tick();
    const first = await updated();
    expect(first).toBeDefined();
    vi.setSystemTime(Date.now() + HEARTBEAT_MS - 60_000);
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.setAlarm(Date.now()),
    );
    await runDurableObjectAlarm(workshop());
    expect(await updated()).toBe(first);
    vi.setSystemTime(Date.now() + 120_000);
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.setAlarm(Date.now()),
    );
    await runDurableObjectAlarm(workshop());
    expect(await updated()).toBeGreaterThan(first as number);
  });
  it("does not clear a removed mark, and a repeated report is one row", async () => {
    listing([A]);
    await pass();
    await directory().reportSummary(B, {});
    await directory().reportSummary(B, {});
    await directory().reportSummary(B, {});
    expect(await server(B)).toMatchObject({ removed_at: null });
    const [count] = await rows<{ n: number }>(
      "SELECT COUNT(*) AS n FROM platform_servers WHERE guild_id = ?",
      B,
    );
    expect(count?.n).toBe(1);
  });
});

describe("suspend", () => {
  it("refuses interactions with a private message that has a control", async () => {
    await workshop().bootstrap(guildId);
    await workshop().platformSuspend(true, operator);
    const reply = (await workshop().handle(creation())) as unknown as {
      type: number;
      data: { flags: number; components: unknown[] };
    };
    expect(reply.type).toBe(4);
    expect(reply.data.flags & 64).toBe(64);
    expect(JSON.stringify(reply)).toContain(SERVER_PAUSED);
    expect(JSON.stringify(reply)).toContain('"style":5');
    const typing = (await workshop().handle({
      ...creation(),
      type: 4,
      data: { name: "sharpen" },
    })) as unknown as { type: number };
    expect(typing.type).toBe(8);
    expect((await workshop().dashboard(admin)).sessions).toHaveLength(0);
    await workshop().platformSuspend(false, operator);
    await registeredHandle(creation());
    expect((await workshop().dashboard(admin)).sessions).toHaveLength(1);
  });
  it("stops ticks and keeps them stopped until resumed", async () => {
    const create = creation();
    await registeredHandle(create);
    outbound.mockImplementation(async () => Response.json({ id: nextId() }));
    await due();
    await workshop().platformSuspend(true, operator);
    expect(
      await runInDurableObject(workshop(), (_, state) =>
        state.storage.getAlarm(),
      ),
    ).toBeNull();
    outbound.mockClear();
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.setAlarm(Date.now()),
    );
    await runDurableObjectAlarm(workshop());
    expect(outbound).not.toHaveBeenCalled();
    await workshop().platformSuspend(false, operator);
    await due();
    await runDurableObjectAlarm(workshop());
    expect(outbound).toHaveBeenCalled();
  });
  it("is audited and marked in the directory, and repeating it is safe", async () => {
    await workshop().bootstrap(guildId);
    await workshop().platformSuspend(true, operator);
    await workshop().platformSuspend(true, operator);
    expect((await workshop().platformSummary()).suspended).toBe(true);
    const [row] = await rows<{ suspended_by: string; suspended_at: number }>(
      "SELECT suspended_by, suspended_at FROM platform_servers WHERE guild_id = ?",
      guildId,
    );
    expect(row?.suspended_by).toBe(operator);
    await workshop().platformSuspend(false, operator);
    const [after] = await rows<{ suspended_at: number | null }>(
      "SELECT suspended_at FROM platform_servers WHERE guild_id = ?",
      guildId,
    );
    expect(after?.suspended_at).toBeNull();
    const audit = await rows<{ action: string; operator_id: string }>(
      "SELECT action, operator_id FROM platform_audit ORDER BY id",
    );
    expect(audit.map((entry) => entry.action)).toEqual([
      "suspend",
      "suspend",
      "resume",
    ]);
    expect(audit.every((entry) => entry.operator_id === operator)).toBe(true);
  });
  it("retries failed posts and notices", async () => {
    await workshop().bootstrap(guildId);
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        "INSERT INTO notices (id, user_id, message, next_attempt, attempts) VALUES ('n1', ?, '{}', 9999999999999, 3)",
        operator,
      ),
    );
    expect((await workshop().platformSummary()).failedNotices).toBe(1);
    expect(await workshop().platformRetry("notices", operator)).toEqual({
      retried: 1,
    });
    expect((await workshop().platformSummary()).failedNotices).toBe(0);
  });
});
