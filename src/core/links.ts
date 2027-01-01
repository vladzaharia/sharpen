import { InputError } from "../errors";
import { spellingsOf } from "../people/facts";
import { pruneDivisionRows } from "../team/league/division-rows";

/** The link kinds a person confirms (design 6). Player accounts arrive with the merge package. */
export type LinkKind =
  | "team-role"
  | "team-channel"
  | "team-league"
  | "player-account"
  | "player-league";
export type Candidate = {
  targetRef: string;
  confidence: number;
  evidence: string[];
  source?: "system" | "claim";
};

type Sql = Pick<SqlStorage, "exec">;
type Owner = { id: string; name: string };

const tableExists = (sql: Sql, name: string) =>
  sql.exec("SELECT 1 FROM sqlite_master WHERE name = ?", name).toArray()
    .length > 0;

export type LinkChange = {
  sql: Sql;
  kind: "player-league" | "team-league";
  subjectId: string;
  now: number;
};
type LinkListener = (change: LinkChange) => void;
const linkListeners: LinkListener[] = [];
/** Called inside the transaction of every league link that is confirmed, cleared or put in conflict. Returns the undo. */
export function onLinkChanged(listener: LinkListener): () => void {
  linkListeners.push(listener);
  return () => {
    const at = linkListeners.indexOf(listener);
    if (at !== -1) linkListeners.splice(at, 1);
  };
}
const changed = (sql: Sql, kind: LinkChange["kind"], subjectId: string) => {
  const now = Math.floor(Date.now() / 1000);
  for (const listener of [...linkListeners])
    listener({ sql, kind, subjectId, now });
};

/** The team_audit subject of a person passed over for a league player: before = the league player, after = the person chosen. */
export const PASSED_OVER = "passed-over:player-league";

function audit(
  sql: Sql,
  kind: LinkKind,
  subjectId: string,
  before: string | null,
  after: string | null,
  actor: string,
) {
  // The audit table belongs to the team module; core links work without it.
  if (!tableExists(sql, "team_audit")) return;
  // A player link is the person's history, a team link the team's.
  const player = kind.startsWith("player");
  sql.exec(
    "INSERT INTO team_audit (team_id, person_id, subject, before, after, actor_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    player ? null : subjectId,
    player ? subjectId : null,
    `link:${kind}`,
    before,
    after,
    actor,
    Date.now(),
  );
}

/** A merged-away player is never a link subject or target. */
function assertLive(sql: Sql, kind: LinkKind, subjectId: string, ref?: string) {
  if (!kind.startsWith("player")) return;
  const merged = sql
    .exec<{ id: string }>(
      "SELECT id FROM people WHERE merged_into IS NOT NULL AND id IN (?, ?)",
      subjectId,
      ref ?? subjectId,
    )
    .toArray();
  if (merged.length) throw new InputError("That player was merged.");
}

type Stored = "team-role" | "team-channel" | "team-league" | "player-league";
function assertStored(kind: LinkKind): asserts kind is Stored {
  if (kind === "player-account")
    throw new InputError("That link cannot be saved yet.");
}

/** A league player is `provider:league:player`; a league team for a season is `provider:league:season:team`. */
export function leagueRef(kind: "player-league", ref: string): LeaguePlayerRef;
export function leagueRef(kind: "team-league", ref: string): LeagueTeamRef;
export function leagueRef(kind: "player-league" | "team-league", ref: string) {
  const parts = ref.split(":");
  const ok = (part: string | undefined) =>
    part !== undefined && /^[a-z0-9_-]{1,40}$/i.test(part);
  if (kind === "player-league") {
    const [provider, league, player] = parts;
    if (parts.length !== 3 || !ok(provider) || !ok(league) || !ok(player))
      throw new InputError("Choose a league player.");
    return { provider, league, player } as LeaguePlayerRef;
  }
  const [provider, league, season, team] = parts;
  if (
    parts.length !== 4 ||
    !ok(provider) ||
    !ok(league) ||
    !ok(season) ||
    !ok(team)
  )
    throw new InputError("Choose a league team.");
  return { provider, league, season, team } as LeagueTeamRef;
}
export type LeaguePlayerRef = {
  provider: string;
  league: string;
  player: string;
};
export type LeagueTeamRef = {
  provider: string;
  league: string;
  season: string;
  team: string;
};

