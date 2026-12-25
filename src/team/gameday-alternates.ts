import {
  GamedayRefusal,
  gamedayTeam,
  type OpResult,
  unseenGame,
} from "./gameday";
import type { GameCaller } from "./gameday-games";
import { personOf } from "./positions";
import { isOnTeam, type RankRoles, rankDetail, setOverride } from "./ranks";

/**
 * A Captain names the team's Alternates: a player becomes an Alternate, or an Alternate a player again. `setOverride`
 * is the one place that writes, so the change is stored and recorded as a manager's is.
 */
export const isAlternateAction = (action: unknown) =>
  action === "alternate-set";

/** Applies it inside the caller's `runMutation` transaction; the Captain's rank is read here, when the op is applied. */
export function applyAlternateOp(
  caller: GameCaller & { settings: RankRoles },
  payload: Record<string, unknown>,
): OpResult {
  const sql = caller.core.storage.sql;
  const teamId = gamedayTeam(sql, caller, payload.teamId);
  // A manager without the seat names Alternates in Front Office.
  if (caller.rank(teamId) !== "captain") throw unseenGame();
  const { rank } = payload;
  if (rank !== "alternate" && rank !== "player")
    throw new GamedayRefusal("This request is out of date.", "bad-input");
  const personId = String(payload.personId ?? "");
  const standing = sql
    .exec("SELECT 1 FROM people WHERE id = ? AND merged_into IS NULL", personId)
    .toArray().length;
  if (!standing || !isOnTeam(sql, caller.settings, personId, teamId))
    throw new GamedayRefusal("Not on this team.", "bad-input");
  const detail = rankDetail(sql, caller.settings, personId, teamId);
  if (
    personId === personOf(sql, caller.discordId) ||
    detail.effective === "captain" ||
    // A manager's Captain letter that still waits is not a Captain's to replace.
    (detail.waits && detail.override === "captain")
  )
    throw new GamedayRefusal("Only a manager can change that.", "bad-input");
  // Without an account a letter waits for a manager.
  if (!detail.effective)
    throw new GamedayRefusal("They have not signed in yet.", "bad-input");
  const changed = detail.effective !== rank;
  if (changed)
    setOverride(
      sql,
      // This action has let the Captain in; the writer asks for a manager.
      { administrator: false, manager: true },
      teamId,
      personId,
      // What the roles already give is stored as no letter, so it follows them.
      rank === detail.fromRoles ? null : rank,
      caller.discordId,
      undefined,
      caller.settings,
    );
  return {
    saved: true,
    changed,
    current: { teamId, personId, rank },
    revision: 0,
  };
}
