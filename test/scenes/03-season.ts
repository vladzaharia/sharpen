import { type Bench, clock, stored } from "./bench";
import { club } from "./club";
import type { Scene } from "./scene";

/** The fall is played, and the league has put the spring up with two games for the Owls. */
export const spring = async (bench: Bench) => {
  await bench.inServer((_, sql) => {
    for (const [ref, name] of [
      ["1", "Fall 2026"],
      ["2", "Winter 2027"],
    ])
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, name, discovered_at) VALUES ('khl', '990001', ?, ?, 1)",
        ref,
        name,
      );
    sql.exec(
      "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('ice-owls', 'khl', '990001', '2', '920001', 'test', 1)",
    );
    for (const [id, season, at] of [
      ["fall", "1", "2026-11-03T21:00"],
      ["spring-1", "2", "2027-01-05T21:00"],
      ["spring-2", "2", "2027-01-12T21:00"],
    ] as const)
      sql.exec(
        `INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, created_at, updated_at)
         VALUES (?, 'ice-owls', 'khl', '990001', ?, ?, ?, ?, 'America/Los_Angeles', ?, ?, 'Wolves', 'league', 1, 1)`,
        id,
        season,
        id,
        clock(at),
        clock(at) + 4500,
        at.slice(0, 10),
        at.slice(11),
      );
  });
};

export const morning = async (bench: Bench) => {
  bench.at("2026-12-21T09:00");
  await bench.alarm(3);
};

export default [
  {
    page: "03",
    title: "A new season",
    ...stored(club("2026-12-21T08:00", spring), morning),
  },
] satisfies Scene[];
