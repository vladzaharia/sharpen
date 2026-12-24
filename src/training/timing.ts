export type Measured = {
  started?: number;
  pauses?: [number, number][];
};
export const maxWorkoutSeconds = 24 * 60 * 60;
/** How long after it stopped a session can still be logged at its own hour. */
export const maxAgoSeconds = 30 * 24 * 60 * 60;
/** Native bridge instants are epoch milliseconds, like the phone agenda. */
export type HealthWorkout = {
  id: string;
  kind: "hockey" | "strength";
  start: number;
  end: number;
  pauses: [number, number][];
};
export function elapsedSeconds(time: Measured, end: number) {
  if (time.started === undefined) return;
  return Math.max(
    0,
    end -
      time.started -
      (time.pauses ?? []).reduce((t, [a, b]) => t + b - a, 0),
  );
}
// The only projection that may cross the native health bridge. No identities,
// routine names, notes, rosters, future plans, estimated durations or readings.
export function healthWorkout(
  kind: HealthWorkout["kind"],
  entry: Measured & { id: string; at: number },
): HealthWorkout | undefined {
  const { id, started, at } = entry;
  if (
    !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id) ||
    started === undefined ||
    !Number.isSafeInteger(started) ||
    started < 1 ||
    !Number.isSafeInteger(at) ||
    at <= started ||
    at > 8_640_000_000_000 ||
    at - started > maxWorkoutSeconds ||
    (entry.pauses?.length ?? 0) > 200
  )
    return;
  let start = started,
    end = at;
  const pauses: [number, number][] = [];
  for (const [a, b] of entry.pauses ?? []) {
    const last = pauses.at(-1);
    if (
      !Number.isSafeInteger(a) ||
      !Number.isSafeInteger(b) ||
      a < (last?.[1] ?? start) ||
      b <= a ||
      b > at
    )
      return;
    if (a === start) start = b;
    else if (last && a === last[1]) last[1] = b;
    else pauses.push([a, b]);
  }
  const tail = pauses.at(-1);
  if (tail?.[1] === at) {
    end = tail[0];
    pauses.pop();
  }
  if (end <= start) return;
  return {
    kind,
    id,
    start: start * 1000,
    end: end * 1000,
    pauses: pauses.map(([a, b]) => [a * 1000, b * 1000]),
  };
}
