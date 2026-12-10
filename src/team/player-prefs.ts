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

export function playerPrefs(sql: Sql, personId: string): PlayerPrefs {
  const row = sql
    .exec<{ sub_requests: SubRequests; sub_positions: string | null }>(
      "SELECT sub_requests, sub_positions FROM player_prefs WHERE person_id = ?",
      personId,
    )
    .toArray()[0];
  return {
    subRequests: row?.sub_requests ?? "teams",
    subPositions: row?.sub_positions
      ? (JSON.parse(row.sub_positions) as string[])
      : [],
  };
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
  const next = { ...playerPrefs(sql, personId), ...patch };
  const positions = [...new Set(next.subPositions)];
  sql.exec(
    `INSERT INTO player_prefs (person_id, sub_requests, sub_positions) VALUES (?, ?, ?)
     ON CONFLICT(person_id) DO UPDATE SET sub_requests = excluded.sub_requests, sub_positions = excluded.sub_positions`,
    personId,
    next.subRequests,
    positions.length ? JSON.stringify(positions) : null,
  );
  return { subRequests: next.subRequests, subPositions: positions };
}
