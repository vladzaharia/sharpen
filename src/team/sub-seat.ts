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
