import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  action,
  admin,
  creation,
  due,
  guildId,
  nextId,
  registeredHandle,
  reservations,
  workshop,
} from "./helpers";
import { expectLogs, outbound } from "./setup";
import { registerStubs, stubState } from "./team-stub";

let unregister = () => {};
beforeAll(() => {
  unregister = registerStubs();
});
afterAll(() => unregister());
beforeEach(() => {
  stubState.enabled = true;
});
afterEach(() => {
  stubState.enabled = false;
});

const teamRows = (kind: string) =>
  runInDurableObject(workshop(), (_instance, state) => {
    state.storage.sql.exec(
      "INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module) VALUES (?, ?, ?, ?, 0, 0, 'team')",
      nextId(),
      kind,
      nextId(),
      Date.now() + 86_400_000,
    );
    state.storage.sql.exec(
      "INSERT INTO notices (id, user_id, message, next_attempt) VALUES (?, ?, '{}', ?)",
      nextId(),
      nextId(),
      Date.now() + 86_400_000,
    );
  });
const teamPosts = () =>
  runInDurableObject(workshop(), (_instance, state) =>
    state.storage.sql
      .exec<{ kind: string; attempts: number; last_error: string | null }>(
        "SELECT kind, attempts, last_error FROM posts WHERE module = 'team'",
      )
      .toArray(),
  );
const teamRows2 = () =>
  runInDurableObject(workshop(), (_instance, state) =>
    state.storage.sql
      .exec<{ attempts: number; next_attempt: number }>(
        "SELECT attempts, next_attempt FROM posts WHERE module = 'team'",
      )
      .toArray(),
  );
const sessionPost = (id: string) =>
  runInDurableObject(
    workshop(),
    (_instance, state) =>
      state.storage.sql
        .exec<{ message_id: string | null; active: number }>(
          "SELECT message_id, active FROM posts WHERE id = ?",
          id,
        )
        .toArray()[0],
  );
const alarm = () =>
  runInDurableObject(workshop(), (_instance, state) =>
    state.storage.getAlarm(),
  );
const posted = () =>
  outbound.mockImplementation(async () => Response.json({ id: nextId() }));

