/**
 * What the courier says of its machine with a question for work: fixed words and numbers within
 * limits, everything else refused. `video/places/report.py` sends it.
 */
export const limits = {
  numbers: {
    courier: [1, 9999],
    macos: [0, 999999],
    up: [0, 4102444800],
    disk: [0, 100000],
    memory: [0, 1024],
  },
  words: {
    why: [
      "none",
      "house",
      "memory",
      "disk",
      "heat",
      "test",
      "walls",
      "unclean",
      "port",
      "stopped",
      "update",
      "unknown",
    ],
    heat: ["cool", "hot", "unknown"],
    ended: ["app", "walls", "busy", "program", "stopped", "stuck", "silent"],
    // Only a failure is said: how an update by itself ended, and whether none did well for long.
    update: [
      "walls",
      "failed",
      "foreign",
      "late",
      "late_walls",
      "late_failed",
      "late_foreign",
    ],
  },
  flags: ["left"],
  last: { film: [0, 600], took: [0, 600], others: [0, 1024] },
} as const;
/** A courier below this is told it is too old and gets no games. */
export const oldestCourier = 1;
/** A courier from here on may say `spare` and be told of spare time. */
export const spareCourier = 2;
/** A courier from here on hands over a record, so it may make the skeletons of new film. */
export const bodiesCourier = 3;

export const STOP_WORDS = ["all", "games", "none"] as const;
export type StopWord = (typeof STOP_WORDS)[number];
export type Report = {
  courier: number;
  macos?: number;
  up?: number;
  why?: string;
  disk?: number;
  memory?: number;
  heat?: string;
  left?: boolean;
  last?: { film: number; took: number; others: number; ended: string } | null;
  update?: (typeof limits.words.update)[number];
};

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
function fits(
  said: Record<string, unknown>,
  numbers: Record<string, readonly [number, number]>,
  words: readonly (keyof typeof limits.words)[],
  others: readonly string[] = [],
) {
  return (
    Object.keys(said).length ===
      Object.keys(numbers).length + words.length + others.length &&
    Object.entries(numbers).every(([name, [low, high]]) => {
      const value = said[name];
      return (
        Number.isInteger(value) && Number(value) >= low && Number(value) <= high
      );
    }) &&
    words.every((name) =>
      (limits.words[name] as readonly unknown[]).includes(said[name]),
    )
  );
}
export function reportOf(said: unknown): Report | null {
  if (!record(said)) return null;
  const { last } = said;
  // Left out when no update failed.
  const words =
    "update" in said
      ? (["why", "heat", "update"] as const)
      : (["why", "heat"] as const);
  return fits(said, limits.numbers, words, ["left", "last"]) &&
    typeof said.left === "boolean" &&
    (last === null || (record(last) && fits(last, limits.last, ["ended"])))
    ? (said as Report)
    : null;
}
