/**
 * Runs `fn` once per key in one transaction: a replay of the key returns the
 * stored result and writes nothing. A throw rolls back, so a refused request
 * can be sent again.
 */
export function runMutation<T>(
  storage: Pick<DurableObjectStorage, "sql" | "transactionSync">,
  table: "mutations",
  key: string,
  fn: () => T,
): T {
  return storage.transactionSync(() => {
    const seen = storage.sql
      .exec<{ result: string }>(`SELECT result FROM ${table} WHERE id = ?`, key)
      .toArray()[0];
    if (seen) return JSON.parse(seen.result) as T;
    const value = fn();
    storage.sql.exec(
      `INSERT INTO ${table} VALUES (?, ?)`,
      key,
      JSON.stringify(value),
    );
    return value;
  });
}