function personName(sql: Sql, id: string) {
  const known = spellingsOf(sql, [id]).get(id);
  return known && (known[0] ?? "someone");
}

/** Links a person to a league player, replacing the person's earlier player in that league. A player someone else holds is refused. */
function confirmPlayer(
  sql: Sql,
  personId: string,
  targetRef: string,
  actor: string,
) {
  const ref = leagueRef("player-league", targetRef);
  if (!personName(sql, personId)) throw new InputError("Player not found.");
  const holder = sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM player_league_links WHERE provider = ? AND league_ref = ? AND player_ref = ?",
      ref.provider,
      ref.league,
      ref.player,
    )
    .toArray()[0]?.person_id;
  if (holder && holder !== personId)
    throw new InputError(`Linked to ${personName(sql, holder)}.`);
  const before = sql
    .exec<{ player_ref: string }>(
      "SELECT player_ref FROM player_league_links WHERE person_id = ? AND provider = ? AND league_ref = ?",
      personId,
      ref.provider,
      ref.league,
    )
    .toArray()[0]?.player_ref;
  sql.exec(
    "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at, conflict) VALUES (?, ?, ?, ?, ?, ?, NULL) ON CONFLICT(person_id, provider, league_ref) DO UPDATE SET player_ref = excluded.player_ref, confirmed_by = excluded.confirmed_by, confirmed_at = excluded.confirmed_at, conflict = NULL",
    personId,
    ref.provider,
    ref.league,
    ref.player,
    actor,
    Date.now(),
  );
  audit(
    sql,
    "player-league",
    personId,
    before ? `${ref.provider}:${ref.league}:${before}` : null,
    targetRef,
    actor,
  );
  // Nobody else is suggested for a player who is linked now; a competing claim stays, as a conflict.
  // Whoever is passed over is recorded first, so nothing about a candidate goes without a trace.
  if (tableExists(sql, "link_suggestions") && tableExists(sql, "team_audit"))
    for (const passed of sql
      .exec<{ subject_id: string }>(
        "SELECT subject_id FROM link_suggestions WHERE kind = 'player-league' AND target_ref = ? AND subject_id <> ? AND dismissed_at IS NULL",
        targetRef,
        personId,
      )
      .toArray())
      sql.exec(
        "INSERT INTO team_audit (team_id, person_id, subject, before, after, actor_id, at) SELECT NULL, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM team_audit WHERE subject = ? AND person_id = ? AND before = ? AND after = ?)",
        passed.subject_id,
        PASSED_OVER,
        targetRef,
        personId,
        actor,
        Date.now(),
        PASSED_OVER,
        passed.subject_id,
        targetRef,
        personId,
      );
  if (tableExists(sql, "link_suggestions"))
    sql.exec(
      "DELETE FROM link_suggestions WHERE kind = 'player-league' AND target_ref = ? AND subject_id <> ? AND source = 'system' AND dismissed_at IS NULL",
      targetRef,
      personId,
    );
}

/**
 * A team's current link is its newest, whatever the provider. After a change of source, a newer link of another one
 * would stay current, so the new source's newest link takes the time of the change (milliseconds).
 */
export function makeLinkCurrent(
  sql: Sql,
  teamId: string,
  provider: string,
  at: number,
) {
  sql.exec(
    `UPDATE team_league_links SET confirmed_at = ?
     WHERE (team_id, provider, league_ref, season_ref) = (
         SELECT team_id, provider, league_ref, season_ref FROM available_league_links
         WHERE team_id = ? AND provider = ? AND conflict IS NULL ORDER BY confirmed_at DESC LIMIT 1)
       AND EXISTS (SELECT 1 FROM available_league_links o WHERE o.team_id = team_league_links.team_id
         AND o.provider <> team_league_links.provider AND o.conflict IS NULL AND o.confirmed_at >= team_league_links.confirmed_at)`,
    at,
    teamId,
    provider,
  );
}

