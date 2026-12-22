type Sql = Pick<SqlStorage, "exec">;

/** Notes whose a deleted game was, in the Game Day ledger: it goes with the ledger's other rows after 7 days, as long as a phone keeps a game. */
export function noteGoneGame(sql: Sql, gameId: string, teamId: string) {
  sql.exec(
    "INSERT OR REPLACE INTO gameday_ops (id, result, created_at) VALUES (?, ?, ?)",
    `gone:${gameId}`,
    JSON.stringify({ team: teamId }),
    Date.now(),
  );
}

/** The team of a game deleted in the last 7 days. */
export function goneGameTeam(sql: Sql, gameId: string): string | undefined {
  const row = sql
    .exec<{ result: string }>(
      "SELECT result FROM gameday_ops WHERE id = ?",
      `gone:${gameId}`,
    )
    .toArray()[0];
  return row && (JSON.parse(row.result) as { team: string }).team;
}
