/** What a queued post is doing, from its stored row; the sharpening pages and the game pages share it. */
export function postDelivery(post: {
  error: string | null;
  active: boolean | number;
  attempts: number;
}): "failed" | "retrying" | null {
  if (post.error && !post.active) return "failed";
  if (post.attempts > 0) return "retrying";
  return null;
}
