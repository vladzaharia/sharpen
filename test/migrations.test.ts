import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  CORE_MIGRATIONS,
  type Migration,
  runMigrations,
} from "../src/core/migrations";
import { admin, workshop } from "./helpers";

const schema = (storage: DurableObjectStorage) =>
  storage.sql
    .exec<{ name: string; sql: string }>(
      "SELECT name, sql FROM sqlite_schema WHERE name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .toArray();
const applied = (storage: DurableObjectStorage) =>
  storage.sql
    .exec<{ name: string; module: string }>(
      "SELECT name, module FROM _migrations ORDER BY rowid",
    )
    .toArray();

describe("migrations", () => {
  it("records the baseline once and does not rerun it", async () => {
    await workshop().profileDirectory(admin);
    await runInDurableObject(workshop(), async (_, state) => {
      expect(applied(state.storage)).toEqual([
        { name: "core-0000-baseline", module: "core" },
      ]);
      const at = state.storage.sql
        .exec<{ applied_at: number }>("SELECT applied_at FROM _migrations")
        .one().applied_at;
      runMigrations(state.storage, CORE_MIGRATIONS);
      expect(
        state.storage.sql
          .exec<{ applied_at: number }>("SELECT applied_at FROM _migrations")
          .one().applied_at,
      ).toBe(at);
    });
  });

  it("brings an existing object without a record up identical, keeping its data", async () => {
    const before = await runInDurableObject(workshop(), async (_, state) => {
      state.storage.sql.exec(
        "INSERT INTO members (id, name) VALUES ('keep-me', 'Kept')",
      );
      return schema(state.storage);
    });
    await runInDurableObject(workshop(), async (_, state) => {
      state.storage.sql.exec("DROP TABLE _migrations");
    });
    await evictDurableObject(workshop());
    await runInDurableObject(workshop(), async (_, state) => {
      expect(schema(state.storage)).toEqual(before);
      expect(
        state.storage.sql
          .exec("SELECT name FROM members WHERE id = 'keep-me'")
          .toArray(),
      ).toHaveLength(1);
      expect(applied(state.storage)).toHaveLength(1);
    });
  });

  it("applies appended migrations once, in order, after earlier ones ran", async () => {
    await runInDurableObject(workshop(), async (_, state) => {
      const order: string[] = [];
      const make = (name: string): Migration => ({
        name,
        run: (sql) => {
          order.push(name);
          sql.exec(`CREATE TABLE ${name.replace(/\W/g, "_")} (id TEXT)`);
        },
      });
      const first = [...CORE_MIGRATIONS, make("core-t1")];
      runMigrations(state.storage, first);
      const second = [...first, make("core-t2"), make("core-t3")];
      runMigrations(state.storage, second);
      runMigrations(state.storage, second);
      expect(order).toEqual(["core-t1", "core-t2", "core-t3"]);
      expect(applied(state.storage).map((row) => row.name)).toEqual([
        "core-0000-baseline",
        "core-t1",
        "core-t2",
        "core-t3",
      ]);
    });
  });

  it("rolls a failing core migration back and rethrows, leaving the object usable", async () => {
    await runInDurableObject(workshop(), async (_, state) => {
      const bad: Migration = {
        name: "core-bad",
        run: (sql) => {
          sql.exec("CREATE TABLE half_done (id TEXT)");
          throw new Error("boom");
        },
      };
      expect(() =>
        runMigrations(state.storage, [...CORE_MIGRATIONS, bad]),
      ).toThrow("boom");
      expect(
        state.storage.sql
          .exec("SELECT name FROM sqlite_schema WHERE name = 'half_done'")
          .toArray(),
      ).toHaveLength(0);
      expect(applied(state.storage).map((row) => row.name)).toEqual([
        "core-0000-baseline",
      ]);
    });
    expect((await workshop().profileDirectory(admin)).total).toBeTypeOf(
      "number",
    );
  });

  it("isolates a failing module migration and stops that module's list", async () => {
    await runInDurableObject(workshop(), async (_, state) => {
      const ran: string[] = [];
      const list: Migration[] = [
        { name: "team-0001", run: () => ran.push("team-0001") },
        {
          name: "team-0002",
          run: (sql) => {
            sql.exec("CREATE TABLE team_half (id TEXT)");
            throw new Error("boom");
          },
        },
        { name: "team-0003", run: () => ran.push("team-0003") },
      ];
      runMigrations(state.storage, list, "team");
      expect(ran).toEqual(["team-0001"]);
      expect(state.storage.kv.get("module-broken:team")).toBe("team-0002");
      expect(
        state.storage.sql
          .exec("SELECT name FROM sqlite_schema WHERE name = 'team_half'")
          .toArray(),
      ).toHaveLength(0);
      expect(applied(state.storage).map((row) => row.name)).toEqual([
        "core-0000-baseline",
        "team-0001",
      ]);
      list[1] = { name: "team-0002", run: () => ran.push("team-0002") };
      runMigrations(state.storage, list, "team");
      expect(ran).toEqual(["team-0001", "team-0002", "team-0003"]);
      expect(state.storage.kv.get("module-broken:team")).toBeUndefined();
    });
  });
});
