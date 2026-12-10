import type { Core } from "../core/module";
import { DiscordError, discordRequest } from "../discord";

const MODULE = "stick-puck";
/** Deletes are tried this many times, then dropped. */
export const CLEANUP_TRIES = 5;
const BATCH = 20;

/** Notes a message that must go, in the caller's transaction. A repeat is ignored. */
export function forgetMessage(
  sql: Pick<SqlStorage, "exec">,
  channelId: string,
  messageId: string,
): void {
  sql.exec(
    "INSERT OR IGNORE INTO sp_cleanup (channel_id, message_id) VALUES (?, ?)",
    channelId,
    messageId,
  );
}

/** Posts the delivery retired for good (their render returned null) hand over their message; a failed post keeps its message and may be re-armed. */
export function collectRetired(core: Core): void {
  const sql = core.storage.sql;
  core.storage.transactionSync(() => {
    for (const row of sql
      .exec<{ id: string; channel_id: string; message_id: string }>(
        "SELECT id, channel_id, message_id FROM posts WHERE module = ? AND active = 0 AND message_id IS NOT NULL AND last_error IS NULL",
        MODULE,
      )
      .toArray()) {
      forgetMessage(sql, row.channel_id, row.message_id);
      sql.exec("UPDATE posts SET message_id = NULL WHERE id = ?", row.id);
    }
  });
}

/** True while a retired post still holds its message, or a delete is waiting. */
export function cleanupWake(core: Core): number | null {
  const sql = core.storage.sql;
  const retired = sql
    .exec(
      "SELECT 1 FROM posts WHERE module = ? AND active = 0 AND message_id IS NOT NULL AND last_error IS NULL LIMIT 1",
      MODULE,
    )
    .toArray().length;
  if (retired) return 0;
  return sql
    .exec<{ at: number | null }>(
      "SELECT MIN(next_attempt) AS at FROM sp_cleanup",
    )
    .one().at;
}

/** Deletes the noted messages. A 404 counts as done; another failure retries on a later tick, up to the cap. Each try is claimed before it is sent, so a repeated tick sends nothing twice. */
export async function deleteNoted(core: Core): Promise<void> {
  const token = core.env?.DISCORD_BOT_TOKEN;
  if (!token) return;
  const sql = core.storage.sql;
  const now = Date.now();
  const due = sql
    .exec<{
      channel_id: string;
      message_id: string;
      attempts: number;
    }>(
      "SELECT channel_id, message_id, attempts FROM sp_cleanup WHERE next_attempt <= ? ORDER BY rowid LIMIT ?",
      now,
      BATCH,
    )
    .toArray();
  for (const row of due) {
    if (row.attempts >= CLEANUP_TRIES) {
      sql.exec(
        "DELETE FROM sp_cleanup WHERE channel_id = ? AND message_id = ?",
        row.channel_id,
        row.message_id,
      );
      console.error(
        JSON.stringify({
          event: "sp_cleanup_dropped",
          channelId: row.channel_id,
          messageId: row.message_id,
        }),
      );
      continue;
    }
    const retryAt =
      Date.now() + Math.min(3_600_000, 60_000 * 2 ** row.attempts);
    sql.exec(
      "UPDATE sp_cleanup SET attempts = attempts + 1, next_attempt = ? WHERE channel_id = ? AND message_id = ?",
      retryAt,
      row.channel_id,
      row.message_id,
    );
    try {
      await discordRequest(
        "DELETE",
        `/channels/${row.channel_id}/messages/${row.message_id}`,
        undefined,
        token,
      );
    } catch (error) {
      if (!(error instanceof DiscordError) || error.status !== 404) {
        console.error(
          JSON.stringify({
            event: "sp_cleanup_failed",
            channelId: row.channel_id,
            status: error instanceof DiscordError ? error.status : 0,
          }),
        );
        continue;
      }
    }
    sql.exec(
      "DELETE FROM sp_cleanup WHERE channel_id = ? AND message_id = ?",
      row.channel_id,
      row.message_id,
    );
  }
}
