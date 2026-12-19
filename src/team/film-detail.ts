import type { Film } from "./film-types";

/** Additional skater report fields. Old exports include only the two end zones. */
export function validFilmDetail(r: Film) {
  const {
    neutral,
    located,
    estimatedEdges,
    shiftSeconds,
    offensive,
    defensive,
  } = r;
  if (
    [neutral, located, estimatedEdges, shiftSeconds].every(
      (v) => v === undefined,
    )
  )
    return true;
  if (r.role !== "skater") return false;
  for (const value of [neutral, located])
    if (
      value !== undefined &&
      (!Number.isFinite(value) || value < 0 || value > 100)
    )
      return false;
  const total = (neutral ?? 0) + (offensive ?? 0) + (defensive ?? 0);
  if (total > 101 || (located === 0 && total > 0)) return false;
  if (
    neutral !== undefined &&
    offensive !== undefined &&
    defensive !== undefined &&
    total < 99
  )
    return false;
  if (
    estimatedEdges !== undefined &&
    (!Number.isInteger(estimatedEdges) ||
      estimatedEdges < 0 ||
      estimatedEdges > 2 * r.shifts)
  )
    return false;
  if (shiftSeconds === undefined) return true;
  if (
    !Array.isArray(shiftSeconds) ||
    shiftSeconds.length !== r.shifts ||
    !shiftSeconds.length ||
    shiftSeconds.length > 1000
  )
    return false;
  let seconds = 0,
    longest = 0;
  for (const value of shiftSeconds) {
    if (!Number.isInteger(value) || value < 1 || value > r.seconds)
      return false;
    seconds += value;
    longest = Math.max(longest, value);
  }
  // The source rounds individual shifts and the total separately. Keep both
  // as published, allowing at most one second of rounding across the chart.
  return (
    longest === r.longest &&
    Math.abs(seconds - r.seconds) <= (r.shifts === 1 ? 0 : 1)
  );
}
