import { runInDurableObject } from "cloudflare:test";
import { expect, it, vi } from "vitest";
import {
  CORE_MIGRATIONS,
  type Migration,
  runMigrations,
} from "../src/core/migrations";
import { buildStore, type StepList } from "../src/core/new-store";
import { STICK_PUCK_MIGRATIONS } from "../src/stick-puck/schema";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";
import { expectLogs } from "./setup";

const LISTS: StepList[] = [
  { module: "core", steps: CORE_MIGRATIONS },
  { module: "sharpening", steps: [] },
  { module: "team", steps: TEAM_SCHEMA_MIGRATIONS },
  { module: "stick-puck", steps: STICK_PUCK_MIGRATIONS },
];
const NAMES = LISTS.flatMap(({ steps }) => steps.map(({ name }) => name));

/** The same steps, noting each one that runs. */
function counted(ran: string[], lists = LISTS): StepList[] {
  return lists.map(({ module, steps }) => ({
    module,
    steps: steps.map(({ name, run }) => ({
      name,
      run: (sql) => {
        ran.push(name);
        run(sql);
      },
    })),
  }));
}

const inStore = <T>(use: (storage: DurableObjectStorage) => T | Promise<T>) =>
  runInDurableObject(
    namespace().getByName("new-store"),
    async (_, { storage }) => {
      await storage.deleteAll();
      return use(storage);
    },
  );

/** Everything a store holds: each table, index, trigger and view in order, each row with its types, each kv entry. */
function whole({ sql, kv }: DurableObjectStorage) {
  const schema = sql
    .exec<{ type: string; name: string; tbl_name: string; sql: string | null }>(
      "SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY rowid",
    )
    .toArray();
  const rows = schema
    .filter(({ type }) => type === "table")
    .map(({ name, sql: create }) => {
      const columns = sql
        .exec<{ name: string }>(`PRAGMA table_xinfo("${name}")`)
        .toArray()
        .map((column) => `quote("${column.name}")`);
      if (!/WITHOUT\s+ROWID/i.test(create ?? "")) columns.unshift("rowid");
      return [
        name,
        [...sql.exec(`SELECT ${columns.join(", ")} FROM "${name}"`).raw()],
      ];
    });
  return { schema, rows, kv: [...kv.list()] };
}

it("gives a later empty store exactly what the steps give", async () => {
  const ran: string[] = [];
  const lists = counted(ran);
  await inStore((storage) => buildStore(storage, lists));
  expect(ran).toEqual(NAMES);
  // Another day, so a row that holds its time would differ.
  vi.setSystemTime(new Date("2031-03-04T05:06:07Z"));
  const byStep = await inStore((storage) => {
    for (const { module, steps } of LISTS)
      runMigrations(storage, steps, module);
    return whole(storage);
  });
  expect(byStep.schema.length).toBeGreaterThan(500);
  ran.length = 0;
  const laid = await inStore((storage) => {
    buildStore(storage, lists);
    return whole(storage);
  });
  expect(ran).toEqual([]);
  expect(laid).toEqual(byStep);
});

it("runs only the missing steps, in order, on a store that has some", async () => {
  const ran: string[] = [];
  const lists = counted(ran);
  await inStore((storage) => buildStore(storage, lists));
  const half = LISTS.map(({ module, steps }) => ({
    module,
    steps: steps.slice(0, Math.floor(steps.length / 2)),
  }));
  const done = new Set(half.flatMap(({ steps }) => steps.map((s) => s.name)));
  await inStore((storage) => {
    for (const { module, steps } of half) runMigrations(storage, steps, module);
    storage.sql.exec("INSERT INTO members (id, name) VALUES ('m', 'Kept')");
    ran.length = 0;
    buildStore(storage, lists);
    expect(ran).toEqual(NAMES.filter((name) => !done.has(name)));
    expect(
      storage.sql.exec("SELECT name FROM members WHERE id = 'm'").one(),
    ).toEqual({ name: "Kept" });
    ran.length = 0;
    buildStore(storage, lists);
    expect(ran).toEqual([]);
  });
});

const small = (ran: string[], ...sql: string[]) =>
  counted(ran, [
    {
      module: "core",
      steps: sql.map(
        (text, i): Migration => ({
          name: `core-t${i}`,
          run: (store) => {
            store.exec(text);
          },
        }),
      ),
    },
  ]);

