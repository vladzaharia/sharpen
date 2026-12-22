/** The ticks of a ruler as one path in a box 1000 wide and 58 high, the short
 * ones apart from the long. */
export function rulerTicks(min: number, max: number, every: number) {
  let short = "";
  let long = "";
  const span = max - min;
  if (!(span > 0) || !(every > 0) || span / every > 500) return { short, long };
  const each = every === 0.5 ? 2 : 5;
  for (let i = Math.ceil(min / every); i * every <= max + 1e-9; i++) {
    const x = (((i * every - min) / span) * 1000).toFixed(1);
    if (i % each === 0) long += `M${x} 58V43`;
    else short += `M${x} 58V50`;
  }
  return { short, long };
}

/** A tick every 5 on a long ruler, every 1 or a half on a short one. */
export const tickEvery = (span: number) =>
  span > 30 ? 5 : span > 14 ? 1 : 0.5;
