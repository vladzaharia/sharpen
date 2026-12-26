import { type Bench, clock, stored } from "./bench";
import { club, PEOPLE } from "./club";
import type { Scene } from "./scene";

/** Reed asks to join, and says he is the league's Holt. */
export const wanting = async (bench: Bench) => {
  await bench.inServer((_, sql) => {
    sql.exec(
      "INSERT OR IGNORE INTO members (id, name) VALUES (?, 'Reed')",
      PEOPLE.Reed.id,
    );
    sql.exec("DELETE FROM team_players WHERE person_id = 'Reed'");
    sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = 'Reed'");
    sql.exec(
      "INSERT INTO join_requests (id, person_id, team_id, asked_at) VALUES ('j1', 'Reed', 'ice-owls', ?)",
      clock("2026-12-19T12:14"),
    );
    sql.exec(
      "INSERT INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', '990001', '900001', 'Gaffney', 1)",
    );
    sql.exec(
      "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, roster_number, first_seen, last_seen) VALUES ('khl', '990001', '1', '920001', '900001', '1', 1, 1)",
    );
    sql.exec(
      "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('ice-owls', 'khl', '990001', '1', '920001', 'test', 1)",
    );
    sql.exec(
      "INSERT INTO link_suggestions (kind, subject_id, target_ref, confidence, evidence, source, created_at) VALUES ('player-league', 'Reed', 'khl:990001:900001', 1, '[\"name\"]', 'claim', 1)",
    );
  });
};

export const noon = async (bench: Bench) => {
  bench.at("2026-12-21T12:20");
  await bench.alarm(3);
};

export default [
  {
    page: "03",
    title: "Three want something",
    ...stored(club("2026-12-21T11:00", wanting), noon),
  },
  {
    page: "03",
    title: "Say no to one",
    ...stored(club("2026-12-21T11:00", wanting), async (bench) => {
      await noon(bench);
      await bench.press("Say no to one", "Hollander");
    }),
  },
] satisfies Scene[];
