/** A division of four in storage, two games a day from January 1, so 20 days give the 30 games strength speaks at. */
const ROUNDS = [
  [
    [0, 1],
    [2, 3],
  ],
  [
    [2, 0],
    [3, 1],
  ],
  [
    [0, 3],
    [1, 2],
  ],
] as const;

export function seedResults(
  sql: SqlStorage,
  provider: string,
  teams: readonly [string, string, string, string],
  score: (team: string, against: string) => number,
  days = 20,
) {
  for (const team of teams)
    sql.exec(
      "INSERT OR REPLACE INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, division, seen_at) VALUES (?, 'l', 's', ?, ?, 'd', 0)",
      provider,
      team,
      team,
    );
  for (const team of teams)
    sql.exec(
      "INSERT OR REPLACE INTO division_skaters (provider, league_ref, season_ref, division_ref, league_team_ref, player_ref, name, games, goals, assists, points, pim, fetched_at) VALUES (?, 'l', 's', 'd', ?, ?, 'n', 0, 0, 0, 0, 0, 0)",
      provider,
      team,
      `${team}-skater`,
    );
  sql.exec("DELETE FROM division_results");
  for (let day = 0; day < days; day++)
    for (const [i, [h, a]] of (ROUNDS[day % 3] ?? ROUNDS[0]).entries())
      sql.exec(
        "INSERT INTO division_results (provider, league_ref, season_ref, division_ref, game_ref, home_ref, away_ref, home_score, away_score, local_start, fetched_at) VALUES (?, 'l', 's', 'd', ?, ?, ?, ?, ?, ?, 0)",
        provider,
        `r${String(day).padStart(3, "0")}-${i}`,
        teams[h],
        teams[a],
        score(teams[h], teams[a]),
        score(teams[a], teams[h]),
        `${new Date(Date.UTC(2030, 0, 1 + day)).toISOString().slice(0, 10)}T19:00:00`,
      );
}
