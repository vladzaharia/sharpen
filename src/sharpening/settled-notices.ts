import { enqueueNotice } from "../core/delivery";
import type { Core } from "../core/module";
import type { Message } from "../protocol";

/** Long enough to see a wrong tap and undo it, short enough that the player still hears at the rink. */
export const SETTLED_NOTICE_DELAY_MS = 15_000;
/** How long a settled pair can be put back to waiting. */
export const UNDO_MS = 10 * 60_000;

type Storage = Core["storage"];
/** `done:<session>:<player>:<settled at>`: the outcome of one settled pair. Older ones carry no time. */
const SETTLED = /^done:([^:]+):(\d+)(?::(\d+))?$/;
export const settledNoticeId = (
  sessionId: string,
  userId: string,
  settledAt: number,
) => `done:${sessionId}:${userId}:${settledAt}`;
/** The notice that edits it once the pair is waiting again. */
const undoneId = (id: string) => id.replace(/^done:/, "undone:");
const settledId = (id: string) => id.replace(/^undone:/, "done:");

/**
 * Marks an outcome as on its way. From here Discord may already show it, even if this object restarts.
 * One taken back while an earlier message of the same pass was sent is dropped.
 */
export function settledNoticeReady(
  storage: Storage,
  id: string,
): "drop" | undefined {
  const [, sessionId, userId] = SETTLED.exec(id) ?? [];
  if (!sessionId || !userId) return;
  if (!storage.sql.exec("SELECT 1 FROM notices WHERE id = ?", id).toArray()[0])
    return "drop";
  storage.sql.exec(
    "INSERT OR IGNORE INTO settled_notices (id, session_id, user_id, sending_at) VALUES (?, ?, ?, ?)",
    id,
    sessionId,
    userId,
    Date.now(),
  );
}

/** Past its undo, a sent outcome is let go; one whose message or edit still waits to leave stays. */
const KEEP_MS = 86_400_000;
const UNUSED = `NOT EXISTS (SELECT 1 FROM notices WHERE notices.id IN (settled_notices.id, 'un' || settled_notices.id))`;
export function dropSettledNotices(storage: Storage) {
  storage.sql.exec(
    `DELETE FROM settled_notices WHERE sending_at <= ? AND ${UNUSED}`,
    Date.now() - KEEP_MS,
  );
}
/** When the next one can go. */
export function settledNoticesDue(storage: Storage): number | undefined {
  const { sent } = storage.sql
    .exec<{ sent: number | null }>(
      `SELECT MIN(sending_at) AS sent FROM settled_notices WHERE ${UNUSED}`,
    )
    .one();
  return sent === null ? undefined : sent + KEEP_MS;
}

/** Keeps where an outcome went; one undone on its way is edited now that its message is known. */
export function settledNoticeSent(
  storage: Storage,
  id: string,
  userId: string,
  sent: { channelId: string; messageId: string },
) {
  if (id.startsWith("undone:")) {
    storage.sql.exec("DELETE FROM settled_notices WHERE id = ?", settledId(id));
    return;
  }
  const row = storage.sql
    .exec<{ undone: string | null }>(
      "UPDATE settled_notices SET channel_id = ?, message_id = ? WHERE id = ? RETURNING undone",
      sent.channelId,
      sent.messageId,
      id,
    )
    .toArray()[0];
  if (row?.undone)
    enqueueNotice(storage, {
      id: undoneId(id),
      userId,
      message: JSON.parse(row.undone),
      ring: "dm.sharpened",
      startsAt: null,
    });
}

/** The sent message that an `undone:` notice rewrites. */
export function settledNoticeEdit(storage: Storage, id: string) {
  if (!id.startsWith("undone:")) return undefined;
  const row = storage.sql
    .exec<{ channel_id: string | null; message_id: string | null }>(
      "SELECT channel_id, message_id FROM settled_notices WHERE id = ?",
      settledId(id),
    )
    .toArray()[0];
  return row?.channel_id && row.message_id
    ? { channelId: row.channel_id, messageId: row.message_id }
    : "drop";
}

/**
 * Takes back the outcomes a player has not been sent. With `replacement` (an undo), every one that left is
 * rewritten in place too; without it (a new outcome), nothing older is tried or edited again, so the new one
 * is the last the player hears.
 *
 * Says whether the player hears the replacement: an outcome of theirs left, or is on its way.
 */
export function withdrawSettledNotices(
  storage: Storage,
  sessionId: string,
  userId: string,
  replacement?: Message,
): boolean {
  const pair = `${sessionId}:${userId}`;
  // The colon after the id keeps `<pair>` and `<pair>:<settled at>` and nothing else.
  const mine = "instr(id || ':', ?) = 1";
  storage.sql.exec(
    `DELETE FROM notices WHERE ${mine} AND id NOT IN (SELECT id FROM settled_notices)`,
    `done:${pair}:`,
  );
  if (!replacement) {
    for (const kind of ["done", "undone"])
      storage.sql.exec(`DELETE FROM notices WHERE ${mine}`, `${kind}:${pair}:`);
    // A later undo edits the messages that did arrive.
    storage.sql.exec(
      "UPDATE settled_notices SET undone = NULL WHERE session_id = ? AND user_id = ?",
      sessionId,
      userId,
    );
    return false;
  }
  let told = false;
  const message = JSON.stringify(replacement);
  for (const row of storage.sql
    .exec<{ id: string; message_id: string | null }>(
      "UPDATE settled_notices SET undone = ? WHERE session_id = ? AND user_id = ? AND undone IS NULL RETURNING id, message_id",
      message,
      sessionId,
      userId,
    )
    .toArray()) {
    if (row.message_id) {
      told = true;
      enqueueNotice(storage, {
        id: undoneId(row.id),
        userId,
        message: replacement,
        ring: "dm.sharpened",
        startsAt: null,
      });
    }
    // On its way: a retry says the new text, and an earlier try that arrived is edited once its id is known.
    else if (
      storage.sql.exec(
        "UPDATE notices SET message = ? WHERE id = ?",
        message,
        row.id,
      ).rowsWritten
    )
      told = true;
  }
  return told;
}
