/** The league moved the game and not all can come: the Captain is asked whom to ask. */

import { syncScheduleAlerts } from "../../src/team/schedule-alerts";
import { type Bench, type Out, stored } from "./bench";
import { answers, club, crests, game, positions, TEAM } from "./club";
import { saying } from "./league-moves";
import type { Scene } from "./scene";

export const listed = async (bench: Bench) => {
  await club("2026-12-10T09:00", game(), crests, positions)(bench);
  await bench.alarm();
  await answers({ Germaine: "in", Dolo: "in" })(bench);
  await bench.inServer((_, sql) => {
    for (const [seq, person] of ["Braden", "Wu", "Reed"].entries()) {
      sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = ?", person);
      sql.exec(
        "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES (?, ?, 'W', ?, 'Hollander', 0) ON CONFLICT DO NOTHING",
        TEAM,
        person,
        seq,
      );
    }
  });
};

/** The league moved the game an hour and a half ago, and two can't come. */
export const movedGame = async (bench: Bench) => {
  await answers({ Shoresy: "out", Jonesy: "out" })(bench);
  await bench.inServer((core, sql) => {
    const now = Math.floor(Date.now() / 1000);
    sql.exec(
      "UPDATE games SET starts_at = starts_at + 2700, moved_at = ? WHERE id = 'northshore'",
      now - 5400,
    );
    syncScheduleAlerts(core, now);
  });
};

export default [
  {
    page: "01",
    title: "Moved: What Hollander gets",
    ...stored(listed, async (bench) => {
      bench.at("2026-12-10T18:00");
      await movedGame(bench);
      await bench.alarm();
      return saying(bench, "can't make") as Out;
    }),
  },
] satisfies Scene[];
