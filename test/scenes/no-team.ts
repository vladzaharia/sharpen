import type { Bench } from "./bench";
import { PEOPLE } from "./club";

/** Reed is in the server and on no team of it. */
export async function noTeam(bench: Bench) {
  const held = PEOPLE.Reed.roles;
  PEOPLE.Reed.roles = [];
  bench.undo.push(() => {
    PEOPLE.Reed.roles = held;
  });
  await bench.inServer((_, sql) => {
    sql.exec(
      "INSERT OR IGNORE INTO members (id, name) VALUES (?, 'Reed')",
      PEOPLE.Reed.id,
    );
    sql.exec("DELETE FROM team_players WHERE person_id = 'Reed'");
    sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = 'Reed'");
  });
}
