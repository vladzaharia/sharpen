// Snap relative to min. Drop floating point drift on fractional steps and
// stop at the last whole tick, just like input type=range.
export function steppedScale(min: number, limit: number, step: number) {
  if (![min, limit, step].every(Number.isFinite) || min >= limit || step <= 0)
    throw new RangeError("Use increasing limits and a positive step.");
  const end = Math.floor(Number(((limit - min) / step).toPrecision(14)));
  if (end < 1 || !Number.isSafeInteger(end))
    throw new RangeError("Choose a step that fits the scale.");
  function bounded(value: number) {
    const tick = Math.max(0, Math.min(end, Math.round((value - min) / step)));
    return Number((min + tick * step).toPrecision(15));
  }
  return { bounded, max: bounded(limit) };
}
