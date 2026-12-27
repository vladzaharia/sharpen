import type { Core, Post } from "../core/module";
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

/** Inactive posts that still hold a message, with `last_error` kept off the `Post` type. */
const inactive = (core: Core) =>
  core.storage.sql
    .exec<Post>(
      "SELECT * FROM posts WHERE module = ? AND active = 0 AND message_id IS NOT NULL",
      MODULE,
    )
    .toArray();

/** Posts the delivery retired on purpose hand over their message. A retired post's render is null, which a post that stopped because posting failed for good never is until its week ends; the failed one keeps its message and may be re-armed. */
export function collectRetired(
  core: Core,
  retired: (post: Post) => boolean,
): void {
  const sql = core.storage.sql;
  core.storage.transactionSync(() => {
    for (const row of inactive(core).filter(retired)) {
      forgetMessage(sql, row.channel_id, row.message_id as string);
      sql.exec("UPDATE posts SET message_id = NULL WHERE id = ?", row.id);
    }
  });
}

/** True while a retired post still holds its message, or a delete is waiting. */
export function cleanupWake(
  core: Core,
  retired: (post: Post) => boolean,
): number | null {
  if (inactive(core).some(retired)) return 0;
  return core.storage.sql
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
    // A week's first post that waited for this goes out at once.
    sql.exec(
      "UPDATE posts SET next_attempt = 0 WHERE module = ? AND channel_id = ? AND active = 1 AND message_id IS NULL AND attempts = 0",
      MODULE,
      row.channel_id,
    );
  }
}
