/** Request ids accepted by the original browser mutation endpoints. */
export const isMutationId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f\d-]{36}$/i.test(value);

/**
 * Runs `fn` once per key in one transaction: a replay of the key returns the
 * stored result and writes nothing. A throw rolls back, so a refused request
 * can be sent again. `gameday_ops` rows carry their age so the team tick can
 * prune them; `mutations` keeps its positional two-column insert.
 */
export function runMutation<T>(
  storage: Pick<DurableObjectStorage, "sql" | "transactionSync">,
  table: "mutations" | "gameday_ops",
  key: string,
  fn: () => T,
  /** A stored result may still require a current grant to read. */
  authorizeReplay?: (value: T) => void,
): T {
  return storage.transactionSync(() => {
    const seen = storage.sql
      .exec<{ result: string }>(`SELECT result FROM ${table} WHERE id = ?`, key)
      .toArray()[0];
    if (seen) {
      const value = JSON.parse(seen.result) as T;
      authorizeReplay?.(value);
      return value;
    }
    const value = fn();
    if (table === "gameday_ops")
      storage.sql.exec(
        "INSERT INTO gameday_ops (id, result, created_at) VALUES (?, ?, ?)",
        key,
        JSON.stringify(value),
        Date.now(),
      );
    else
      storage.sql.exec(
        `INSERT INTO ${table} VALUES (?, ?)`,
        key,
        JSON.stringify(value),
      );
    return value;
  });
}
