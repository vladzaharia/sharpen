type Sql = Pick<SqlStorage, "exec">;

/** Moves what a table holds for the absorbed game `from` to the surviving game `to`. Runs in the merge's transaction. */
export type GameMergedHandler = (
  sql: Sql,
  from: string,
  to: string,
  now: number,
) => void;

type Entry = {
  name: string;
  handler: GameMergedHandler;
  tables: readonly string[];
  after: readonly string[];
};

const entries: Entry[] = [];

/**
 * A table that follows a merged game registers here, from the module that owns it. Handlers run in registration order,
 * except that one named in another's `after` runs first: import order must not decide it. `tables` names the `game_id`
 * tables the handler moves, which the guard test reads. Returns a function that removes the handler again.
 */
export function onGameMerged(
  name: string,
  handler: GameMergedHandler,
  options: { tables?: readonly string[]; after?: readonly string[] } = {},
) {
  if (entries.some((entry) => entry.name === name))
    throw new Error(`Game-merged handler "${name}" is already registered.`);
  const entry: Entry = {
    name,
    handler,
    tables: options.tables ?? [],
    after: options.after ?? [],
  };
  entries.push(entry);
  return () => {
    const at = entries.indexOf(entry);
    if (at >= 0) entries.splice(at, 1);
  };
}

/** The handlers in the order they run. */
function ordered(): Entry[] {
  const names = new Set(entries.map((entry) => entry.name));
  const done = new Set<string>();
  const out: Entry[] = [];
  while (out.length < entries.length) {
    const next = entries.find(
      (entry) =>
        !done.has(entry.name) &&
        entry.after.every((name) => {
          if (!names.has(name))
            throw new Error(
              `Game-merged handler "${entry.name}" runs after "${name}", which is not registered.`,
            );
          return done.has(name);
        }),
    );
    if (!next)
      throw new Error("Game-merged handlers wait on each other in a circle.");
    done.add(next.name);
    out.push(next);
  }
  return out;
}

export const gameMergedHandlers = () => ordered().map((entry) => entry.name);

/** Every `game_id` table a registered handler moves. */
export const gameMergedTables = () =>
  new Set(entries.flatMap((entry) => entry.tables));

export function runGameMerged(sql: Sql, from: string, to: string, now: number) {
  for (const entry of ordered()) entry.handler(sql, from, to, now);
}
