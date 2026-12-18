import { fixtureSide, type JerseyHint, storedJerseys } from "./core/jerseys";

/** Signed club links may use any team which opted in. After authentication,
 * narrow the same decision to this player's teams. Keep the fixture, its
 * date, the team IDs and the roster entirely inside the Workshop. */
export function signInJersey(
  sql: Pick<SqlStorage, "exec">,
  now: number,
  teamIds?: readonly string[],
): JerseyHint | undefined {
  if (teamIds?.length === 0) return;
  const rows = sql.exec<{
    jerseys: string;
    home: number | null;
    kind: string | null;
  }>(
    `SELECT t.jerseys, g.home, g.kind
     FROM teams t LEFT JOIN games g ON g.id = (
       SELECT id FROM games WHERE team_id=t.id AND archived_at IS NULL
         AND status='scheduled' AND kind IN ('game','playoff') AND starts_at>=?
       ORDER BY starts_at,id LIMIT 1)
     WHERE t.archived_at IS NULL AND t.jerseys IS NOT NULL
       AND (? IS NULL OR t.id IN (SELECT value FROM json_each(?)))
     ORDER BY g.starts_at IS NULL,g.starts_at,t.id`,
    now,
    teamIds ? 1 : null,
    teamIds ? JSON.stringify(teamIds) : null,
  );
  for (const row of rows) {
    const settings = storedJerseys(row.jerseys);
    if (!settings || settings.loginJersey === "app") continue;
    const expectedSide =
      settings.loginJersey === "next" && row.kind
        ? fixtureSide({ kind: row.kind, home: row.home })
        : undefined;
    return {
      jerseyColors: settings.jerseyColors,
      ...(expectedSide && { expectedSide }),
    };
  }
}
