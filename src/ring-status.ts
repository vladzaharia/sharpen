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