/** Links a team to a league team for one season. A league team another team holds that season is refused. */
function confirmLeagueTeam(
  sql: Sql,
  teamId: string,
  targetRef: string,
  actor: string,
) {
  const ref = leagueRef("team-league", targetRef);
  if (
    sql
      .exec(
        "SELECT 1 FROM league_seasons WHERE provider = ? AND league_ref = ? AND season_ref = ? AND removed_at IS NOT NULL",
        ref.provider,
        ref.league,
        ref.season,
      )
      .toArray().length
  )
    throw new InputError("Restore the season first.");
  const holder = sql
    .exec<Owner>(
      "SELECT teams.id, teams.name FROM team_league_links l JOIN teams ON teams.id = l.team_id WHERE l.provider = ? AND l.league_ref = ? AND l.season_ref = ? AND l.league_team_ref = ?",
      ref.provider,
      ref.league,
      ref.season,
      ref.team,
    )
    .toArray()[0];
  if (holder && holder.id !== teamId)
    throw new InputError(`That league team belongs to ${holder.name}.`);
  const before = sql
    .exec<{ league_team_ref: string }>(
      "SELECT league_team_ref FROM team_league_links WHERE team_id = ? AND provider = ? AND league_ref = ? AND season_ref = ?",
      teamId,
      ref.provider,
      ref.league,
      ref.season,
    )
    .toArray()[0]?.league_team_ref;
  // A person linking a team that was stopped sets its source again, even to the link it kept (a team with no row takes
  // it from the link's own trigger).
  const restarted = sql
    .exec(
      "UPDATE team_league_sources SET source = ?, inherited = 0, set_by = ?, set_at = ? WHERE team_id = ? AND source = 'none' RETURNING team_id",
      ref.provider,
      actor,
      Math.floor(Date.now() / 1000),
      teamId,
    )
    .toArray().length;
  if (restarted) makeLinkCurrent(sql, teamId, ref.provider, Date.now());
  // The same link again changes nothing more, so its import is not planned twice.
  if (before === ref.team) return;
  sql.exec(
    "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, conflict) VALUES (?, ?, ?, ?, ?, ?, ?, NULL) ON CONFLICT(team_id, provider, league_ref, season_ref) DO UPDATE SET league_team_ref = excluded.league_team_ref, confirmed_by = excluded.confirmed_by, confirmed_at = excluded.confirmed_at, conflict = NULL",
    teamId,
    ref.provider,
    ref.league,
    ref.season,
    ref.team,
    actor,
    Date.now(),
  );
  audit(
    sql,
    "team-league",
    teamId,
    before ? `${ref.provider}:${ref.league}:${ref.season}:${before}` : null,
    targetRef,
    actor,
  );
}

function team(sql: Sql, id: string): Owner {
  const row = sql
    .exec<Owner>("SELECT id, name FROM teams WHERE id = ?", id)
    .toArray()[0];
  if (!row) throw new InputError("Team not found.");
  return row;
}

function dropSuggestions(sql: Sql, kind: LinkKind, subjectId: string) {
  sql.exec(
    "DELETE FROM link_suggestions WHERE kind = ? AND subject_id = ?",
    kind,
    subjectId,
  );
}

/**
 * Links a team to a role (added to its roles), a channel (replacing its channel) or a league team for a season,
 * or a person to a league player. A target another subject holds is refused.
 */
