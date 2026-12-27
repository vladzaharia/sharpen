/** The rinks of these games, the one played at most first; no more than fit under a field. */
export function rinksOf(
  games: readonly { id: string; rink?: string | null }[],
  most = 3,
) {
  const count = new Map<string, Set<string>>();
  for (const { id, rink } of games) {
    const name = rink?.trim();
    if (name) count.set(name, (count.get(name) ?? new Set()).add(id));
  }
  return [...count]
    .sort(([a, one], [b, other]) => other.size - one.size || a.localeCompare(b))
    .slice(0, most)
    .map(([name]) => name);
}
