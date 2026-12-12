import type { Env } from "../env";
import type { EquipmentOperation, EquipmentSnapshot } from "../equipment";
import { InputError } from "../errors";
import { applyRingChange } from "./ring-store";

type EquipmentJob = {
  id: string;
  kind: EquipmentOperation["kind"];
  payload: string;
  reply_id: string | null;
  next_attempt: number;
  attempts: number;
};

/** Runs inside the same Workshop transaction as the booking or inventory edit. */
export function queueEquipmentChange(
  sql: SqlStorage,
  poolId: string,
  kind: EquipmentJob["kind"],
  payload: Record<string, unknown>,
  id: string = crypto.randomUUID(),
  replyId: string | null = null,
) {
  const inserted = sql.exec(
    "INSERT OR IGNORE INTO equipment_jobs(id,pool_id,kind,payload,reply_id) VALUES (?,?,?,?,?)",
    id,
    poolId,
    kind,
    JSON.stringify(payload),
    replyId,
  );
  if (!inserted.rowsWritten) return;
  const error = applyRingChange(sql, "workshop", kind, payload);
  if (error) throw new InputError(error);
}

export function nextEquipmentAttempt(
  sql: SqlStorage,
  poolId: string,
): number | undefined {
  return sql
    .exec<{ next_attempt: number }>(
      "SELECT next_attempt FROM equipment_jobs WHERE pool_id=? ORDER BY rowid LIMIT 1",
      poolId,
    )
    .toArray()[0]?.next_attempt;
}

/** Returns true once every committed change has a pool acknowledgement. */
export async function drainEquipment(
  storage: DurableObjectStorage,
  pools: Env["EQUIPMENT_POOLS"],
  guildId: string,
  poolId: string,
  settle: (
    snapshot: EquipmentSnapshot,
    replyId: string | null,
    error?: string,
  ) => void,
): Promise<boolean> {
  const sql = storage.sql;
  // Re-read the head after each RPC. Other requests can queue or deliver changes during the await.
  for (let delivered = 0; delivered < 50; delivered++) {
    const job = sql
      .exec<EquipmentJob>(
        "SELECT * FROM equipment_jobs WHERE pool_id=? ORDER BY rowid LIMIT 1",
        poolId,
      )
      .toArray()[0];
    if (!job) return true;
    if (job.next_attempt > Date.now()) return false;
    let result: { error?: string; snapshot: EquipmentSnapshot };
    try {
      result = await pools.getByName(poolId).apply({
        id: `${guildId}:${job.id}`,
        guildId,
        kind: job.kind,
        payload: JSON.parse(job.payload),
      });
    } catch {
      // A lost reply may follow a committed charge. The pool deduplicates this id on retry.
      sql.exec(
        "UPDATE equipment_jobs SET attempts=attempts+1,next_attempt=? WHERE id=? AND attempts=?",
        Date.now() + Math.min(60_000, 1000 * 2 ** Math.min(job.attempts, 6)),
        job.id,
        job.attempts,
      );
      return false;
    }
    storage.transactionSync(() => {
      if (
        !sql.exec("DELETE FROM equipment_jobs WHERE id=?", job.id).rowsWritten
      )
        return;
      // A replacement can win after the Workshop checked the generation.
      if (result.error && job.kind === "remaining" && job.reply_id)
        sql.exec("DELETE FROM ring_adjustments WHERE id=?", job.reply_id);
      settle(result.snapshot, job.reply_id, result.error);
    });
  }
  return nextEquipmentAttempt(sql, poolId) === undefined;
}
