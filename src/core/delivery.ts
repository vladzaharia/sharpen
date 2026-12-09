import type { Post } from "./module";

export type KindResult<T> =
  | { ok: true; value: T }
  | { ok: false; retryAt: number };

/**
 * Runs one PostKind call for one post. A throw is logged, recorded on the
 * post, backs that post off, and comes back as the time to wake at, so a
 * broken post never stops the caller.
 */
export function callKind<T>(
  storage: DurableObjectStorage,
  post: Post,
  call: () => T,
): KindResult<T> {
  try {
    return { ok: true, value: call() };
  } catch (error) {
    const retryAt =
      Date.now() +
      Math.min(3_600_000, 60_000 * 2 ** Math.min(post.attempts, 6));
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
        "Couldn’t render this post.",
        post.id,
      );
    } catch {
      // Recording is best effort; the wake time still bounds the retry.
    }
    return { ok: false, retryAt };
  }
}
