import type { Access } from "./core/access";
import { clear, confirm, markConflict } from "./core/links";
import type { Module } from "./core/module";
import type { SlotId } from "./core/module-registry";
import { InputError } from "./model";
import { accountNames } from "./people/facts";
import { isSnowflake } from "./protocol";
import type { Settings } from "./settings";

type Sql = Pick<SqlStorage, "exec">;
/** What a Discord channel looked like when the route last read it. */
export type ChannelState = "ok" | "public" | "no-access" | "missing";

const tableExists = (sql: Sql, name: string) =>
  sql.exec("SELECT 1 FROM sqlite_master WHERE name = ?", name).toArray()
    .length > 0;

export type TeamLink = {
  id: string;
  channelId: string | null;
  /** Why a stored channel cannot be used: 'deleted' or 'no-access'. */
  channelConflict: string | null;
  /** Stored roles with the reason one cannot be used ('deleted' or 'managed'). */
  roles: { id: string; conflict: string | null }[];
  /** Changes whenever a link of the team does; a write sends the one it read. */
  stamp: string;
  /** The team's scheduled posts that a channel change moves or a clear stops. */
  posts: number;
  /** Where the team's posts go now: its own channel, or the Game posts or Announcements channel it falls to; null when nowhere. */
  effective?: { channelId: string; via: SlotId } | null;
  /** Why the team's Captains thread could not be made; null while it works or is not needed yet. */
  thread?: "permission" | "channel" | null;
};

export type Suggestion = {
  kind: "team-role" | "team-channel";
  teamId: string;
  targetRef: string;
  confidence: number;
  evidence: string[];
  /** Exact name, Role access, or a roster overlap of at least 75%. */
  strong: boolean;
};

export type TeamLinks = {
  /** Managers and administrators write links; a sharpener reads them. */
  manager: boolean;
  /** Rank roles (Sharpener, Organizer, Manager, Captain, Alternate) are never team roles. */
  rankRoleIds: string[];
  links: TeamLink[];
  /** Empty until the team tables exist. */
  suggestions: Suggestion[];
  /** Setup checklist, present while the Teams module is installed and no team has a role. */
  setup: { captainRoleId: string; alternateRoleId: string } | null;
};

export function rankRoleIds(settings: Settings): string[] {
  return [
    settings.operatorRoleId,
    settings.organizerRoleId,
    ...settings.administratorRoleIds,
    ...settings.managerRoleIds,
    settings.captainRoleId,
    settings.alternateRoleId,
  ].filter(Boolean);
}

/** True when the evidence of a suggestion is strong enough for the bulk accept. */
export function isStrong(evidence: string[], confidence: number) {
  return (
    evidence.includes("role-access") ||
    (evidence.includes("name") && confidence >= 0.95) ||
    (evidence.includes("role") && confidence >= 0.75)
  );
}

function stamp(
  roles: { role_id: string; confirmed_at: number }[],
  channel: string | null,
  channelAt: number | null,
) {
  return `${roles.map((role) => `${role.role_id}:${role.confirmed_at}`).join(",")}|${channel ?? ""}:${channelAt ?? ""}`;
}

export function teamLinks(
  sql: Sql,
  access: Access,
  settings: Settings,
  modules: Module[],
): TeamLinks {
  const teamRoles = sql
    .exec<{
      team_id: string;
      role_id: string;
      confirmed_at: number;
      conflict: string | null;
    }>(
      "SELECT team_id, role_id, confirmed_at, conflict FROM team_roles ORDER BY confirmed_at, role_id",
    )
    .toArray();
  // Scheduled card and result posts by team, through the game in the post id.
  // None until the Teams module has created its tables.
  const scheduled = new Map(
    (!tableExists(sql, "games")
      ? []
      : sql
          .exec<{ team_id: string; count: number }>(
            `SELECT g.team_id, COUNT(*) AS count FROM posts p JOIN games g ON g.id = p.subject
         WHERE p.module = 'team' AND p.active = 1 AND p.message_id IS NULL
           AND (p.id = 'game:' || g.id || ':card' OR p.id = 'game:' || g.id || ':result')
         GROUP BY g.team_id`,
          )
          .toArray()
    ).map((row) => [row.team_id, row.count]),
  );
  const links = sql
    .exec<{
      id: string;
      channel_id: string | null;
      channel_conflict: string | null;
      channel_confirmed_at: number | null;
    }>(
      "SELECT id, channel_id, channel_conflict, channel_confirmed_at FROM teams",
    )
    .toArray()
    .map((team): TeamLink => {
      const roles = teamRoles.filter((row) => row.team_id === team.id);
      return {
        id: team.id,
        channelId: team.channel_id,
        channelConflict: team.channel_conflict,
        roles: roles.map((row) => ({
          id: row.role_id,
          conflict: row.conflict,
        })),
        stamp: stamp(roles, team.channel_id, team.channel_confirmed_at),
        posts: scheduled.get(team.id) ?? 0,
      };
    });
  const suggestions = tableExists(sql, "link_suggestions")
    ? sql
        .exec<{
          kind: Suggestion["kind"];
          subject_id: string;
          target_ref: string;
          confidence: number;
          evidence: string;
        }>(
          "SELECT kind, subject_id, target_ref, confidence, evidence FROM link_suggestions WHERE kind IN ('team-role', 'team-channel') AND dismissed_at IS NULL AND subject_id IN (SELECT id FROM teams) ORDER BY confidence DESC, target_ref",
        )
        .toArray()
        .map((row): Suggestion => {
          const evidence = JSON.parse(row.evidence) as string[];
          return {
            kind: row.kind,
            teamId: row.subject_id,
            targetRef: row.target_ref,
            confidence: row.confidence,
            evidence,
            strong: isStrong(evidence, row.confidence),
          };
        })
    : [];
  return {
    manager: access.manager,
    rankRoleIds: rankRoleIds(settings),
    links,
    suggestions,
    setup:
      modules.some((module) => module.id === "team") && teamRoles.length === 0
        ? {
            captainRoleId: settings.captainRoleId,
            alternateRoleId: settings.alternateRoleId,
          }
        : null,
  };
}

