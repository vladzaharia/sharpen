import type { Core } from "../core/module";
import { InputError } from "../errors";
import { accountNames } from "../people/facts";
import { sha256Hex } from "../sha256";
import { forgetDivisionSeason } from "./league/division-rows";
import { requestReplan, stopSeasonJobs } from "./league/jobs";
import { sourceOf, sourceOff } from "./league/sources";
import { closeRow, type ReviewRow } from "./league/sync";
import { endSeasonAlerts } from "./playoff";
import type { SeasonRow } from "./season";
import { seasonKey } from "./season-label";

type Sql = Pick<SqlStorage, "exec">;
type Viewer = { actor: string; guild: string; env?: Core["env"] };

export const isSeasonChange = (action: unknown) =>
  action === "season-delete" || action === "season-restore";

const key = (row: SeasonRow) =>
  [row.provider, row.league_ref, row.season_ref] as const;
const hash = (value: unknown) =>
  sha256Hex(new TextEncoder().encode(JSON.stringify(value)));

/** Rebuild the same impact from every team, including archived or conflicted ones.
 * Only the digest crosses the form, never player records, review text or a source link. */
export function seasonImpact(
  sql: Sql,
  row: SeasonRow,
  now: number,
  viewer: Viewer,
  zone?: string,
) {
  const games = sql
    .exec<{
      id: string;
      team_id: string;
      game_ref: string | null;
      starts_at: number;
      ends_at: number;
      status: string;
      kind: string;
      archived_at: number | null;
      time_issue: string | null;
      revision: number;
    }>(
      `SELECT id, team_id, game_ref, starts_at, ends_at, status, kind, archived_at, time_issue, revision
      FROM games WHERE provider=? AND league_ref=? AND season_ref=? ORDER BY starts_at,id`,
      ...key(row),
    )
    .toArray();
  const teams = sql
    .exec<{
      id: string;
      name: string;
      active: number;
      confirmed_at: number | null;
      source: string | null;
      league_team_ref: string | null;
      conflict: string | null;
      sync: string | null;
    }>(
      `SELECT t.id, t.name, t.archived_at IS NULL AS active, l.confirmed_at, s.source, l.league_team_ref, l.conflict, l.sync
      FROM teams t LEFT JOIN team_league_links l ON t.id=l.team_id AND l.provider=?1 AND l.league_ref=?2 AND l.season_ref=?3
      LEFT JOIN team_league_sources s ON s.team_id=t.id
      WHERE l.team_id IS NOT NULL OR t.id IN (SELECT team_id FROM games WHERE provider=?1 AND league_ref=?2 AND season_ref=?3)
      ORDER BY t.name COLLATE NOCASE, t.id`,
      ...key(row),
    )
    .toArray();
  const reviews = sql
    .exec<ReviewRow>(
      `SELECT * FROM league_review WHERE decision IS NULL AND (
       (kind IN ('edited','missing','result','adopt') AND json_extract(detail,'$.source') IS NOT 'rink'
         AND game_id IN (SELECT id FROM games WHERE provider=?1 AND league_ref=?2 AND season_ref=?3))
       OR (kind='roster_removed' AND json_extract(detail,'$.provider')=?1
         AND json_extract(detail,'$.leagueRef')=?2 AND json_extract(detail,'$.season')=?3))
       ORDER BY id`,
      ...key(row),
    )
    .toArray();
  const unsettled = games.filter(
    (g) => g.status === "scheduled" || g.status === "postponed",
  );
  const blocking = unsettled.filter(
    (g) =>
      g.ends_at > now ||
      g.time_issue !== null ||
      (g.status === "postponed" && g.archived_at === null),
  );
  const missing = unsettled.filter(
    (g) =>
      g.status === "scheduled" && g.ends_at <= now && g.kind !== "practice",
  ).length;
  const available =
    Boolean(sourceOf(row.provider)) &&
    !sourceOff(viewer.env ?? {}, row.provider);
  const connected = teams.filter(
    (t) =>
      available &&
      t.active &&
      t.league_team_ref &&
      t.conflict === null &&
      t.source === row.provider,
  );
  const impact = {
    deletedAt: row.removed_at,
    teams: teams.map(({ name }) => name),
    connected: connected.length,
    first: games[0]?.starts_at ?? row.first_game_at,
    last: games.at(-1)?.starts_at ?? row.last_game_at,
    games: games.length,
    blocking: blocking.length,
    firstBlocker: blocking[0]?.id,
    missing,
    reviews: reviews.length,
    version: row.removal_version,
  };
  return {
    games,
    reviews,
    teams,
    preview: {
      ...impact,
      // Outside the token: a new sweater name changes nothing that was reviewed.
      deletedBy: row.removed_at === null ? null : deletedBy(sql, row),
      token: hash([
        viewer.guild,
        viewer.actor,
        zone,
        row,
        impact,
        teams,
        games,
        reviews,
      ]),
    },
  };
}

