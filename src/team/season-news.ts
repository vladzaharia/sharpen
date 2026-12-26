/** A new season, said to each Captain once a season and team (discord 03). The source's own read fills the games. */
import { enqueueNotice } from "../core/delivery";
import { dayOfDate, gameDateTime } from "../core/game-clock";
import type { Core } from "../core/module";
import { alert, name, press } from "../discord/parts";
import { webUrl } from "../discord-layout";
import { captains } from "./wants";

export const seasonNewsPrefix = "season-news:";

type Coming = {
  team_id: string;
  team: string;
  provider: string;
  league_ref: string;
  season_ref: string;
  season: string;
  games: number;
  first: number;
  zone: string;
};

/**
 * Linked seasons that have games and none of them begun, of a team that has played another season:
 * a team just set up hears nothing, and neither does a season already under way.
 */
const coming = (core: Core, now: number) =>
  core.storage.sql
    .exec<Coming>(
      `SELECT g.team_id, t.name AS team, g.provider, g.league_ref, g.season_ref, s.name AS season,
              SUM(g.status = 'scheduled') AS games, MIN(g.starts_at) AS first, g.time_zone AS zone
       FROM games g
       JOIN teams t ON t.id = g.team_id AND t.archived_at IS NULL
       JOIN team_league_links l ON l.team_id = g.team_id AND l.provider = g.provider AND l.league_ref = g.league_ref AND l.season_ref = g.season_ref
       JOIN league_seasons s ON s.provider = g.provider AND s.league_ref = g.league_ref AND s.season_ref = g.season_ref AND s.removed_at IS NULL
       WHERE EXISTS (SELECT 1 FROM games p WHERE p.team_id = g.team_id AND p.starts_at <= ?1 AND p.season_ref IS NOT NULL
                     AND (p.provider <> g.provider OR p.league_ref <> g.league_ref OR p.season_ref <> g.season_ref))
       GROUP BY g.team_id, g.provider, g.league_ref, g.season_ref
       HAVING MIN(g.starts_at) > ?1 AND SUM(g.status = 'scheduled') > 0`,
      now,
    )
    .toArray();

export function sweepSeasonNews(core: Core, now: number) {
  const { storage } = core;
  const found = coming(core, now).filter(
    (row) =>
      !storage.kv.get(
        `season-told:${row.team_id}:${row.provider}:${row.league_ref}:${row.season_ref}`,
      ),
  );
  if (!found.length) return;
  const heard = [...captains(core)];
  const guildId = storage.kv.get<string>("guild-id") ?? "";
  for (const row of found) {
    const key = `season-told:${row.team_id}:${row.provider}:${row.league_ref}:${row.season_ref}`;
    const readers = heard.filter((one) => one.teamId === row.team_id);
    // Without a Captain yet, the next pass looks again.
    if (!readers.length) continue;
    const day = (seconds: number) =>
      dayOfDate(
        gameDateTime(seconds, row.zone).toPlainDate(),
        gameDateTime(now, row.zone).toPlainDate(),
      );
    const message = alert({
      say: `${name(row.team)}: ${name(row.season)} is up: ${row.games} ${row.games === 1 ? "game" : "games"} from ${day(row.first)}`,
      buttons: [
        press("rally", webUrl("/apps/gameday", guildId), {
          label: "Look in Rally",
        }),
      ],
    });
    storage.kv.put(key, now);
    for (const { one } of readers)
      enqueueNotice(storage, {
        id: `${seasonNewsPrefix}${row.team_id}:${row.provider}:${row.league_ref}:${row.season_ref}:${one.personId}`,
        userId: one.discordId,
        ring: "captain.league",
        startsAt: null,
        module: "team",
        at: Date.now(),
        message,
      });
  }
}
