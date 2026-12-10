/** A ring's life state: empty at none left, low at or under the threshold, otherwise nothing. */
export function ringStatus(
  remaining: number,
  capacity: number,
  lowPercent: number,
): "empty" | "low" | undefined {
  const left = Math.max(0, remaining);
  if (!left) return "empty";
  return (left / capacity) * 100 <= lowPercent ? "low" : undefined;
}

/** The percent of ring life to show: rounded up, so a ring with cycles left never reads 0% and, for a whole-number threshold, it is Low exactly when this is at or under the threshold. */
export function ringPercent(remaining: number, capacity: number): number {
  if (capacity <= 0) return 0;
  return Math.max(
    0,
    Math.min(100, Math.ceil((Math.max(0, remaining) / capacity) * 100)),
  );
}
