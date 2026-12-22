import { Temporal } from "@js-temporal/polyfill";

/** What a local date and time mean in the team's zone. */
export type Start =
  | { kind: "at"; at: number }
  | { kind: "bad-date" }
  | { kind: "gap" | "twice"; day: string; names: [string, string] };

const nameOf = (time: Temporal.ZonedDateTime) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: time.timeZoneId,
    timeZoneName: "short",
  })
    .formatToParts(time.epochMilliseconds)
    .find((part) => part.type === "timeZoneName")?.value ?? "";

/** A time the clocks skip or repeat is never guessed at. */
export function startOf(date: string, time: string, zone: string): Start {
  let local: Temporal.PlainDateTime;
  try {
    local = Temporal.PlainDateTime.from(`${date}T${time}`, {
      overflow: "reject",
    });
  } catch {
    return { kind: "bad-date" };
  }
  const first = local.toZonedDateTime(zone, { disambiguation: "earlier" });
  const second = local.toZonedDateTime(zone, { disambiguation: "later" });
  if (first.epochMilliseconds === second.epochMilliseconds)
    return { kind: "at", at: first.epochMilliseconds / 1000 };
  return {
    kind: first.toPlainDateTime().equals(local) ? "twice" : "gap",
    day: local
      .toPlainDate()
      .toLocaleString("en-US", { month: "short", day: "numeric" }),
    names: [nameOf(first), nameOf(second)],
  };
}

/** The two readings of a repeated time, or null for every other time. */
export function twiceOf(date: string, time: string, zone: string) {
  if (!date || !time) return null;
  const start = startOf(date, time, zone);
  if (start.kind !== "twice") return null;
  const [hour = "0", minute = "00"] = time.split(":");
  return {
    label: `${Number(hour) % 12 || 12}:${minute} happens twice on ${start.day}`,
    choices: [
      { value: start.names[0], label: `${start.names[0]}, first` },
      { value: start.names[1], label: `${start.names[1]}, second` },
    ],
  };
}

const NEAR = 3 * 3600;

/** The game that stands in the way of a new start. The read does not say which
 * games are the league's, so with two candidates none is named. */
export function gameNear<
  G extends { startsAt: number; status: string; kind: string },
>(games: readonly G[], at: number): G | null {
  const near = games.filter(
    (game) =>
      (game.kind === "game" || game.kind === "playoff") &&
      (game.status === "scheduled" || game.status === "postponed") &&
      Math.abs(game.startsAt - at) < NEAR,
  );
  return near.length === 1 ? (near[0] ?? null) : null;
}

export type GameEntry = {
  team: string;
  kind: string;
  /** A team of this server, or empty for a typed name. */
  opponentTeam: string;
  opponent: string;
  date: string;
  time: string;
  pick: string;
  minutes: string;
  rink: string;
};

/** The fields of a `game-add`. */
export const addFields = (
  entry: GameEntry,
  force: boolean,
): Record<string, unknown> => ({
  teamId: entry.team,
  kind: entry.kind,
  date: entry.date,
  time: entry.time,
  ...(entry.pick && { pick: entry.pick }),
  ...(entry.minutes && { minutes: Number(entry.minutes) }),
  ...(entry.kind !== "practice" &&
    (entry.opponentTeam
      ? { opponentTeamId: entry.opponentTeam }
      : { opponent: entry.opponent.trim() })),
  rink: entry.rink.trim(),
  ...(force && { force: true }),
});

export type GameDraft = {
  kind: string;
  date: string;
  time: string;
  pick: string;
  rink: string;
  lockerRoom: string;
  /** Left out where the game has no such time. */
  dressMinutes?: string;
  opponent: string;
  minutes: string;
};

/** Only what a person changed, so a save never undoes someone else's edit;
 * null when nothing did. A practice has no opponent to send. */
export function editFields(before: GameDraft, now: GameDraft) {
  const patch: Record<string, unknown> = {};
  for (const key of ["date", "time", "rink", "lockerRoom"] as const)
    if (now[key].trim() !== before[key]) patch[key] = now[key].trim();
  if (now.dressMinutes !== before.dressMinutes)
    patch.dressMinutes = now.dressMinutes ? Number(now.dressMinutes) : null;
  if (now.kind !== "practice" && now.opponent.trim() !== before.opponent)
    patch.opponent = now.opponent.trim();
  if (now.minutes && Number(now.minutes) !== Number(before.minutes))
    patch.minutes = Number(now.minutes);
  if (now.kind !== before.kind) patch.kind = now.kind;
  if (!Object.keys(patch).length) return null;
  return { ...patch, ...(now.pick && { pick: now.pick }) };
}