function ids(value: unknown, limit: number): string[] {
  if (!Array.isArray(value) || value.length > limit)
    throw new InputError("Choose Discord roles.");
  const unique = [...new Set(value.map(String))];
  if (!unique.every(isSnowflake)) throw new InputError("Choose Discord roles.");
  return unique;
}

function actorName(sql: Sql, id: string) {
  if (id === "migration" || id === "system") return "Sharpen";
  return (
    accountNames(sql, [id]).get(id) ??
    sql
      .exec<{ name: string }>("SELECT name FROM members WHERE id = ?", id)
      .toArray()[0]?.name ??
    "Someone"
  );
}

/** Refuses a write made from a view of the links that is no longer current. */
function assertFresh(sql: Sql, teamId: string, expected: unknown) {
  const roles = sql
    .exec<{ role_id: string; confirmed_at: number; confirmed_by: string }>(
      "SELECT role_id, confirmed_at, confirmed_by FROM team_roles WHERE team_id = ? ORDER BY confirmed_at, role_id",
      teamId,
    )
    .toArray();
  const team = sql
    .exec<{
      channel_id: string | null;
      channel_confirmed_at: number | null;
      channel_confirmed_by: string | null;
    }>(
      "SELECT channel_id, channel_confirmed_at, channel_confirmed_by FROM teams WHERE id = ?",
      teamId,
    )
    .toArray()[0];
  if (!team) throw new InputError("Team not found.");
  if (stamp(roles, team.channel_id, team.channel_confirmed_at) === expected)
    return;
  const last = [
    ...roles.map((role) => ({ at: role.confirmed_at, by: role.confirmed_by })),
    ...(team.channel_confirmed_at
      ? [
          {
            at: team.channel_confirmed_at,
            by: team.channel_confirmed_by ?? "",
          },
        ]
      : []),
  ].sort((a, b) => b.at - a.at)[0];
  throw new InputError(
    `Changed by ${last ? actorName(sql, last.by) : "someone"} just now.`,
  );
}

function holderOf(sql: Sql, kind: "role" | "channel", ref: string) {
  return sql
    .exec<{ id: string; name: string }>(
      kind === "role"
        ? "SELECT teams.id, teams.name FROM team_roles JOIN teams ON teams.id = team_roles.team_id WHERE team_roles.role_id = ?"
        : "SELECT id, name FROM teams WHERE channel_id = ?",
      ref,
    )
    .toArray()[0];
}

function requireManager(access: Access) {
  if (!access.manager)
    throw new InputError("Only a manager can change team links.");
}

function ownName(sql: Sql, teamId: string) {
  return sql
    .exec<{ name: string }>("SELECT name FROM teams WHERE id = ?", teamId)
    .toArray()[0]?.name;
}

/** Sets the team's roles to exactly the chosen set; a role another team holds moves only when `move` is true. */
export function saveRoles(
  sql: Sql,
  access: Access,
  settings: Settings,
  actor: string,
  payload: Record<string, unknown>,
) {
  requireManager(access);
  const teamId = String(payload.teamId ?? "");
  if (!ownName(sql, teamId)) throw new InputError("Team not found.");
  const wanted = ids(payload.roleIds, 25);
  const ranks = rankRoleIds(settings);
  if (wanted.some((id) => ranks.includes(id)))
    throw new InputError("A rank role cannot be a team role.");
  assertFresh(sql, teamId, payload.expected);
  const current = sql
    .exec<{ role_id: string }>(
      "SELECT role_id FROM team_roles WHERE team_id = ?",
      teamId,
    )
    .toArray()
    .map((row) => row.role_id);
  for (const role of current)
    if (!wanted.includes(role)) clear(sql, "team-role", teamId, actor, role);
  for (const role of wanted) {
    if (current.includes(role)) continue;
    const holder = holderOf(sql, "role", role);
    if (holder && holder.id !== teamId && payload.move === true)
      clear(sql, "team-role", holder.id, actor, role);
    confirm(sql, "team-role", teamId, role, actor);
  }
}

