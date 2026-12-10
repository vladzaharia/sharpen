/** A session's post as Discord's session list reads it. */
export type ListedPost = { active: number; message_id: string | null };

/**
 * The one rule for which sessions a member is shown to book: the post is active, has been posted
 * (it has a message), and its channel is one this member can view. Discord's list and the Player app both ask.
 */
export const sessionListed = (
  post: ListedPost | undefined,
  channelId: string,
  viewable: ReadonlySet<string>,
): boolean =>
  Boolean(post && post.active === 1 && post.message_id) &&
  viewable.has(channelId);
