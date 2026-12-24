/** How many numbers there are. A theme with 2, 3, 4 or 6 kinds shares them evenly. */
export const WEARS = 12;

/** The number by which a special theme chooses what an item wears. It comes from the
 * item's own id, never from its place: opening, filtering or sorting a list changes
 * nothing, and one game wears the same in every list. What kind of thing an id names
 * ("game-", "week:", "event ") is left out, because each list says that its own way. */
export function wearOf(id: string | number) {
  const own = String(id).replace(/^(?:[a-z]+[-: ])+(?=.)/, "");
  let hash = 0x811c9dc5;
  for (let at = 0; at < own.length; at++)
    hash = Math.imul(hash ^ own.charCodeAt(at), 0x01000193);
  // The low bits of ids that count up are alike, so the high ones are mixed in.
  hash ^= hash >>> 15;
  return (hash >>> 0) % WEARS;
}