it("runs every step on a store that holds a table or a kv entry", async () => {
  const ran: string[] = [];
  const lists = small(ran, "CREATE TABLE IF NOT EXISTS a (id TEXT)");
  await inStore((storage) => buildStore(storage, lists));
  for (const fill of [
    ({ sql }: DurableObjectStorage) => {
      sql.exec("CREATE TABLE a (id TEXT, more TEXT)");
      sql.exec("INSERT INTO a VALUES ('kept', 'too')");
    },
    ({ kv }: DurableObjectStorage) => kv.put("suspended", true),
  ]) {
    ran.length = 0;
    await inStore((storage) => {
      fill(storage);
      buildStore(storage, lists);
    });
    expect(ran).toEqual(["core-t0"]);
  }
});

it("keeps each value's type, comments and triggers", async () => {
  const ran: string[] = [];
  const lists = small(
    ran,
    `CREATE TABLE "odd ""name" (a, b, c, d, e, twice AS (a * 2)) -- the end`,
    `INSERT INTO "odd ""name" VALUES (1, 1.0, x'00ff', 'it''s; -- "é"', NULL)`,
    "CREATE TABLE seen (id INTEGER PRIMARY KEY AUTOINCREMENT, a)",
    "INSERT INTO seen (a) VALUES (1), (2), (3)",
    "DELETE FROM seen WHERE id > 1",
    `CREATE TRIGGER copy AFTER INSERT ON "odd ""name" BEGIN INSERT INTO seen (a) VALUES (NEW.a); END`,
  );
  const [first, second] = [
    await inStore((storage) => {
      buildStore(storage, lists);
      return storage.sql.exec("SELECT * FROM sqlite_sequence").toArray();
    }),
    await inStore((storage) => {
      ran.length = 0;
      buildStore(storage, lists);
      expect(ran).toEqual([]);
      expect(
        storage.sql
          .exec(
            `SELECT typeof(a) a, typeof(b) b, hex(c) c, d, e, twice FROM "odd ""name"`,
          )
          .toArray(),
      ).toEqual([
        {
          a: "integer",
          b: "real",
          c: "00FF",
          d: `it's; -- "é"`,
          e: null,
          twice: 2,
        },
      ]);
      expect(storage.sql.exec("SELECT * FROM seen").toArray()).toEqual([
        { id: 1, a: 1 },
      ]);
      return storage.sql.exec("SELECT * FROM sqlite_sequence").toArray();
    }),
  ];
  expect(second).toEqual(first);
  expect(second).toEqual([{ name: "seen", seq: 3 }]);
});

it("never keeps a store whose module stopped halfway", async () => {
  expectLogs("module_migration_failed");
  const ran: string[] = [];
  let fails = true;
  const lists = counted(ran, [
    { module: "core", steps: CORE_MIGRATIONS.slice(0, 1) },
    {
      module: "team",
      steps: [
        {
          name: "team-t1",
          run: () => {
            if (fails) throw new Error("boom");
          },
        },
      ],
    },
  ]);
  await inStore((storage) => {
    buildStore(storage, lists);
    expect(storage.kv.get("module-broken:team")).toBe("team-t1");
  });
  fails = false;
  ran.length = 0;
  await inStore((storage) => {
    buildStore(storage, lists);
    expect(storage.kv.get("module-broken:team")).toBeUndefined();
  });
  expect(ran).toEqual(["core-0000-baseline", "team-t1"]);
});

it("runs the steps when what was kept does not fit", async () => {
  expectLogs("new_store_failed");
  const ran: string[] = [];
  // The kept rows follow their own table, here before the one they point at.
  const lists = small(
    ran,
    "CREATE TABLE child (id TEXT REFERENCES parent (id))",
    "CREATE TABLE parent (id TEXT PRIMARY KEY)",
    "INSERT INTO parent VALUES ('p')",
    "INSERT INTO child VALUES ('p')",
  );
  const first = await inStore((storage) => {
    buildStore(storage, lists);
    return whole(storage);
  });
  ran.length = 0;
  const second = await inStore((storage) => {
    buildStore(storage, lists);
    return whole(storage);
  });
  expect(ran).toHaveLength(4);
  expect(second).toEqual(first);
});
