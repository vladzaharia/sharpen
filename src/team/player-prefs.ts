import { InputError } from "../errors";
import { POSITIONS } from "./positions";

type Sql = Pick<SqlStorage, "exec">;

export const SUB_REQUEST_CHOICES = ["off", "teams", "any"] as const;
export type SubRequests = (typeof SUB_REQUEST_CHOICES)[number];

export type PlayerPrefs = {
  /** Who may ask the player to sub. No stored row means "teams". */
  subRequests: SubRequests;
  /** Positions the player subs at; empty means any. */
  subPositions: string[];
};

const PREF_KEYS = ["subRequests", "subPositions"];

export type PlayerPrefsPatch = Partial<PlayerPrefs>;

export type SubWindow = { until: number | null; expectedVersion: number };

/** An unspecified skater request still can't go to a goalie-only sub. */
export const subPositionAllowed = (
  positions: readonly string[],
  kind: "skater" | "goalie",
  position?: string | null,
) =>
  positions.length === 0 ||
  (kind === "goalie"
    ? positions.includes("G")
    : position && position !== "S"
      ? position !== "G" && positions.includes(position)
      : positions.some((p) => p !== "G"));

/** Only the player sees the revision, including when an earlier window has expired. */
export function playerPrefs(
  sql: Sql,
  personId: string,
  now?: number,
): PlayerPrefs & {
  subVersion?: number;
  subAvailableUntil?: number;
} {
  const row = sql
    .exec<{
      sub_requests: SubRequests;
      sub_positions: string | null;
      sub_version: number;
      sub_available_until: number | null;
    }>(
      "SELECT sub_requests, sub_positions, sub_version, sub_available_until FROM player_prefs WHERE person_id = ?",
      personId,
    )
    .toArray()[0];
  return {
    subRequests: row?.sub_requests ?? "teams",
    subPositions: row?.sub_positions
      ? (JSON.parse(row.sub_positions) as string[])
      : [],
    ...(now !== undefined && row?.sub_version
      ? { subVersion: row.sub_version }
      : {}),
    ...(now !== undefined &&
    row?.sub_requests !== "off" &&
    row?.sub_available_until &&
    row.sub_available_until > now
      ? { subAvailableUntil: row.sub_available_until }
      : {}),
  };
}

/** A tap sets a deadline, never a rolling duration. Late delivery can't lengthen consent. */
export function setSubWindow(
  sql: Sql,
  personId: string,
  now: number,
  { until, expectedVersion }: SubWindow,
) {
  if (
    until !== null &&
    (!Number.isSafeInteger(until) || until <= now || until > now + 86400)
  )
    throw new InputError("Choose an end time in the next 24 hours.", "until");
  const prefs = playerPrefs(sql, personId, now);
  if (until !== null && prefs.subRequests === "off")
    throw new InputError("Choose who may ask you to sub.");
  if (expectedVersion !== (prefs.subVersion ?? 0))
    throw new InputError(
      "Sub requests changed. Check your choices.",
      "expectedVersion",
    );
  sql.exec(
    `INSERT INTO player_prefs (person_id, sub_available_until, sub_version) VALUES (?, ?, 1)
     ON CONFLICT(person_id) DO UPDATE SET sub_available_until = excluded.sub_available_until, sub_version = sub_version + 1`,
    personId,
    until,
  );
}

/** Saves the fields given; the rest keep their value. Refuses a value outside the choices. */
export function savePlayerPrefs(
  sql: Sql,
  personId: string,
  patch: PlayerPrefsPatch,
): PlayerPrefs {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch))
    throw new InputError("Choose who may ask you to sub.");
  if (Object.keys(patch).some((key) => !PREF_KEYS.includes(key)))
    throw new InputError("Choose who may ask you to sub.");
  if (
    patch.subRequests !== undefined &&
    !SUB_REQUEST_CHOICES.includes(patch.subRequests)
  )
    throw new InputError("Choose who may ask you to sub.");
  if (
    patch.subPositions !== undefined &&
    (!Array.isArray(patch.subPositions) ||
      !patch.subPositions.every(
        (position) =>
          typeof position === "string" &&
          (POSITIONS as readonly string[]).includes(position),
      ))
  )
    throw new InputError("Choose positions from C, W, D and G.");
  const before = playerPrefs(sql, personId);
  const next = { ...before, ...patch };
  const positions = [...new Set(next.subPositions)];
  // A wider audience or different position needs a fresh opt-in. This also
  // invalidates a pending switch from an older screen on another phone.
  if (
    before.subRequests === next.subRequests &&
    before.subPositions.join() === positions.join()
  )
    return before;
  sql.exec(
    `INSERT INTO player_prefs (person_id, sub_requests, sub_positions, sub_version) VALUES (?, ?, ?, 1)
     ON CONFLICT(person_id) DO UPDATE SET sub_requests = excluded.sub_requests, sub_positions = excluded.sub_positions,
       sub_available_until = NULL, sub_version = sub_version + 1`,
    personId,
    next.subRequests,
    positions.length ? JSON.stringify(positions) : null,
  );
  return { subRequests: next.subRequests, subPositions: positions };
}
