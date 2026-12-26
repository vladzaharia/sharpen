/** The league's own times, as the scenes and tests seed them. */

import { syncScheduleAlerts } from "../../src/team/schedule-alerts";
import { type Bench, clock } from "./bench";

/** A difference between the league and a game: the league's time or rink, waiting for the Captain. */
export const moved =
  (changes: { game: string; time?: string; rink?: string }[]) =>
  (bench: Bench) =>
    bench.inServer((core, sql) => {
      const now = Math.floor(Date.now() / 1000);
      // Without a place for the Captains' thread the question goes to each of them.
      sql.exec(
        "UPDATE teams SET channel_id = NULL, channel_confirmed_at = NULL",
      );
      for (const { game, time, rink } of changes) {
        const row = sql
          .exec<{ team_id: string; rink: string }>(
            "SELECT team_id, rink FROM games WHERE id = ?",
            game,
          )
          .one();
        sql.exec(
          `INSERT INTO league_review (id, game_id, team_id, kind, subject, field, detail, created_at, updated_at)
           VALUES (?, ?, ?, 'edited', ?, ?, ?, ?, ?)`,
          `${game}-moved`,
          game,
          row.team_id,
          game,
          time ? "time" : "rink",
          JSON.stringify({
            source: "league",
            yours: time ? "" : row.rink,
            // As the league's reader writes a time.
            league: time?.replace("T", " ") ?? rink,
            ...(time ? { key: clock(time) } : {}),
            seenAt: now,
          }),
          now,
          now,
        );
      }
      syncScheduleAlerts(core, now);
    });

/** The newest message that has these words. */
export const saying = (bench: Bench, words: string) =>
  [...bench.out]
    .reverse()
    .find((out) => JSON.stringify(out.message).includes(words));
