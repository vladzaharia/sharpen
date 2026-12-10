import { tableExists } from "../games";
import { onGameMerged } from "../league/game-merged";

// A rink event matched to the absorbed game follows the survivor, and a person's pick with it; where the survivor holds a live event of the same team already, the absorbed one is freed for the next match.
onGameMerged(
  "game_rink_events",
  (sql, from, to) => {
    if (!tableExists(sql, "game_rink_events")) return;
    sql.exec(
      "UPDATE game_rink_events SET game_id = NULL, matched = NULL WHERE game_id = ?1 AND gone_at IS NULL AND EXISTS (SELECT 1 FROM game_rink_events k WHERE k.team_id = game_rink_events.team_id AND k.game_id = ?2 AND k.gone_at IS NULL)",
      from,
      to,
    );
    sql.exec(
      "UPDATE game_rink_events SET game_id = ? WHERE game_id = ?",
      to,
      from,
    );
  },
  { tables: ["game_rink_events"] },
);
