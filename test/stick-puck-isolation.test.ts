import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { stickPuckModule } from "../src/stick-puck/module";
import { STICK_PUCK_MIGRATIONS } from "../src/stick-puck/schema";
import { teamModule } from "../src/team/module";
import {
  creation,
  due,
  namespace,
  nextId,
  registeredHandle,
  reservations,
  workshop,
} from "./helpers";
import { expectLogs, outbound } from "./setup";
import { stickPuckStub, stubState, swapModule } from "./team-stub";

const ledger = (storage: DurableObjectStorage, module: string) =>
  storage.sql
    .exec<{ name: string }>(
      "SELECT name FROM _migrations WHERE module = ? ORDER BY rowid",
      module,
    )
    .toArray()
    .map((row) => row.name);

describe("stick-puck migrations", () => {
  it("records sp-0001-tables on a fresh object", async () => {
    await runInDurableObject(
      namespace().getByName("sp-fresh"),
      async (_, state) => {
        runMigrations(state.storage, STICK_PUCK_MIGRATIONS, "stick-puck");
        expect(ledger(state.storage, "stick-puck")).toContain("sp-0001-tables");
        expect(
          state.storage.kv.get("module-broken:stick-puck"),
        ).toBeUndefined();
        for (const table of [
          "sp_settings",
          "sp_weeks",
          "sp_arenas",
          "sp_going",
        ])
          expect(
            state.storage.sql
              .exec("SELECT name FROM sqlite_schema WHERE name = ?", table)
              .toArray(),
          ).toHaveLength(1);
      },
    );
  });

  it("a failing stick-puck migration marks only stick-puck broken", async () => {
    expectLogs("module_migration_failed");
    await runInDurableObject(workshop(), async (_, state) => {
      const team = state.storage.kv.get("module-broken:team");
      runMigrations(
        state.storage,
        [
          {
            name: "sp-9999-boom",
            run: () => {
              throw new Error("boom");
            },
          },
        ],
        "stick-puck",
      );
      expect(state.storage.kv.get("module-broken:stick-puck")).toBe(
        "sp-9999-boom",
      );
      expect(state.storage.kv.get("module-broken:team")).toBe(team);
    });
  });
});

describe("a broken stick-puck module", () => {
  const seen: Core[] = [];
  let restore: Array<() => void> = [];
  beforeAll(() => {
    restore = [swapModule(teamModule), swapModule(stickPuckStub)];
    stubState.enabled = true;
  });
  afterAll(() => {
    stubState.enabled = false;
    for (const run of restore.reverse()) run();
  });

  it("never stops sharpening or team", async () => {
    expectLogs(
      "module_migration_failed",
      "module_tick_failed",
      "module_wake_failed",
      "module_route_failed",
    );
    outbound.mockImplementation(async () => Response.json({ id: nextId() }));
    const create = creation();
    await registeredHandle(create);
    await due();
    await runDurableObjectAlarm(workshop());
    expect(await reservations(create.id)).toBeDefined();
    await runInDurableObject(workshop(), (_instance, state) => {
      expect(state.storage.kv.get("module-broken:team")).toBeUndefined();
      expect(ledger(state.storage, "team").length).toBeGreaterThan(0);
    });
    expect(outbound).toHaveBeenCalled();
  });

  it("gives the tick the Workshop rink port", async () => {
    const undo = swapModule({
      ...stickPuckModule,
      tick: async (core: Core) => {
        seen.push(core);
      },
    });
    try {
      outbound.mockImplementation(async () => Response.json({ id: nextId() }));
      await registeredHandle(creation());
      await runInDurableObject(workshop(), (_instance, state) =>
        state.storage.setAlarm(Date.now()),
      );
      await runDurableObjectAlarm(workshop());
    } finally {
      undo();
    }
    expect(seen.length).toBeGreaterThan(0);
    expect(typeof seen[0]?.rinks?.feed("seattle").week).toBe("function");
  });

  it("runs the stub's sp-week hooks on a stored post and records the failure", async () => {
    expectLogs(
      "module_migration_failed",
      "module_tick_failed",
      "module_wake_failed",
      "post_render_failed",
    );
    outbound.mockImplementation(async () => Response.json({ id: nextId() }));
    await runInDurableObject(workshop(), (_instance, state) => {
      state.storage.sql.exec(
        "INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject) VALUES ('sp:2030-01-01:kraken', 'sp-week', '100000000000000777', ?, 0, 0, 'stick-puck', '2030-01-01')",
        Date.now() + 86_400_000,
      );
      state.storage.setAlarm(Date.now());
    });
    await runDurableObjectAlarm(workshop());
    const row = await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql
        .exec<{ attempts: number; last_error: string | null }>(
          "SELECT attempts, last_error FROM posts WHERE id = 'sp:2030-01-01:kraken'",
        )
        .one(),
    );
    expect(row.attempts).toBe(1);
    expect(row.last_error).toBeTruthy();
  });
});
