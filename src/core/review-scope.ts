/** Sample club IDs live outside Discord's unsigned 64-bit range. A review session
 * can never own another user's offline card, external calendar or reminders. */
export const isReviewGuild = (id: string) => /^9\d{19}$/.test(id);
