/** A played division of a league season: the first team is the strongest, sixty games make it speak. */
export function seedDivision(
  sql: SqlStorage,
  [provider, league, season, division]: [string, string, string, string],
  teams: [string, string, string, string],
) {
  for (const ref of teams)
    sql.exec(
      "INSERT INTO league_teams(provider,league_ref,season_ref,league_team_ref,name,division,seen_at) VALUES(?,?,?,?,?,?,0)",
      provider,
      league,
      season,
      ref,
      ref,
      division,
    );
  for (const ref of teams)
    sql.exec(
      "INSERT INTO division_skaters(provider,league_ref,season_ref,division_ref,league_team_ref,player_ref,name,games,goals,assists,points,pim,fetched_at) VALUES(?,?,?,?,?,?,'n',0,0,0,0,0,0)",
      provider,
      league,
      season,
      division,
      ref,
      `${ref}-skater`,
    );
  const power = [8, 5, 3, 1];
  let game = 0;
  for (let round = 0; round < 5; round++)
    for (const [h, home] of teams.entries())
      for (const [a, away] of teams.entries()) {
        if (h === a) continue;
        sql.exec(
          "INSERT INTO division_results(provider,league_ref,season_ref,division_ref,game_ref,home_ref,away_ref,home_score,away_score,local_start,fetched_at) VALUES(?,?,?,?,?,?,?,?,?,?,0)",
          provider,
          league,
          season,
          division,
          `g${game}`,
          home,
          away,
          (power[h] ?? 0) + (round % 3),
          power[a] ?? 0,
          new Date(Date.UTC(2030, 0, 1 + game++)).toISOString().slice(0, 19),
        );
      }
}
