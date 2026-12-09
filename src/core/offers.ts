import type { SessionConfig } from "../model";
import { moduleOn, modulesOf } from "./module-registry";

type Sql = Pick<SqlStorage, "exec">;

export const OFFERS_LIVE = true;

/** kv flag: capacity was released, so the team tick sweeps (design 8.10). */
export const OFFER_SWEEP_KEY = "offer-sweep";

/** The notice that carries a DM offer. */
export const offerNoticeId = (sessionId: string, userId: string) =>
  `offer:${sessionId}:${userId}`;

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Offers need both modules on (settings design 2.1). */
export const offersOn = (storage: Pick<DurableObjectStorage, "kv">) => {
  const source = modulesOf(storage);
  return moduleOn(source, "team") && moduleOn(source, "sharpening");
};

/** Asks the team tick for a sweep; only while offers are on, so nothing changes for a server without them. */
export function requestOfferSweep(storage: DurableObjectStorage) {
  if (offersOn(storage)) storage.kv.put(OFFER_SWEEP_KEY, Date.now());
}

/** Ends offers and drops the DM notices not yet delivered for them. */
export function endOffers(
  sql: Sql,
  rows: readonly { session_id: string; user_id: string }[],
  outcome: "reserved" | "declined" | "expired" | "withdrawn",
  now = nowSeconds(),
) {
  for (const row of rows) {
    sql.exec(
      "UPDATE sharpen_offers SET outcome = ?, decided_at = ? WHERE session_id = ? AND user_id = ? AND outcome IS NULL",
      outcome,
      now,
      row.session_id,
      row.user_id,
    );
    sql.exec(
      "DELETE FROM notices WHERE id = ?",
      offerNoticeId(row.session_id, row.user_id),
    );
  }
}

/** Free slots: the session's slots minus every reservation, by any path. */
export function freeSlots(sql: Sql, config: SessionConfig) {
  const booked = sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM reservations WHERE session_id = ?",
      config.id,
    )
    .one().n;
  return Math.max(0, config.capacity - booked);
}

export const outstandingOffers = (sql: Sql, sessionId: string) =>
  sql
    .exec<{ session_id: string; user_id: string; score: number }>(
      "SELECT session_id, user_id, score FROM sharpen_offers WHERE session_id = ? AND outcome IS NULL ORDER BY score, shown_at DESC, user_id DESC",
      sessionId,
    )
    .toArray();

/** While outstanding offers exceed free slots + offerExtra, the lowest-scoring are withdrawn. */
export function withdrawSurplus(
  sql: Sql,
  config: SessionConfig,
  offerExtra: number,
  now = nowSeconds(),
) {
  const open = outstandingOffers(sql, config.id);
  const surplus = open.length - (freeSlots(sql, config) + offerExtra);
  if (surplus > 0) endOffers(sql, open.slice(0, surplus), "withdrawn", now);
}

/**
 * Every reservation path calls this in its transaction, after the insert: the
 * member's outstanding offer for the session becomes `reserved`, then surplus
 * offers are withdrawn. With no offers it changes nothing.
 */
export function closeOfferOnReservation(
  sql: Sql,
  config: SessionConfig,
  userId: string,
  offerExtra: number,
  now = nowSeconds(),
) {
  endOffers(sql, [{ session_id: config.id, user_id: userId }], "reserved", now);
  withdrawSurplus(sql, config, offerExtra, now);
}

/** A cancelled or closed session withdraws every outstanding offer for it. */
export function withdrawSessionOffers(
  sql: Sql,
  sessionId: string,
  now = nowSeconds(),
) {
  endOffers(sql, outstandingOffers(sql, sessionId), "withdrawn", now);
}

/** The session view line: "Offers: 3 sent, 2 reserved, 1 open". */
export function offerCounts(sql: Sql, sessionId: string) {
  return sql
    .exec<{ sent: number; reserved: number; open: number }>(
      `SELECT COUNT(*) AS sent,
        COALESCE(SUM(outcome = 'reserved'), 0) AS reserved,
        COALESCE(SUM(outcome IS NULL), 0) AS open
       FROM sharpen_offers WHERE session_id = ?`,
      sessionId,
    )
    .one();
}
