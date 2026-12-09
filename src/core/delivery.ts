import { POST_NOT_SENT } from "../copy";
import type { Post } from "./module";

export type KindResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: unknown };

/** Runs one PostKind call for one post without side effects; a throw comes back as a value. */
export function callKind<T>(call: () => T): KindResult<T> {
  try {
    return { ok: true, value: call() };
  } catch (error) {
    return { ok: false, error };
  }
}

/**
 * Records a failed delivery attempt of a due post: logs it, counts the
 * attempt and backs the post off. Returns the time of the next attempt.
 * Call it once per due attempt, never while only computing the next wake.
 */
export function recordKindFailure(
  storage: DurableObjectStorage,
  post: Post,
  error: unknown,
): number {
  const retryAt =
    Date.now() + Math.min(3_600_000, 60_000 * 2 ** Math.min(post.attempts, 6));
  console.error(
    JSON.stringify({
      event: "post_render_failed",
      kind: post.kind,
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  try {
    storage.sql.exec(
      "UPDATE posts SET next_attempt = ?, attempts = attempts + 1, last_error = ? WHERE id = ?",
      retryAt,
      POST_NOT_SENT,
      post.id,
    );
  } catch {
    // Recording is best effort; the stored wake time still bounds the retry.
  }
  return retryAt;
}
