/** The stretch of time a measured gap is drawn on, in whole tenths, with room
 * on both sides of the two posts. */
export function gapScale(from: number, to: number, room?: number) {
  const low = Math.min(from, to);
  const high = Math.max(from, to);
  const side = room ?? Math.max(0.6, (high - low) * 1.4);
  const first = Math.floor((low - side) * 10 + 1e-6);
  const last = Math.ceil((high + side) * 10 - 1e-6);
  const share = (seconds: number) => (seconds * 10 - first) / (last - first);
  return {
    share,
    ticks: Array.from({ length: last - first + 1 }, (_, index) => ({
      share: index / (last - first),
      long: (first + index) % 5 === 0,
    })),
  };
}
