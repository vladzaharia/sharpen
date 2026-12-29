import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { knownSlotHealth } from "../src/channel-permissions";
import { SERVER_PAUSED } from "../src/copy";
import { CHANNEL_SLOTS, MODULE_IDS } from "../src/core/module-registry";
import { cleanSummary, HEARTBEAT_MS, SUMMARY_KEYS } from "../src/core/platform";
import { recordVerified } from "../src/core/slots";
import source from "../src/workshop.ts?raw";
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
    if (String(input).endsWith("/applications/@me"))
      return Response.json({ id: "100000000000000001" });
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

/** Servers the directory already lists as Discord names them, so a pass has no reason to wake them: a full page here would otherwise start 200 servers. */
const known = (list: string[]) =>
  runInDurableObject(directory(), (_, state) => {
    for (const id of list)
      state.storage.sql.exec(
        "INSERT OR IGNORE INTO platform_servers (guild_id, name, icon, installed_at, updated_at) VALUES (?, ?, NULL, 0, 0)",
        id,
        `Club ${id}`,
      );
  });

describe("the summary has no member field", () => {
  it("lists counts and flags only", () => {
    expect([...SUMMARY_KEYS].sort()).toEqual(
      [
        "cantPost",
        "noticesRetrying",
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
        [
          "platform_servers",
          "platform_sync",
          "platform_audit",
          "platform_deletions",
          "platform_credits",
          "platform_who_comes",
        ].map(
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
        "deleted_at",
        "deletion_hold_at",
        "deletion_hold_by",
        "deletion_hold_reason",
        "deletion_waiting_at",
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
      platform_deletions: [
        "deleted_at",
        "files",
        "granted_at",
        "guild_id",
        "left_at",
        "rows",
        "tables",
      ],
      platform_credits: ["granted", "guild_id", "left_at", "month", "used"],
      platform_who_comes: ["at", "body", "guild_id"],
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
      [...SUMMARY_KEYS, "suspended", "honeEnabled", "deletionDue"].sort(),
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
  it("wakes a listed server only when it is new or its name changed", async () => {
    const brand = (id: string) =>
      runInDurableObject(namespace().getByName(id), (_, state) =>
        state.storage.kv.get<{ name: string }>("server-brand"),
      );
    const forget = (id: string) =>
      runInDurableObject(namespace().getByName(id), (_, state) => {
        state.storage.kv.delete("server-brand");
      });
    listing([A]);
    await pass();
    expect((await brand(A))?.name).toBe(`Club ${A}`);
    // Listed again as it was: the server is not called, so what it holds is untouched.
    await forget(A);
    await pass();
    expect(await brand(A)).toBeUndefined();
    expect((await server(A))?.last_seen_gen).toBe(2);
    // A new name reaches it.
    outbound.mockImplementation(async (input) =>
      Response.json(
        String(input).endsWith("/applications/@me")
          ? { id: "100000000000000001" }
          : [{ id: A, name: "Renamed", icon: null }],
      ),
    );
    await pass();
    expect((await brand(A))?.name).toBe("Renamed");
    // A server marked removed is called when it is seen again.
    listing([B]);
    await pass();
    listing([A, B]);
    outbound.mockImplementation(async (input) =>
      Response.json(
        String(input).endsWith("/applications/@me")
          ? { id: "100000000000000001" }
          : [
              { id: A, name: "Renamed", icon: null },
              { id: B, name: `Club ${B}`, icon: null },
            ],
      ),
    );
    await forget(A);
    await pass();
    expect((await brand(A))?.name).toBe("Renamed");
  });
  it("marks nothing when a pass fails, even partway", async () => {
    listing([A, B]);
    await pass();
    // First page full, second page fails: the pass is not complete.
    const full = ids(0, 200);
    await known(full);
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
  });
  it("continues the same pass after a restart, and a page delivered twice changes nothing", async () => {
    const first = ids(0, 200);
    const second = ids(200, 3);
    await known(first);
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
  });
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
  /** The directory has a row for the server, as its first heartbeat or pass makes it. */
  const listed = () => directory().reportSummary(guildId, {});
  it("refuses interactions with a private message that has a control", async () => {
    await workshop().bootstrap(guildId);
    await listed();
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
    await listed();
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
    await listed();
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
    expect(audit.map((entry) => entry.action)).toEqual(["suspend", "resume"]);
    expect(audit.every((entry) => entry.operator_id === operator)).toBe(true);
  });
  it("retries failed posts and notices, keeps each attempt count, and leaves expired posts", async () => {
    await workshop().bootstrap(guildId);
    await listed();
    const sql = (query: string, ...bindings: unknown[]) =>
      runInDurableObject(workshop(), (_, state) =>
        state.storage.sql.exec(query, ...bindings).toArray(),
      );
    await sql(
      "INSERT INTO notices (id, user_id, message, next_attempt, attempts) VALUES ('n1', ?, '{}', 9999999999999, 3)",
      operator,
    );
    expect((await workshop().platformSummary()).noticesRetrying).toBe(1);
    expect(await workshop().platformRetry("notices", operator)).toEqual({
      retried: 1,
    });
    const [notice] = (await sql(
      "SELECT attempts, next_attempt FROM notices WHERE id = 'n1'",
    )) as { attempts: number; next_attempt: number }[];
    expect(notice?.attempts).toBe(3);
    expect(notice?.next_attempt).toBeLessThanOrEqual(Date.now());
    const now = Date.now();
    for (const [id, expires] of [
      ["live", now + 60_000],
      ["gone", now - 60_000],
    ] as const)
      await sql(
        `INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, active, last_error)
         VALUES (?, 'x', '100000000000000777', ?, ?, 0, 0, 'failed')`,
        id,
        expires,
        now - 120_000,
      );
    expect((await workshop().platformSummary()).failedPosts).toBe(1);
    expect(await workshop().platformRetry("posts", operator)).toEqual({
      retried: 1,
    });
    expect(
      await sql("SELECT id FROM posts WHERE active = 0 AND id = 'gone'"),
    ).toHaveLength(1);
  });
});

describe("a directory row", () => {
  it("marks a server that only a heartbeat has seen when a later complete pass does not list it", async () => {
    listing([A]);
    await pass();
    await directory().reportSummary(B, {});
    vi.setSystemTime(Date.now() + 1000);
    listing([A]);
    await pass();
    expect((await server(B))?.removed_at).not.toBeNull();
  });
  /** The message of the error a call throws, caught in the object: a rejection over RPC surfaces as an uncaught exception. */
  const refusal = (
    stub: () => ReturnType<typeof workshop>,
    call: string,
    ...args: unknown[]
  ) =>
    runInDurableObject(stub(), async (instance) => {
      try {
        await (
          instance as unknown as Record<string, (...a: unknown[]) => unknown>
        )[call]?.(...args);
        return null;
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    });
  it("is not made by a suspend of a server the directory does not know", async () => {
    await workshop().bootstrap(guildId);
    expect(await refusal(workshop, "platformSuspend", true, operator)).toBe(
      "Choose a Discord server.",
    );
    expect(
      await rows("SELECT * FROM platform_servers WHERE guild_id = ?", guildId),
    ).toHaveLength(0);
  });
  it("refuses a report or an action at a server that is not the directory, and an unknown action", async () => {
    expect(await refusal(workshop, "reportSummary", A, {})).toBe(
      "Unknown action.",
    );
    expect(
      await refusal(directory, "recordPlatformAction", {
        operatorId: operator,
        action: "anything",
        guildId: A,
      }),
    ).toBe("Unknown action.");
    expect(await refusal(workshop, "platformSuspend", "yes", operator)).toBe(
      "Unknown action.",
    );
  });
  it("starts a pass with its generation kept, so a crash before the first page leaves it continued", async () => {
    await directory().bootstrapGuildDirectory();
    listing(new Error("down"));
    await runInDurableObject(directory(), (_, state) =>
      state.storage.kv.put("guild-sync", { after: "", next: 0, error: null }),
    );
    await runDurableObjectAlarm(directory());
    const [open] = await rows<{ gen: number }>("SELECT gen FROM platform_sync");
    const job = await runInDurableObject(directory(), (_, state) =>
      state.storage.kv.get<{ gen?: number }>("guild-sync"),
    );
    expect(job?.gen).toBe(open?.gen);
  });
});

describe("slot counts", () => {
  const channel = "100000000000000555";
  it("count what the settings page reads, not channels held until the scrub", async () => {
    await workshop().bootstrap(guildId);
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.put("settings", { announcementChannelId: channel });
    });
    // Stored and not yet verified: nothing is missing and nothing cannot post.
    let summary = await workshop().platformSummary();
    expect(summary.missingSlots).toBe(0);
    expect(summary.cantPost).toBe(0);
    await runInDurableObject(workshop(), (_, state) => {
      recordVerified(state.storage, [channel]);
      state.storage.kv.put("slot-health:sharpening.sessions:", "missing");
      state.storage.kv.put("slot-health:core.announcements:", "cant-post");
    });
    const expected = await runInDurableObject(workshop(), (_, state) => {
      const states = CHANNEL_SLOTS.map((slot) =>
        knownSlotHealth({ storage: state.storage }, slot.id),
      );
      return {
        missing: states.filter((value) => value === "missing").length,
        cant: states.filter((value) => value === "cant-post").length,
      };
    });
    summary = await workshop().platformSummary();
    expect(summary.missingSlots).toBe(expected.missing);
    expect(summary.cantPost).toBe(expected.cant);
    expect(expected.missing + expected.cant).toBeGreaterThan(0);
    // A stored channel Discord refused reads as Can't post, as it does on the settings page.
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.delete("slot-verified");
      state.storage.kv.put("slot-refused", { [channel]: Date.now() });
    });
    expect((await workshop().platformSummary()).cantPost).toBeGreaterThan(0);
  });
});

describe("a paused server", () => {
  /** Every method that only reads or answers, with the reason it stays open. */
  const OPEN: Record<string, string> = {
    resolveLabel: "read",
    labelInventory: "read",
    labelDetails: "read",
    serverBrand: "read",
    signInIdentity: "read of the member's existing profile",
    profile: "read; creates only the asker's own empty profile",
    profilePositions: "read",
    profileDirectory: "read",
    registeredDirectory: "read of registered profiles",
    teams: "read",
    teamFacts: "read",
    postExample: "read",
    profileTeams: "read",
    teamLogos: "read",
    logoState: "read",
    leagueLogoOffered: "read",
    logoUsed: "read",
    logoImage: "read",
    teamLinks: "read",
    teamRules: "read",
    teamRefusal: "read",
    teamLeague: "read",
    teamLeagueSources: "read",
    teamLeagueLinks: "read; the host of each link, never the link",
    teamSeason: "read",
    teamMe: "read",
    gamedayToday: "read",
    gamedayGame: "read",
    gamedayHome: "read",
    gamedayCalendar: "read",
    mobileAgenda: "read of the signed-in person's schedule",
    gamedayPlayers: "read",
    gamedayRules: "read",
    gamedayDiscipline: "read",
    player: "read",
    extraUsage: "read of the signed-in payer's credit activity",
    gamedayDuties: "read",
    gamedaySubs: "read",
    gamedayWaitlist: "read",
    lineupChannel: "read",
    gamedayEvents: "read",
    playerPhone: "read",
    messageTeammate: "write",
    playerReliability: "read",
    personPhone: "read",
    teamOverview: "read",
    teamOverviewGames: "read",
    teamGames: "read",
    teamGamesView: "read",
    teamRink: "read",
    teamGame: "read",
    teamDiscipline: "read",
    teamSuspensions: "read",
    profileDiscipline: "read",
    teamPlayers: "read",
    peopleList: "read",
    peoplePerson: "read",
    peopleMatches: "read",
    teamJoinPeople: "read",
    teamJoinPreview: "read",
    teamPage: "read",
    sharpeningSessions: "read",
    eventRoster: "read",
    liveRoster: "read",
    timeZone: "read",
    equipmentDescriptor: "read",
    authorized: "read",
    access: "read",
    accessTiers: "read",
    tours: "read",
    apps: "read",
    schedulingView: "read",
    officeHome: "read without equipment sync while paused",
    syncHistory: "read",
    settingsRead: "read",
    setupRead: "read",
    profileModules: "read",
    storedSettings: "read",
    dashboard: "read",
    sharpenerDashboard: "read",
    sharpeningReport: "read",
    sharpeningCounts: "read",
    readGuildActor: "read",
    guildLists: "read",
    sessionServers: "read",
    lookupAbsent: "read",
    claimListing: "sign-in state, not the server's data",
    takeLookup: "sign-in state, not the server's data",
    settleLookup: "sign-in state, not the server's data",
    rememberAbsent: "sign-in state, not the server's data",
    bootstrap: "platform: records the server's own id and name",
    bootstrapGuildDirectory: "platform: the directory's own pass",
    ensureBootstrapped: "platform: records the server's own id",
    forgetServer: "platform: the bot left",
    platformGone: "platform: the directory's write",
    platformPaused: "platform: the directory's answer to a server",
    platformDeletionAsk: "platform: the directory's answer to a server",
    platformDeleted: "platform: the directory's write",
    platformDeletionStopped: "platform: the directory's write",
    platformWhoComes: "platform: the directory's write",
    platformHoldDeletion: "platform: the directory's write",
    forgetLabels: "label routing lives in the label object, not a server",
    reportSummary: "platform: the directory's write",
    recordPlatformAction: "platform: the directory's write",
    platformFilmWork: "platform: the directory's write",
    recordOperatorAdmin: "platform: the directory's write",
    platformSummary: "platform: read",
    platformPeople: "platform: read of counts, no names",
    platformServers: "platform: the directory's read",
    platformServer: "platform: the directory's read",
    platformRatingServers: "platform: the directory's read",
    platformRatings: "platform: read of ratings, no names",
    platformAudit: "platform: the directory's read",
    platformMinimums: "platform: the directory's read",
    platformAppVersions: "platform: the directory's read",
    platformSetMinimum: "platform: the directory's write",
    platformCorrectBuild: "platform: the directory's write",
    platformSeeBuild: "platform: the directory's write",
    platformRemoved: "platform: the directory's write",
    platformSuspend: "platform: an operator must be able to resume",
    platformHone: "platform: an operator can set server access while paused",
    platformCredits: "platform: read of credit usage and charges",
    platformGrant:
      "platform: an operator can fund an account without starting work",
    platformFilmCharges: "platform: read of unresolved holds",
    platformReconcileFilm:
      "platform: closes a failed charge without starting work",
    platformRetry: "platform: an operator's action",
    platformFindPeople: "platform: an operator's recorded search",
    platformForgetLook: "platform: read of what leaving out would clear",
    platformForget: "platform: an operator's deletion on request",
    platformOpposedGames: "platform: read of the games against other teams",
    platformForgetOther: "platform: an operator's removal on request",
    platformForgetAudit: "platform: the directory's write",
    platformRemoveFind: "platform: an operator's recorded search",
    platformRemoveLook: "platform: read of what a removal would clear",
    platformRemoval: "platform: read of how far a removal is",
    platformRemovePerson: "platform: an operator's removal on request",
    platformRemovedPerson: "platform: the directory's write",
    platformLeave: "platform: Remove pauses the server itself",
    platformLeaveEnded: "platform: Remove ends",
    alarm: "answers the pause itself: no ticks and no alarm",
    claimSignInHandoff: "one-use handoff in the session directory",
    rememberSessionServers: "sign-in state, not the server's data",
    forgetSessionServers: "sign-in state: signing out must work",
    claimLabel: "label routing lives in the label object, not a server",
    claimLabels: "label routing lives in the label object, not a server",
    logoBudgetHold: "logo places held for every server live in one object",
    logoBudgetFree: "logo places held for every server live in one object",
    logoRelease: "gives back a place this server already held",
    submitTour: "one person's tour state",
    leagueResponse: "data the server holds for the league feed",
    joinView:
      "read; creates only the asker's own empty profile and ends run-out requests",
    joinRequests: "read; ends run-out requests",
    forgetAsks:
      "account deletion: the person's own ledgers, no server's records",
  };
  /** Gated, but a pause is a quiet no-op rather than an error. */
  const QUIET: Record<string, string> = {
    refreshEquipment:
      "a pool's notice is delivered again after the resume, not failed",
    sharpenAdded: "a paused server gets no hello",
  };
  // Only the session directory can redeem or save these, even if the
  // server is active. The same no-write assertion applies below.
  const sessionOnly = [
    "saveNativeApproval",
    "takeNativeApproval",
    "saveLinkTicket",
    "takeLinkTicket",
  ];
  const methods = () => {
    const start = source.indexOf("export class Workshop");
    const end = source.indexOf("\n}\n", start);
    return [
      ...source.slice(start, end).matchAll(/^ {2}(?:async )?([A-Za-z]\w*)\(/gm),
    ]
      .map((match) => match[1] as string)
      .filter((name) => name !== "constructor");
  };
  const moduleState = { action: "module-state" };
  const dmPress = {
    ...creation(),
    guild_id: undefined,
    member: undefined,
    type: 3,
    user: { id: "100000000000000321", username: "Skater" },
    data: { custom_id: `tm:dm:${guildId}:-:claim` },
  };
  const snapshot = (state: DurableObjectState) =>
    JSON.stringify({
      kv: [...state.storage.kv.list()],
      sql: state.storage.sql
        .exec<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name",
        )
        .toArray()
        .map((table) => [
          table.name,
          state.storage.sql.exec(`SELECT * FROM "${table.name}"`).toArray(),
        ]),
    });

  it("refuses every public method that writes or sends, and stores and sends nothing", async () => {
    const names = methods();
    expect(names.length).toBeGreaterThan(50);
    for (const name of [
      ...Object.keys(OPEN),
      ...Object.keys(QUIET),
      ...sessionOnly,
    ])
      expect(names, `${name} is no longer a method`).toContain(name);
    const gated = names.filter((name) => !(name in OPEN));
    expect(gated).toEqual(expect.arrayContaining(["handle", "mutate"]));
    await workshop().bootstrap(guildId);
    await directory().reportSummary(guildId, {});
    await workshop().platformSuspend(true, operator);
    outbound.mockClear();
    const refused: string[] = [];
    for (const name of gated) {
      const outcome = await runInDurableObject(
        workshop(),
        async (instance, state) => {
          const before = snapshot(state);
          const call = (
            instance as unknown as Record<string, (...a: unknown[]) => unknown>
          )[name] as (...a: unknown[]) => unknown;
          let text: string;
          try {
            text = JSON.stringify(
              (await call.call(
                instance,
                name === "handleDm" ? dmPress : creation(),
                moduleState,
                moduleState,
                ...(name === "honePanel" ? [moduleState] : []),
              )) ?? null,
            );
          } catch (error) {
            text = error instanceof Error ? error.message : String(error);
          }
          return { text, same: snapshot(state) === before };
        },
      );
      if (name in QUIET) expect(outcome.text, name).toBe("null");
      else if (name === "honeLifecycle")
        expect(outcome.text, name).toBe(JSON.stringify({ state: "missing" }));
      // The runner reads a plain no, and stops.
      else if (name === "honeBodies") expect(outcome.text, name).toBe("false");
      else if (name === "honeAgain")
        expect(outcome.text, name).toBe(JSON.stringify({ over: true }));
      else if (sessionOnly.includes(name))
        expect(outcome.text, name).toContain("Unknown action");
      else expect(outcome.text, name).toContain(SERVER_PAUSED);
      expect(outcome.same, `${name} stored something`).toBe(true);
      refused.push(name);
    }
    expect(refused.length).toBeGreaterThan(15);
    expect(outbound).not.toHaveBeenCalled();
  });
  it("stores nothing when a paused server is read", async () => {
    await workshop().bootstrap(guildId);
    await directory().reportSummary(guildId, {});
    await workshop().platformSuspend(true, operator);
    outbound.mockClear();
    const same = await runInDurableObject(
      workshop(),
      async (instance, state) => {
        const before = snapshot(state);
        instance.signInIdentity(admin);
        await instance.mobileAgenda(admin, "player");
        await instance.mobileAgenda(admin, "gameday");
        await instance.registeredDirectory(admin);
        await instance.officeHome(admin);
        await instance.settingsRead(admin, guildId);
        await instance.dashboard(admin, guildId);
        await instance.equipmentDescriptor(admin, guildId);
        return snapshot(state) === before;
      },
    );
    expect(same).toBe(true);
    expect(outbound).not.toHaveBeenCalled();
  });
  it("links its message to the server, so a member can open it", async () => {
    await workshop().bootstrap(guildId);
    await directory().reportSummary(guildId, {});
    await workshop().platformSuspend(true, operator);
    const reply = JSON.stringify(
      await workshop().handle(creation(), "https://sharpen.example"),
    );
    expect(reply).toContain("Open Sharpen");
    expect(reply).toContain("https://sharpen.example");
    expect(reply).toContain(guildId);
    expect(reply).not.toContain("/dashboard");
  });
  it("does not write the last interaction for an autocomplete", async () => {
    await workshop().bootstrap(guildId);
    await workshop().handle({
      ...creation(),
      type: 4,
      data: { name: "sharpen" },
    });
    expect(
      await runInDurableObject(workshop(), (_, state) =>
        state.storage.kv.get("last-interaction"),
      ),
    ).toBeUndefined();
  });
});