/** Links, moves or clears the team's channel. `state` is what the route read from Discord for the chosen channel. */
export function saveChannel(
  sql: Sql,
  access: Access,
  actor: string,
  payload: Record<string, unknown>,
  state: ChannelState | undefined,
) {
  requireManager(access);
  const teamId = String(payload.teamId ?? "");
  if (!ownName(sql, teamId)) throw new InputError("Team not found.");
  assertFresh(sql, teamId, payload.expected);
  const channel = payload.channelId ? String(payload.channelId) : null;
  if (channel === null) {
    // The team's unpublished posts follow its resolved channel (`followChannels`).
    clear(sql, "team-channel", teamId, actor);
    return;
  }
  if (!isSnowflake(channel)) throw new InputError("Choose a Discord channel.");
  const holder = holderOf(sql, "channel", channel);
  if (holder && holder.id !== teamId && payload.move === true)
    clear(sql, "team-channel", holder.id, actor);
  confirm(sql, "team-channel", teamId, channel, actor);
  if (state === "no-access" || state === "missing")
    markConflict(
      sql,
      "team-channel",
      teamId,
      state === "missing" ? "deleted" : "no-access",
    );
}

/** Records the result of a fresh permission check; a channel that works again loses its conflict. */
export function recordChannelCheck(
  sql: Sql,
  access: Access,
  teamId: string,
  state: ChannelState,
) {
  requireManager(access);
  const channel = sql
    .exec<{ channel_id: string | null }>(
      "SELECT channel_id FROM teams WHERE id = ?",
      teamId,
    )
    .toArray()[0]?.channel_id;
  if (!channel) return;
  if (state === "ok" || state === "public")
    sql.exec("UPDATE teams SET channel_conflict = NULL WHERE id = ?", teamId);
  else
    markConflict(
      sql,
      "team-channel",
      teamId,
      state === "missing" ? "deleted" : "no-access",
    );
}

/**
 * Accepts the named suggestions, each only if it is still open and its target is free. A channel
 * is accepted only when the route just found it in this server (`payload.ownChannels`), and is
 * added to `channels`. Returns how many were applied.
 */
export function acceptSuggestions(
  sql: Sql,
  access: Access,
  settings: Settings,
  actor: string,
  payload: Record<string, unknown>,
  channels: string[] = [],
) {
  const own = Array.isArray(payload.ownChannels) ? payload.ownChannels : [];
  requireManager(access);
  if (!tableExists(sql, "link_suggestions"))
    throw new InputError("There are no suggestions.");
  const items = Array.isArray(payload.items) ? payload.items.slice(0, 100) : [];
  let applied = 0;
  for (const item of items as Record<string, unknown>[]) {
    const kind = item.kind === "team-channel" ? "team-channel" : "team-role";
    const teamId = String(item.teamId ?? "");
    const target = String(item.targetRef ?? "");
    const row = sql
      .exec<{ confidence: number; evidence: string }>(
        "SELECT confidence, evidence FROM link_suggestions WHERE kind = ? AND subject_id = ? AND target_ref = ? AND dismissed_at IS NULL",
        kind,
        teamId,
        target,
      )
      .toArray()[0];
    if (!row) continue;
    if (
      payload.strongOnly !== false &&
      !isStrong(JSON.parse(row.evidence), row.confidence)
    )
      continue;
    const taken = holderOf(
      sql,
      kind === "team-role" ? "role" : "channel",
      target,
    );
    if (taken && taken.id !== teamId) continue;
    if (kind === "team-channel" && !own.includes(target)) continue;
    if (kind === "team-role" && rankRoleIds(settings).includes(target))
      throw new InputError("A rank role cannot be a team role.");
    confirm(sql, kind, teamId, target, actor);
    if (kind === "team-channel") channels.push(target);
    applied++;
  }
  return applied;
}

export function dismissSuggestion(
  sql: Sql,
  access: Access,
  actor: string,
  payload: Record<string, unknown>,
) {
  requireManager(access);
  if (!tableExists(sql, "link_suggestions")) return;
  sql.exec(
    "UPDATE link_suggestions SET dismissed_by = ?, dismissed_at = ? WHERE kind = ? AND subject_id = ? AND target_ref = ? AND dismissed_at IS NULL",
    actor,
    Date.now(),
    payload.kind === "team-channel" ? "team-channel" : "team-role",
    String(payload.teamId ?? ""),
    String(payload.targetRef ?? ""),
  );
}
