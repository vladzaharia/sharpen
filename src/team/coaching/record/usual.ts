// How a number from few games is made honest. Ranges are 80 of 100.
const Z = 1.2816;

/** One game: its value and its luck (a variance). */
export type Game = { x: number; v: number };

/** The games of one person pulled toward the usual. `own` is how much his own games weigh, 0 to 1.
 *  A spread without end pulls toward nothing. */
export function pull(games: Game[], usual: number, spread: number) {
  let weight = 0;
  let sum = 0;
  for (const g of games) {
    weight += 1 / g.v;
    sum += g.x / g.v;
  }
  const total = 1 / spread ** 2 + weight;
  const value = (usual / spread ** 2 + sum) / total;
  const half = Z / Math.sqrt(total);
  return {
    value,
    low: value - half,
    high: value + half,
    own: weight / total,
  };
}

/** Counted from half-seen play: `seen` of them, with share `found` of all found. Never without a measured share. */
export function estimate(seen: number, found: number, foundOff: number) {
  const value = seen / found;
  const half =
    Z *
    Math.sqrt(
      (seen * (1 - found)) / found ** 2 + ((value * foundOff) / found) ** 2,
    );
  return { value, low: Math.max(seen, value - half), high: value + half };
}

/** The luck of one game's share of `n` chances; moments of one game are slightly alike. */
export function shareLuck(usual: number, n: number) {
  const u = Math.min(0.98, Math.max(0.02, usual));
  return (u * (1 - u) * (1 + 0.05 * (n - 1))) / n;
}

/** The luck of one game's rate over exposure `e`; hockey comes in bursts. */
export const countLuck = (usual: number, e: number) => (1.4 * usual) / e;

/** How far one player's games lie apart, pooled over players. Undefined until somebody has two. */
export function between(players: number[][]) {
  let squares = 0;
  let free = 0;
  for (const xs of players) {
    const mean = xs.reduce((a, x) => a + x, 0) / xs.length;
    for (const x of xs) squares += (x - mean) ** 2;
    free += Math.max(0, xs.length - 1);
  }
  return free && squares ? squares / free : undefined;
}

/** How much players truly differ: the start value, the team's own estimate with a third of the weight. */
export function spread(start: number, players: Game[][]) {
  const means = players
    .filter((games) => games.length)
    .map((games) => pull(games, 0, Infinity));
  if (means.length < 3) return start;
  const middle = means.reduce((a, m) => a + m.value, 0) / means.length;
  let apart = 0;
  let luck = 0;
  for (const m of means) {
    apart += (m.value - middle) ** 2;
    luck += ((m.high - m.value) / Z) ** 2;
  }
  const own = Math.max(0, apart / (means.length - 1) - luck / means.length);
  return Math.sqrt((2 * start ** 2 + own) / 3);
}