export function confirm(
  sql: Sql,
  kind: LinkKind,
  subjectId: string,
  targetRef: string,
  actor: string,
) {
  assertLive(sql, kind, subjectId, targetRef);
  assertStored(kind);
  if (kind === "player-league") {
    confirmPlayer(sql, subjectId, targetRef, actor);
    changed(sql, "player-league", subjectId);
    // A suggestion the person dismissed for another player stays dismissed.
    if (tableExists(sql, "link_suggestions"))
      sql.exec(
        "DELETE FROM link_suggestions WHERE kind = ? AND subject_id = ? AND (dismissed_at IS NULL OR target_ref = ?)",
        kind,
        subjectId,
        targetRef,
      );
    return;
  }
  team(sql, subjectId);
  if (kind === "team-league") {
    confirmLeagueTeam(sql, subjectId, targetRef, actor);
    changed(sql, "team-league", subjectId);
    if (tableExists(sql, "link_suggestions"))
      dropSuggestions(sql, kind, subjectId);
    return;
  }
  const now = Date.now();
  if (kind === "team-role") {
    const holder = sql
      .exec<Owner>(
        "SELECT teams.id, teams.name FROM team_roles JOIN teams ON teams.id = team_roles.team_id WHERE team_roles.role_id = ?",
        targetRef,
      )
      .toArray()[0];
    if (holder && holder.id !== subjectId)
      throw new InputError(`That role belongs to ${holder.name}.`);
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at, conflict) VALUES (?, ?, ?, ?, NULL) ON CONFLICT(team_id, role_id) DO UPDATE SET confirmed_by = excluded.confirmed_by, confirmed_at = excluded.confirmed_at, conflict = NULL",
      subjectId,
      targetRef,
      actor,
      now,
    );
    audit(sql, kind, subjectId, null, targetRef, actor);
  } else {
    const holder = sql
      .exec<Owner>("SELECT id, name FROM teams WHERE channel_id = ?", targetRef)
      .toArray()[0];
    if (holder && holder.id !== subjectId)
      throw new InputError(`That channel belongs to ${holder.name}.`);
    const before = sql
      .exec<{ channel_id: string | null }>(
        "SELECT channel_id FROM teams WHERE id = ?",
        subjectId,
      )
      .one().channel_id;
    sql.exec(
      "UPDATE teams SET channel_id = ?, channel_confirmed_by = ?, channel_confirmed_at = ?, channel_conflict = NULL WHERE id = ?",
      targetRef,
      actor,
      now,
      subjectId,
    );
    audit(sql, kind, subjectId, before, targetRef, actor);
  }
  if (tableExists(sql, "link_suggestions"))
    dropSuggestions(sql, kind, subjectId);
}

/** Unlinks one role (or every role of the team when none is named), the team's channel, a person's league player or a team's league team (by the named ref's league or season). */
export function clear(
  sql: Sql,
  kind: LinkKind,
  subjectId: string,
  actor: string,
  targetRef?: string,
) {
  assertStored(kind);
  if (kind === "player-league" || kind === "team-league") {
    const player = kind === "player-league";
    const rows = sql
      .exec<{ ref: string }>(
        player
          ? "SELECT provider || ':' || league_ref || ':' || player_ref AS ref FROM player_league_links WHERE person_id = ?"
          : "SELECT provider || ':' || league_ref || ':' || season_ref || ':' || league_team_ref AS ref FROM team_league_links WHERE team_id = ?",
        subjectId,
      )
      .toArray()
      .map((row) => row.ref);
    // A named ref clears its league (a player) or its season (a team).
    const scope = (ref: string) =>
      ref
        .split(":")
        .slice(0, player ? 2 : 3)
        .join(":");
    const gone = targetRef
      ? rows.filter((ref) => scope(ref) === scope(targetRef))
      : rows;
    for (const ref of gone) {
      const [provider, league, third] = ref.split(":");
      sql.exec(
        player
          ? "DELETE FROM player_league_links WHERE person_id = ? AND provider = ? AND league_ref = ?"
          : "DELETE FROM team_league_links WHERE team_id = ? AND provider = ? AND league_ref = ? AND season_ref = ?",
        subjectId,
        provider,
        league,
        ...(player ? [] : [third]),
      );
      audit(sql, kind, subjectId, ref, null, actor);
    }
    if (gone.length && !player) pruneDivisionRows(sql);
    if (gone.length)
      changed(sql, player ? "player-league" : "team-league", subjectId);
    return;
  }
  if (kind === "team-role") {
    const before = sql
      .exec<{ role_id: string }>(
        `SELECT role_id FROM team_roles WHERE team_id = ?${targetRef ? " AND role_id = ?" : ""}`,
        ...(targetRef ? [subjectId, targetRef] : [subjectId]),
      )
      .toArray()
      .map((row) => row.role_id);
    if (!before.length) return;
    sql.exec(
      `DELETE FROM team_roles WHERE team_id = ?${targetRef ? " AND role_id = ?" : ""}`,
      ...(targetRef ? [subjectId, targetRef] : [subjectId]),
    );
    audit(sql, kind, subjectId, before.join(","), null, actor);
    return;
  }
  const before = sql
    .exec<{ channel_id: string | null }>(
      "SELECT channel_id FROM teams WHERE id = ?",
      subjectId,
    )
    .toArray()[0]?.channel_id;
  if (!before) return;
  sql.exec(
    "UPDATE teams SET channel_id = NULL, channel_confirmed_by = NULL, channel_confirmed_at = NULL, channel_conflict = NULL WHERE id = ?",
    subjectId,
  );
  audit(sql, kind, subjectId, before, null, actor);
}

