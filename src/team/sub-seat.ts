import { enqueueNotice } from "../core/delivery";
import type { Message } from "../protocol";

export const captainPrefix = "sub-cap:";

/** The seat a sub accepted for a game: its kind and position (null when the ask named none); null when this person is not a seated sub for it. */
export function acceptedSpot(
  sql: Pick<SqlStorage, "exec">,
  gameId: string,
  personId: string,
): { kind: "skater" | "goalie"; position: string | null } | null {
  const row = sql
    .exec<{ kind: "skater" | "goalie"; position: string | null }>(
      `SELECT sub_asks.kind, sub_asks.position FROM sub_ask_people JOIN sub_asks ON sub_asks.id = sub_ask_people.ask_id
       WHERE sub_asks.game_id = ? AND sub_ask_people.person_id = ? AND sub_ask_people.state = 'accepted'
       ORDER BY sub_asks.started_at DESC, sub_asks.id DESC LIMIT 1`,
      gameId,
      personId,
    )
    .toArray()[0];
  return row ? { kind: row.kind, position: row.position } : null;
}

/** The asker's own message of an ask: sent once, then edited. It never rings (`sub-captain.ts`). */
export function queueCaptain(sql: Pick<SqlStorage, "exec">, askId: string) {
  const to = sql
    .exec<{ discord_id: string }>(
      "SELECT r.discord_id FROM sub_asks a JOIN profiles r ON r.person_id = a.started_by WHERE a.id = ?",
      askId,
    )
    .toArray()[0]?.discord_id;
  if (to)
    enqueueNotice(
      { sql },
      {
        id: `${captainPrefix}${askId}`,
        userId: to,
        ring: "dm.night",
        startsAt: null,
        module: "team",
        replace: true,
        at: Date.now(),
        message: {} as Message,
      },
    );
}

/** A sub's own In replaces the yes a Captain or Alternate passed on: the answer and the request are theirs from now. */
export function ownIn(
  sql: Pick<SqlStorage, "exec">,
  gameId: string,
  personId: string,
  source: string,
) {
  // Some servers answer before the ask's tables exist.
  if (
    !sql
      .exec("SELECT 1 FROM sqlite_master WHERE name = 'sub_ask_people'")
      .toArray().length
  )
    return;
  const theirs = sql
    .exec<{ ask_id: string }>(
      "UPDATE sub_ask_people SET answered_by = NULL, tapped_at = NULL WHERE person_id = ? AND state = 'accepted' AND answered_by IS NOT NULL AND ask_id IN (SELECT id FROM sub_asks WHERE game_id = ?) RETURNING ask_id",
      personId,
      gameId,
    )
    .toArray();
  if (!theirs.length) return;
  sql.exec(
    "UPDATE availability SET set_by = ?1, source = ?2 WHERE game_id = ?3 AND person_id = ?1 AND status = 'in'",
    personId,
    source,
    gameId,
  );
  // The asker's Undo leaves their message.
  for (const { ask_id } of theirs) queueCaptain(sql, ask_id);
}