/** The name of who deleted it, from the season's own record; null when that account is not known. */
function deletedBy(sql: Sql, row: SeasonRow): string | null {
  const last = sql
    .exec<{ actor_id: string }>(
      "SELECT actor_id FROM team_audit WHERE subject = ? AND json_extract(after, '$.deleted') = 1 ORDER BY at DESC, rowid DESC LIMIT 1",
      `season:${row.provider}:${row.league_ref}:${row.season_ref}`,
    )
    .toArray()[0];
  return last
    ? (accountNames(sql, [last.actor_id]).get(last.actor_id) ?? null)
    : null;
}

type Payload = Record<string, unknown>;
export const seasonRequest = (payload: Payload) =>
  hash([
    payload.action,
    payload.season,
    payload.preview,
    payload.confirmed,
    payload.acknowledged,
  ]);

/** A reversible removal keeps the season and every join used by past results.
 * The caller owns the Workshop transaction, authorization and request ledger. */
export function changeSeason(
  core: Core,
  row: SeasonRow,
  actor: string,
  payload: Payload,
  now: number,
  zone?: string,
) {
  const { sql, kv } = core.storage;
  const restoring = payload.action === "season-restore";
  const { preview, games, reviews, teams } = seasonImpact(
    sql,
    row,
    now,
    {
      actor,
      guild: core.league?.guildId ?? "",
      env: core.env,
    },
    zone,
  );
  if (
    payload.season !== seasonKey(row) ||
    payload.confirmed !== true ||
    restoring !== (row.removed_at !== null) ||
    preview.token !== payload.preview
  )
    throw new InputError("The season changed. Review it again.");
  if (!restoring) {
    if (preview.blocking)
      throw new InputError("Finish, reschedule or cancel open games first.");
    if ((preview.missing || preview.reviews) && payload.acknowledged !== true)
      throw new InputError("Confirm the outstanding results and reviews.");
  }
  sql.exec(
    `UPDATE league_seasons SET removed_at=?, restored_at=?, removal_version=removal_version+1
            WHERE provider=? AND league_ref=? AND season_ref=?`,
    restoring ? null : now,
    restoring ? now : null,
    ...key(row),
  );
  // Even a discovery removed before the next tick must never auto-start on restore.
  kv.put(`season-decided:${seasonKey(row)}`, now);
  if (!restoring) {
    stopSeasonJobs(core, row, games, teams);
    // A restored season starts with no goals: they are set again.
    sql.exec("DELETE FROM season_goals WHERE season = ?", seasonKey(row));
    forgetDivisionSeason(sql, row);
    for (const review of reviews)
      closeRow({ sql, now }, review, "season-deleted");
    for (const team of teams) endSeasonAlerts(core, team.id, now);
    sql.exec(
      `UPDATE posts SET active=0, revision=revision+1 WHERE active=1 AND module='team'
      AND ((kind='league-alert' AND subject=?1) OR (message_id IS NULL AND EXISTS
          (SELECT 1 FROM games g WHERE g.provider=?2 AND g.league_ref=?3 AND g.season_ref=?4
           AND substr(posts.id,1,length(g.id)+6)='game:' || g.id || ':')))`,
      `season:${seasonKey(row)}`,
      ...key(row),
    );
  }
  requestReplan(core, now);
  return {
    seasonChange: seasonRequest(payload),
    version: row.removal_version + 1,
  };
}