describe("failure isolation", () => {
  it("sharpening survives a broken team module", async () => {
    expectLogs(
      "module_migration_failed",
      "module_tick_failed",
      "module_wake_failed",
      "post_render_failed",
      "module_route_failed",
    );
    await workshop().profileDirectory(admin);
    await runInDurableObject(workshop(), (_instance, state) => {
      expect(state.storage.kv.get("module-broken:team")).toBe(
        "team-0001-broken",
      );
    });
    await teamRows("team-card");
    await teamRows("team-render");
    posted();
    const create = creation();
    await registeredHandle(create);
    await registeredHandle(action(create.id, "book"));
    expect(await reservations(create.id)).toHaveLength(1);
    expect((await workshop().dashboard(admin)).sessions).toHaveLength(1);
    await due();
    await runDurableObjectAlarm(workshop());
    expect((await sessionPost(create.id))?.message_id).toBeTruthy();
    await evictDurableObject(workshop());
    await registeredHandle(action(create.id, "cancel"));
    expect(await reservations(create.id)).toHaveLength(0);
    expect(await alarm()).toBeTruthy();
    await due();
    await runDurableObjectAlarm(workshop());
    expect((await workshop().dashboard(admin)).sessions).toHaveLength(1);
    expect(await teamPosts()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "team-card" }),
        expect.objectContaining({ kind: "team-render" }),
      ]),
    );
  });

  it("a team post whose phase() throws is backed off and never stops sharpening", async () => {
    expectLogs(
      "module_migration_failed",
      "module_tick_failed",
      "module_wake_failed",
      "post_render_failed",
      "module_route_failed",
    );
    await teamRows("team-card");
    posted();
    const create = creation();
    await registeredHandle(create);
    await registeredHandle(action(create.id, "book"));
    expect(await reservations(create.id)).toHaveLength(1);
    await due();
    await runDurableObjectAlarm(workshop());
    expect((await sessionPost(create.id))?.message_id).toBeTruthy();
    const [team] = await teamPosts();
    expect(team?.attempts).toBeGreaterThan(0);
    expect(team?.last_error).toBeTruthy();
    expect(await alarm()).toBeGreaterThan(Date.now());
    await evictDurableObject(workshop());
    expect(await reservations(create.id)).toHaveLength(1);
    await due();
    await runDurableObjectAlarm(workshop());
    expect(outbound).toHaveBeenCalled();
  });

  it("a team post whose render() throws does not stop the next post", async () => {
    expectLogs(
      "module_migration_failed",
      "module_tick_failed",
      "module_wake_failed",
      "post_render_failed",
      "module_route_failed",
    );
    await teamRows("team-render");
    posted();
    const create = creation();
    await workshop().handle(create);
    await due();
    await runDurableObjectAlarm(workshop());
    expect((await sessionPost(create.id))?.message_id).toBeTruthy();
    expect((await teamPosts())[0]?.last_error).toBeTruthy();
  });

  it("a cold start with a throwing team post still comes up", async () => {
    expectLogs("module_migration_failed", "module_wake_failed");
    await workshop().profileDirectory(admin);
    await teamRows("team-card");
    await runInDurableObject(workshop(), (_instance, state) => {
      state.storage.kv.delete("messageStyle");
    });
    await evictDurableObject(workshop());
    expect((await workshop().dashboard(admin)).sessions).toEqual([]);
    expect(await alarm()).toBeGreaterThan(Date.now());
    expect(guildId).toBeTruthy();
  });

  it("an unregistered kind is isolated like a throwing one", async () => {
    expectLogs(
      "module_migration_failed",
      "module_tick_failed",
      "module_wake_failed",
      "post_render_failed",
      "module_route_failed",
    );
    await teamRows("team-gone");
    posted();
    await workshop().handle(creation());
    await due();
    await runDurableObjectAlarm(workshop());
    expect((await teamPosts())[0]?.last_error).toBeTruthy();
  });

  it("a module whose enabled() throws counts as disabled, is logged once per module and its posts are skipped", async () => {
    stubState.enabled = false;
    expectLogs(
      "module_migration_failed",
      "module_enabled_failed",
      "module_route_failed",
    );
    const errors = vi.spyOn(console, "error");
    // The heartbeat would start the directory object, which logs its own failures; this test counts this object's.
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("summary-sent", Date.now() + 86_400_000),
    );
    await teamRows("team-render");
    posted();
    const create = creation();
    await workshop().handle(create);
    await due();
    await runDurableObjectAlarm(workshop());
    await workshop().handle(creation());
    await due();
    await runDurableObjectAlarm(workshop());
    expect((await sessionPost(create.id))?.message_id).toBeTruthy();
    expect(await teamPosts()).toEqual([
      expect.objectContaining({ attempts: 0, last_error: null }),
    ]);
    expect(
      errors.mock.calls.filter(([line]) =>
        String(line).includes("module_enabled_failed"),
      ),
    ).toHaveLength(2);
  });

  it("a failing post is recorded once per due attempt, never by schedule()", async () => {
    expectLogs(
      "module_migration_failed",
      "module_tick_failed",
      "module_wake_failed",
      "post_render_failed",
      "module_route_failed",
    );
    await teamRows("team-card");
    posted();
    await workshop().handle(creation());
    await due();
    await runDurableObjectAlarm(workshop());
    const [first] = await teamRows2();
    expect(first?.attempts).toBe(1);
    expect(first?.next_attempt).toBeGreaterThan(Date.now());
    for (let i = 0; i < 5; i++) await workshop().handle(creation());
    expect((await teamRows2())[0]).toEqual(first);
    await runDurableObjectAlarm(workshop());
    expect((await teamRows2())[0]).toEqual(first);
    vi.setSystemTime(Date.now() + 120_000);
    await runDurableObjectAlarm(workshop());
    const [second] = await teamRows2();
    expect(second?.attempts).toBe(2);
    expect(second?.next_attempt).toBeGreaterThan(first?.next_attempt ?? 0);
  });
});
