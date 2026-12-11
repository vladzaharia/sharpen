import { tableExists } from "../games";
import { onGameMerged } from "../league/game-merged";

// A rink event matched to the absorbed game follows the survivor, and a person's pick with it. Where both games hold a live event of the same team, a person's pick wins over an automatic match and is kept; otherwise (and between two picks) the survivor's stays. The loser is freed for the next match.
onGameMerged(
  "game_rink_events",
  (sql, from, to) => {
    if (!tableExists(sql, "game_rink_events")) return;
    sql.exec(
      "UPDATE game_rink_events SET game_id = NULL, matched = NULL WHERE game_id = ?1 AND gone_at IS NULL AND matched IS NOT 'person' AND EXISTS (SELECT 1 FROM game_rink_events k WHERE k.team_id = game_rink_events.team_id AND k.game_id = ?2 AND k.gone_at IS NULL AND k.matched = 'person')",
      to,
      from,
    );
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

// What each source last said of the absorbed game's fields is not the survivor's; the survivor keeps its own.
onGameMerged(
  "game_field_values",
  (sql, from) => {
    if (!tableExists(sql, "game_field_values")) return;
    sql.exec("DELETE FROM game_field_values WHERE game_id = ?", from);
  },
  { tables: ["game_field_values"] },
);
