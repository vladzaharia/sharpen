import { InputError } from "../model";

/** The link kinds a person confirms (design 6). Roles and channels are stored today; the others arrive with their packages. */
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
  sql.exec(
    "INSERT INTO team_audit (team_id, subject, before, after, actor_id, at) VALUES (?, ?, ?, ?, ?, ?)",
    subjectId,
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

function assertStored(
  kind: LinkKind,
): asserts kind is "team-role" | "team-channel" {
  if (kind !== "team-role" && kind !== "team-channel")
    throw new InputError("That link cannot be saved yet.");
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

/** Links a team to a role (added to its roles) or a channel (replacing its channel). A target another team holds is refused. */
export function confirm(
  sql: Sql,
  kind: LinkKind,
  subjectId: string,
  targetRef: string,
  actor: string,
) {
  assertLive(sql, kind, subjectId, targetRef);
  assertStored(kind);
  team(sql, subjectId);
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

/** Unlinks one role (or every role of the team when none is named) or the team's channel. */
export function clear(
  sql: Sql,
  kind: LinkKind,
  subjectId: string,
  actor: string,
  targetRef?: string,
) {
  assertStored(kind);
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

/** Keeps a link and records why automation must not use it: a role 'deleted' or 'managed', a channel 'deleted' or 'no-access'. */
export function markConflict(
  sql: Sql,
  kind: LinkKind,
  subjectId: string,
  reason: string,
  targetRef?: string,
) {
  assertStored(kind);
  if (kind === "team-role")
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
