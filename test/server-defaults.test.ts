import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { Profiles } from "../src/profiles";
import type { RinkFeed } from "../src/stick-puck/feed";
import { directoryWake, requestDirectory } from "../src/team/league/directory";
import { teamModule } from "../src/team/module";
import { admin, guildId, namespace } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
it("applies server choices to unassigned and new teams, preserves explicit choices and restores inheritance", async () => {
  const stub = namespace().getByName("server-defaults");
  const add = (name: string) =>
    runInDurableObject(stub, (_, state) =>
      new Profiles(state.storage.sql).saveTeam({ name }),
    );
  const first = await add("First");
  const second = await add("Second");
  const league = (payload: object) =>
    stub.teamLeagueSourceSet(admin, {
      requestId: crypto.randomUUID(),
      ...payload,
    });
  const book = (payload: object) =>
    stub.submitTeam(admin, {
      requestId: crypto.randomUUID(),
      action: "team-rulebook-set",
      ...payload,
    });
  for (const rulebook of ["khl", "usah"])
    expect(
      await book({ action: "rulebooks-set", rulebook, enabled: true }),
    ).toHaveProperty("result");
  await league({ teamId: second, source: "none" });
  await book({ teamId: second, rulebook: "usah", expectedVersion: 0 });
  const save = {
    scope: "server",
    source: "khl",
    expectedVersion: 0,
    requestId: crypto.randomUUID(),
  };
  expect(await league(save)).toHaveProperty("result");
  expect(await league(save)).toHaveProperty("result");
  const defaults = { scope: "server", rulebook: "khl", expectedVersion: 0 };
  const results = await Promise.all([
    book(defaults),
    book({ ...defaults, rulebook: "usah" }),
  ]);
  expect(results.filter((r) => "result" in r)).toHaveLength(1);
  const selected = results[0] && "result" in results[0] ? "khl" : "usah";
  const third = await add("Third");
  await evictDurableObject(stub);
  const view = await stub.teamLeagueSources(admin);
  for (const id of [first, third]) {
    expect(view?.teams.find((t) => t.id === id)).toMatchObject({
      source: "khl",
      inherited: true,
    });
    expect(view?.rulebooks.teams.find((t) => t.id === id)).toMatchObject({
      rulebook: selected,
      inherited: true,
    });
  }
  expect(view?.teams.find((t) => t.id === second)).toMatchObject({
    source: "none",
    inherited: false,
  });
  expect(view?.rulebooks.teams.find((t) => t.id === second)).toMatchObject({
    rulebook: "usah",
    inherited: false,
  });
  await league({ teamId: second, source: "default" });
  await book({ teamId: second, rulebook: "default", expectedVersion: 1 });
  expect(
    (await stub.teamLeagueSources(admin))?.teams.every((t) => t.inherited),
  ).toBe(true);
  expect(
    (await stub.teamLeagueSources(admin))?.rulebooks.teams.every(
      (t) => t.inherited,
    ),
  ).toBe(true);
  expect(
    await book({ action: "rulebooks-set", rulebook: selected, enabled: false }),
  ).toHaveProperty("error");
  expect(
    await league({ scope: "server", source: "none", expectedVersion: 0 }),
  ).toHaveProperty("error");
});
it("reads the directory before a team exists, rejects stale options and links only a known season", async () => {
  const stub = namespace().getByName("directory-teams");
  await stub.bootstrap(guildId);
  await stub.teamLeagueSourceSet(admin, {
    requestId: crypto.randomUUID(),
    scope: "server",
    source: "khl",
    expectedVersion: 0,
  });
  const sent = await runInDurableObject(stub, async (_, state) => {
    const sent = { id: "", key: "" };
    const core = {
      storage: state.storage,
      league: {
        guildId: "g",
        fetch: "full",
        feed: () => ({
          request: async (_: string, id: string, req: { key: string }) => {
            sent.id = id;
            sent.key = req.key;
          },
        }),
      },
    } as unknown as Core;
    expect(directoryWake(core, 100)).toEqual([100]);
    await requestDirectory(core, "full", 100);
    await requestDirectory(core, "full", 101);
    return sent;
  });
  expect(sent.key).toBeTruthy();
  const reply = {
    key: sent.key,
    status: 200,
    body: '<a href="/team/22/home">Ice &amp; Fire</a><a href="/team/23/home?season=2143">Bears</a><a href="/team/22/home">Home</a>',
    fromCache: false,
    fetchedAt: 100,
  };
  await stub.leagueResponse(sent.id, reply);
  await stub.leagueResponse(sent.id, reply);
  const options = (await stub.teamLogos(admin)).leagueOptions;
  expect(options?.teams.map((t) => t.name)).toEqual(["Bears", "Ice & Fire"]);
  const create = (key: string) =>
    stub.profileMutation(admin, {
      action: "team-save",
      name: "Wrong",
      leagueTeam: key,
      requestId: crypto.randomUUID(),
    });
  for (const team of options?.teams ?? []) await create(team.key);
  expect((await stub.teams(admin)).map((t) => t.name).sort()).toEqual([
    "Bears",
    "Ice & Fire",
  ]);
  await runInDurableObject(stub, async (instance) => {
    await expect(
      instance.profileMutation(admin, {
        action: "team-save",
        leagueTeam: "gone",
        requestId: crypto.randomUUID(),
      }),
    ).rejects.toThrow("Choose a team");
  });
  expect((await stub.teamLogos(admin)).leagueOptions?.teams).toEqual([]);
  expect(
    (await stub.syncHistory(admin)).find((s) => s.task === "Team directory")
      ?.attempts,
  ).toHaveLength(1);
  await runInDurableObject(stub, (_, state) =>
    expect(
      state.storage.sql
        .exec("SELECT league_team_ref FROM team_league_links")
        .toArray(),
    ).toEqual([{ league_team_ref: "23" }]),
  );
});
it("keeps a bounded log for each rink and activity even when the schedule does not change", async () => {
  const feed = env.RINK_FEEDS.getByName(
    "seattle",
  ) as DurableObjectStub<RinkFeed>;
  await runInDurableObject(feed, (_, state) => {
    const sql = state.storage.sql;
    for (const kind of ["drop-in", "stick-puck"]) {
      sql.exec(
        "INSERT OR IGNORE INTO rink_kinds(rink_id,kind) VALUES ('a',?)",
        kind,
      );
      for (let i = 1; i <= 22; i++)
        sql.exec(
          "UPDATE rink_kinds SET last_attempt=?,last_error=? WHERE rink_id='a' AND kind=?",
          i,
          i === 22 ? "failed" : null,
          kind,
        );
    }
  });
  await evictDurableObject(feed);
  const rows = await feed.fetchHistory();
  for (const kind of ["drop-in", "stick-puck"]) {
    const attempts = rows.filter((r) => r.source === "a" && r.kind === kind);
    expect(attempts).toHaveLength(20);
    expect(attempts[0]?.failed).toBe(1);
    expect(attempts[1]?.failed).toBe(0);
  }
});

it("reports roster retries without exposing provider data and keeps the last member pass", async () => {
  const stub = namespace().getByName("sync-reasons");
  await runInDurableObject(stub, (_, state) => {
    state.storage.kv.put("member-sync", { completedAt: 12345 });
    state.storage.sql.exec(`
      INSERT INTO league_jobs(id,kind,due_at,updated_at) VALUES ('test','roster',400,100);
      INSERT INTO league_sync_log(job_id,kind,outcome,detail,at) VALUES
        ('test','roster','retry','{"error":"https://private.invalid/secret"}',90),
        ('test','roster','retry','{"error":"roster: player 888888 position unknown"}',100);
    `);
  });
  const history = await stub.syncHistory(admin);
  expect(history.find((row) => row.task === "Members")?.attempts[0]?.at).toBe(
    12345,
  );
  const attempts = history.find((row) => row.task === "Roster")?.attempts;
  expect(attempts?.[0]).toMatchObject({
    outcome: "Retrying",
    retryAt: 400000,
    reason: "Missing or unrecognized player position",
  });
  expect(attempts?.[1]?.retryAt).toBeUndefined();
  expect(JSON.stringify(history)).not.toMatch(/888888|private.invalid/);
});
