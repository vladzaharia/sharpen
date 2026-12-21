// The processor bills and samples whole seconds. Keep the finer clock
// for replay, and require both views of the clip to overlap the session.
export function inSession(start: number, seconds: number, length: number) {
  const covers = (offset: number) =>
    offset >= -1800 &&
    offset < length &&
    offset + seconds > 0 &&
    offset + seconds <= length + 1800;
  return (
    Number.isSafeInteger(seconds) &&
    seconds > 0 &&
    seconds <= 14400 &&
    covers(start) &&
    covers(Math.round(start))
  );
}

export function splitOffset(time: number) {
  const offset = Math.round(time);
  const syncMs = Math.round((time - offset) * 1000);
  return { offset, ...(syncMs && { syncMs }) };
}
