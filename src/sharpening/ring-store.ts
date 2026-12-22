import { InputError } from "../errors";
import { HOLLOW_CATALOG, type HollowStock } from "../hollows";

export type RingAction =
  | "usage"
  | "unusage"
  | "replace"
  | "remaining"
  | "inventory";

const TABLES = {
  workshop: { rings: "hollows", history: "ring_history" },
  pool: { rings: "rings", history: "history" },
} as const;
type Tables = (typeof TABLES)[keyof typeof TABLES];

function recordUsage(
  sql: SqlStorage,
  tables: Tables,
  ring: HollowStock,
  action: "usage" | "unusage",
  payload: Record<string, unknown>,
) {
  const generation = Number(payload.generation);
  const uses = Number(payload.uses);
  let cycles = Number(payload.cycles);
  // Taking work back, or correcting it, can move the pair count alone.
  const past = action === "unusage" || payload.at !== undefined;
  if (
    !Number.isInteger(uses) ||
    uses < 1 ||
    !Number.isInteger(cycles) ||
    cycles < (past ? 0 : 1) ||
    !Number.isInteger(generation) ||
    generation > ring.generation
  )
    throw new InputError("Invalid equipment usage.");

  // A replaced ring keeps the cycles it had when it came off.
  if (past && generation < ring.generation) cycles = 0;
  const sign = action === "usage" ? 1 : -1;
  if (generation === ring.generation) {
    sql.exec(
      `UPDATE ${tables.rings} SET uses=MAX(0,uses+?), ring_uses=MAX(0,ring_uses+?), cycles_used=MAX(0,cycles_used+?) WHERE id=?`,
      sign * uses,
      sign * uses,
      sign * cycles,
      ring.id,
    );
    return;
  }

  const changed = sql.exec(
    `UPDATE ${tables.history} SET ring_uses=MAX(0,ring_uses+?), cycles_used=MAX(0,cycles_used+?) WHERE hollow_id=? AND generation=?`,
    sign * uses,
    sign * cycles,
    ring.id,
    generation,
  );
  if (!changed.rowsWritten && !past)
    throw new InputError("That ring generation was not found.");
  sql.exec(
    `UPDATE ${tables.rings} SET uses=MAX(0,uses+?) WHERE id=?`,
    sign * uses,
    ring.id,
  );
}

/** Both stores apply the same persisted job in their caller's transaction. A stale adjustment is a replayable refusal. */
export function applyRingChange(
  sql: SqlStorage,
  store: keyof typeof TABLES,
  kind: RingAction,
  payload: Record<string, unknown>,
): string | undefined {
  const tables = TABLES[store];
  if (kind === "inventory") {
    const ids = payload.ids;
    if (
      !Array.isArray(ids) ||
      ids.some((id) => !HOLLOW_CATALOG.some((h) => h.id === id))
    )
      throw new InputError("Choose valid hollows.");
    for (const hollow of HOLLOW_CATALOG)
      sql.exec(
        `UPDATE ${tables.rings} SET enabled=? WHERE id=?`,
        Number(ids.includes(hollow.id)),
        hollow.id,
      );
    return;
  }

  const ring = sql
    .exec<HollowStock>(
      `SELECT * FROM ${tables.rings} WHERE id=?`,
      String(payload.hollow),
    )
    .toArray()[0];
  if (!ring) throw new InputError("Unknown hollow.");
  if (kind === "usage" || kind === "unusage") {
    recordUsage(sql, tables, ring, kind, payload);
    return;
  }
  if (Number(payload.generation) !== ring.generation)
    return "The ring changed in another server. Reopen its controls.";

  if (kind === "replace") {
    const at = Number(payload.at);
    sql.exec(
      `INSERT INTO ${tables.history} (hollow_id, generation, ring_uses, cycles_used, cycle_capacity, installed_at, replaced_at, actor_id)
       VALUES (?,?,?,?,?,?,?,?)`,
      ring.id,
      ring.generation,
      ring.ring_uses,
      ring.cycles_used,
      ring.cycle_capacity,
      ring.installed_at,
      at,
      String(payload.actorId),
    );
    sql.exec(
      `UPDATE ${tables.rings} SET generation=generation+1, ring_uses=0, cycles_used=0, installed_at=? WHERE id=?`,
      at,
      ring.id,
    );
  } else if (kind === "remaining") {
    const remaining = Number(payload.remaining);
    if (
      !Number.isInteger(remaining) ||
      remaining < 0 ||
      remaining > ring.cycle_capacity
    )
      throw new InputError("Invalid remaining ring life.");
    sql.exec(
      `UPDATE ${tables.rings} SET cycles_used=? WHERE id=?`,
      ring.cycle_capacity - remaining,
      ring.id,
    );
  }
}
