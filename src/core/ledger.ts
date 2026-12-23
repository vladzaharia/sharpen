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

const RECEIPT_AGE_MS = 7 * 86_400_000;
/** A pass reads every kept receipt, so it runs at most this often. */
const RECEIPT_PASS_MS = 3_600_000;

/**
 * Web receipts go after 7 days, far past the 48 hours a queued save waits. Their ids hold no time, so the age runs
 * from the first pass that saw one. Discord's receipts (`tm-`, `sp-`) are left to their own modules.
 */
export function pruneWebReceipts(
  { sql, kv }: Pick<DurableObjectStorage, "sql" | "kv">,
  nowMs: number,
) {
  if (nowMs - (kv.get<number>("receipts-pruned") ?? 0) < RECEIPT_PASS_MS)
    return;
  kv.put("receipts-pruned", nowMs);
  sql.exec(
    "INSERT OR IGNORE INTO mutation_ages (id, seen_at) SELECT id, ? FROM mutations WHERE id NOT GLOB 'tm-*' AND id NOT GLOB 'sp-*'",
    nowMs,
  );
  const before = nowMs - RECEIPT_AGE_MS;
  sql.exec(
    "DELETE FROM mutations WHERE id IN (SELECT id FROM mutation_ages WHERE seen_at < ?)",
    before,
  );
  sql.exec("DELETE FROM mutation_ages WHERE seen_at < ?", before);
}
