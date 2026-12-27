import { type Migration, runMigrations } from "./migrations";

export type StepList = { module: string; steps: Migration[] };

/** What the steps leave behind in an empty store: no server's data, for nothing but steps ran before it was read. */
type Finished = {
  runs: Migration["run"][];
  steps: { name: string; module: string }[];
  statements: string[];
};

/** Kept while this isolate lives. A deploy starts with none. */
let finished: Finished | undefined;

// Cloudflare's own tables, and the one the local runtime keeps an object's name in.
const OWN =
  "name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name <> '__miniflare_do_name'";
/** SQL text one call may hold is 100 KB. */
const CALL = 60_000;

const isEmpty = ({ sql, kv }: DurableObjectStorage) =>
  !sql.exec(`SELECT 1 FROM sqlite_schema WHERE ${OWN} LIMIT 1`).toArray()
    .length && ![...kv.list({ limit: 1 })].length;

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** A table's rows as one INSERT with SQLite's own literals, so every value keeps its type. */
function rowsOf(sql: SqlStorage, table: string) {
  const columns = sql
    .exec<{ name: string }>("SELECT name FROM pragma_table_info(?)", table)
    .toArray()
    .map(({ name }) => quoted(name));
  const rows = [
    ...sql
      .exec(
        `SELECT ${columns.map((c) => `quote(${c})`).join(", ")} FROM ${quoted(table)}`,
      )
      .raw(),
  ];
  return rows.length
    ? [
        `INSERT INTO ${quoted(table)} (${columns.join(", ")}) VALUES ${rows.map((row) => `(${row.join(", ")})`).join(", ")}`,
      ]
    : [];
}

/** Reads a store the steps have just built. Its rows follow their table, before any trigger on it. */
function read(sql: SqlStorage, lists: StepList[]): Finished | undefined {
  const steps = lists.flatMap(({ module, steps }) =>
    steps.map(({ name }) => ({ name, module })),
  );
  const ran = sql
    .exec<{ name: string; module: string }>(
      "SELECT name, module FROM _migrations ORDER BY rowid",
    )
    .toArray();
  // A module that stopped halfway is not a finished store.
  if (JSON.stringify(ran) !== JSON.stringify(steps)) return;
  const statements: string[] = [];
  const add = (statement: string) => {
    const last = statements.at(-1);
    // Nothing may follow a comment on its line, and a line break added here would stay in an index's text.
    if (
      last !== undefined &&
      last.length + statement.length < CALL &&
      !last.slice(last.lastIndexOf("\n") + 1).includes("--")
    )
      statements[statements.length - 1] = `${last};${statement}`;
    else statements.push(statement);
  };
  for (const { type, name, create } of sql
    .exec<{ type: string; name: string; create: string }>(
      `SELECT type, name, sql AS "create" FROM sqlite_schema WHERE sql IS NOT NULL AND ${OWN} ORDER BY rowid`,
    )
    .toArray()) {
    add(create);
    if (type === "table" && name !== "_migrations")
      for (const rows of rowsOf(sql, name)) add(rows);
  }
  if (
    sql
      .exec("SELECT 1 FROM sqlite_schema WHERE name = 'sqlite_sequence'")
      .toArray().length
  ) {
    add("DELETE FROM sqlite_sequence");
    for (const rows of rowsOf(sql, "sqlite_sequence")) add(rows);
  }
  return {
    runs: lists.flatMap(({ steps }) => steps.map(({ run }) => run)),
    steps,
    statements,
  };
}

function lay(storage: DurableObjectStorage, { steps, statements }: Finished) {
  storage.transactionSync(() => {
    for (const statement of statements) storage.sql.exec(statement);
    storage.sql.exec(
      "INSERT INTO _migrations (name, module, applied_at) SELECT value ->> 'name', value ->> 'module', ? FROM json_each(?) ORDER BY key",
      Date.now(),
      JSON.stringify(steps),
    );
  });
}

/**
 * Brings a store to today's tables. Every ALTER TABLE makes SQLite read the
 * whole schema again, so running each step on an empty store is slow. The first
 * empty store runs them all; a later one gets the tables, rows and marks that
 * left. A store that holds anything only ever runs its steps, and the steps not
 * marked run on every store.
 */
export function buildStore(storage: DurableObjectStorage, lists: StepList[]) {
  const empty = isEmpty(storage);
  const runs = lists.flatMap(({ steps }) => steps.map(({ run }) => run));
  const known =
    finished?.runs.length === runs.length &&
    finished.runs.every((run, i) => run === runs[i])
      ? finished
      : undefined;
  if (empty && known)
    try {
      lay(storage, known);
    } catch (error) {
      // Nothing of it stays, so the steps run as on any empty store.
      failed(error);
    }
  for (const { module, steps } of lists) runMigrations(storage, steps, module);
  if (empty && !known)
    try {
      finished = read(storage.sql, lists) ?? finished;
    } catch (error) {
      failed(error);
    }
}

/** A store never fails for this: the steps alone build it as well. */
function failed(error: unknown) {
  finished = undefined;
  console.error("new_store_failed", {
    error: error instanceof Error ? error.message : String(error),
  });
}