/** Keeps a link and records why automation must not use it: a role 'deleted' or 'managed', a channel 'deleted' or 'no-access', a player's or team's league link by reason. */
export function markConflict(
  sql: Sql,
  kind: LinkKind,
  subjectId: string,
  reason: string,
  targetRef?: string,
) {
  assertStored(kind);
  if (kind === "player-league") {
    const ref = leagueRef(kind, targetRef ?? "");
    sql.exec(
      "UPDATE player_league_links SET conflict = ? WHERE person_id = ? AND provider = ? AND league_ref = ? AND player_ref = ?",
      reason,
      subjectId,
      ref.provider,
      ref.league,
      ref.player,
    );
    changed(sql, "player-league", subjectId);
  } else if (kind === "team-league") {
    const ref = leagueRef(kind, targetRef ?? "");
    sql.exec(
      "UPDATE team_league_links SET conflict = ? WHERE team_id = ? AND provider = ? AND league_ref = ? AND season_ref = ?",
      reason,
      subjectId,
      ref.provider,
      ref.league,
      ref.season,
    );
    changed(sql, "team-league", subjectId);
  } else if (kind === "team-role")
    sql.exec(
      "UPDATE team_roles SET conflict = ? WHERE team_id = ? AND role_id = ?",
      reason,
      subjectId,
      targetRef ?? "",
    );
  else
    sql.exec(
      "UPDATE teams SET channel_conflict = ? WHERE id = ? AND channel_id IS NOT NULL",
      reason,
      subjectId,
    );
}

/** Replaces the subject's open suggestions with the candidates; a dismissed one stays dismissed. */
export function suggest(
  sql: Sql,
  kind: LinkKind,
  subjectId: string,
  candidates: Candidate[],
) {
  if (!tableExists(sql, "link_suggestions")) return;
  assertLive(sql, kind, subjectId);
  const keep = new Set(candidates.map((candidate) => candidate.targetRef));
  for (const row of sql
    .exec<{ target_ref: string }>(
      "SELECT target_ref FROM link_suggestions WHERE kind = ? AND subject_id = ? AND dismissed_at IS NULL",
      kind,
      subjectId,
    )
    .toArray())
    if (!keep.has(row.target_ref))
      sql.exec(
        "DELETE FROM link_suggestions WHERE kind = ? AND subject_id = ? AND target_ref = ?",
        kind,
        subjectId,
        row.target_ref,
      );
  for (const candidate of candidates) {
    assertLive(sql, kind, subjectId, candidate.targetRef);
    sql.exec(
      "INSERT INTO link_suggestions (kind, subject_id, target_ref, confidence, evidence, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(kind, subject_id, target_ref) DO UPDATE SET confidence = excluded.confidence, evidence = excluded.evidence WHERE dismissed_at IS NULL",
      kind,
      subjectId,
      candidate.targetRef,
      candidate.confidence,
      JSON.stringify(candidate.evidence),
      candidate.source ?? "system",
      Date.now(),
    );
  }
}
