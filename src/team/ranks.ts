import { InputError } from "../model";
import { leagueRoster as currentRoster } from "./league/matching";

export type Rank = "captain" | "alternate" | "player";
const RANKS: readonly string[] = ["captain", "alternate", "player"];

type Sql = Pick<SqlStorage, "exec">;
/** The server-wide rank roles (settings). */
export type RankRoles = { captainRoleId: string; alternateRoleId: string };
/** Whether the person has a confirmed league link to a player on the team's current-season league roster; supplied by the league package. */
export type LeagueRoster = (personId: string, teamId: string) => boolean;

type Standing = {
  account: boolean;
  onTeam: boolean;
  /** On the team through a role, not only through the league roster. */
  byRole: boolean;
  roles: string[];
};

function standing(
  sql: Sql,
  personId: string,
  teamId: string,
  roles: string[] | undefined,
  leagueRoster?: LeagueRoster,
): Standing {
  const profile = sql
    .exec<{ roles: string }>(
      "SELECT roles FROM profiles WHERE person_id = ?",
      personId,
    )
    .toArray()[0];
  const named = () =>
    ranksReady(sql) &&
    (addedByHand(sql, personId, teamId) ||
      (leagueRoster ?? currentRoster(sql))(personId, teamId));
  // Without an account nothing opens, but the person may be on the team and hold a letter.
  if (!profile)
    return { account: false, onTeam: named(), byRole: false, roles: [] };
  const held = roles ?? (JSON.parse(profile.roles) as string[]);
  const teamRoles = sql
    .exec<{ role_id: string }>(
      "SELECT role_id FROM team_roles WHERE team_id = ?",
      teamId,
    )
    .toArray();
  const byRole = teamRoles.some((row) => held.includes(row.role_id));
  return {
    account: true,
    onTeam: byRole || named(),
    byRole,
    roles: held,
  };
}

/** Added by hand to a live team: a person not merged away, on a team not archived. */
const addedByHand = (sql: Sql, personId: string, teamId: string) =>
  sql
    .exec(
      `SELECT 1 FROM team_players
       JOIN people ON people.id = team_players.person_id
       JOIN teams ON teams.id = team_players.team_id
       WHERE team_players.person_id = ? AND team_players.team_id = ?
         AND people.merged_into IS NULL AND teams.archived_at IS NULL`,
      personId,
      teamId,
    )
    .toArray().length > 0;

/** The rank tables come from the team migrations and are absent while the module could not migrate. */
const ranksReady = (sql: Sql) =>
  sql
    .exec("SELECT 1 FROM sqlite_master WHERE name = 'team_rank_overrides'")
    .toArray().length > 0;

/**
 * A letter given before its person had an account, and not confirmed since, is marked on
 * `set_by`. It gives no right: a manager confirms it, or names it when linking the account.
 */
export const WAITING = "waiting:";
/** For readers that take the stored letters in one read: only those that may be in force. */
export const NOT_WAITING = `set_by NOT LIKE '${WAITING}%'`;

function override(sql: Sql, teamId: string, personId: string) {
  if (!ranksReady(sql)) return undefined;
  return sql
    .exec<{ rank: Rank; set_by: string }>(
      "SELECT rank, set_by FROM team_rank_overrides WHERE team_id = ? AND person_id = ?",
      teamId,
      personId,
    )
    .toArray()[0];
}

export type RankDetail = {
  account: boolean;
  onTeam: boolean;
  /** The stored override, applied or not. */
  override: Rank | null;
  /** The override is a letter that needs an account or a manager's confirmation first. */
  waits: boolean;
  /** The rank the roles give, ignoring any override; null without a team role. */
  fromRoles: Rank | null;
  effective: Rank | null;
};

/**
 * The one rule for the rank in force, over facts the caller has read: it needs an
 * account and a place on the team. `held` is undefined without an account.
 */
export function rankInForce(
  settings: RankRoles,
  set: Rank | null,
  held: readonly string[] | undefined,
  byRole: boolean,
  onTeam: boolean,
): { fromRoles: Rank | null; effective: Rank | null } {
  const holds = (id: string) => Boolean(id) && !!held?.includes(id);
  const fromRoles: Rank | null = !byRole
    ? null
    : holds(settings.captainRoleId)
      ? "captain"
      : holds(settings.alternateRoleId)
        ? "alternate"
        : "player";
  return {
    fromRoles,
    effective: held && onTeam ? (set ?? fromRoles ?? "player") : null,
  };
}

/** Every step of design 4.4 for one member, kept apart so a screen can show the override beside the role default. */
export function rankDetail(
  sql: Sql,
  settings: RankRoles,
  personId: string,
  teamId: string,
  roles?: string[],
  leagueRoster?: LeagueRoster,
): RankDetail {
  const who = standing(sql, personId, teamId, roles, leagueRoster);
  const stored = override(sql, teamId, personId);
  const set = stored?.rank ?? null;
  const waits =
    !!set &&
    set !== "player" &&
    (!who.account || !!stored?.set_by.startsWith(WAITING));
  return {
    account: who.account,
    onTeam: who.onTeam,
    override: set,
    waits,
    ...rankInForce(
      settings,
      waits ? null : set,
      who.account ? who.roles : undefined,
      who.byRole,
      who.onTeam,
    ),
  };
}

/** The one rule for "is on this team": a member by role or league roster, or a player added by hand. */
export function isOnTeam(
  sql: Sql,
  _settings: RankRoles,
  personId: string,
  teamId: string,
  roles?: string[],
  leagueRoster?: LeagueRoster,
): boolean {
  const member = standing(sql, personId, teamId, roles, leagueRoster);
  return member.account ? member.onTeam : addedByHand(sql, personId, teamId);
}

/** Private player actions require a current account, including for a hand-added player. */
export function teamAccount(
  sql: Sql,
  personId: string,
  teamId: string,
  roles?: string[],
) {
  const member = standing(sql, personId, teamId, roles);
  return member.account && member.onTeam;
}

/**
 * The one rank a member holds on a team (design 4.4). `roles` are the live
 * roles of the acting member; omitted, the cached roles are used (background work).
 */
export function effectiveRank(
  sql: Sql,
  settings: RankRoles,
  personId: string,
  teamId: string,
  roles?: string[],
  leagueRoster?: LeagueRoster,
): Rank | null {
  return rankDetail(sql, settings, personId, teamId, roles, leagueRoster)
    .effective;
}

/**
 * Sets (or, with `null`, clears) a member's rank override. Managers and administrators;
 * setting the letter that waits again confirms it, once there is an account. A rank can be given only to a member who is on the team. Clearing is always
 * allowed, so an inactive override can be removed. The write and its audit row share the caller's transaction.
 */
export function setOverride(
  sql: Sql,
  access: { administrator: boolean; manager?: boolean },
  teamId: string,
  personId: string,
  rank: Rank | null,
  actorId: string,
  leagueRoster?: LeagueRoster,
  /** The server's rank roles: "None" beside a waiting letter is stored where one of them would give a letter. */
  settings: RankRoles = { captainRoleId: "", alternateRoleId: "" },
) {
  if (!access.administrator && !access.manager)
    throw new InputError("Only a manager can change a rank.");
  if (!ranksReady(sql)) throw new InputError("Ranks are unavailable.");
  if (rank !== null && !RANKS.includes(rank))
    throw new InputError("Choose a rank.");
  const team = sql
    .exec<{ name: string }>("SELECT name FROM teams WHERE id = ?", teamId)
    .toArray()[0];
  if (!team) throw new InputError("Team not found.");
  const stored = override(sql, teamId, personId);
  const before = stored?.rank ?? null;
  const who = standing(sql, personId, teamId, undefined, leagueRoster);
  if (rank !== null && !who.onTeam)
    throw new InputError(`Not on ${team.name}.`);
  // Without an account there are no roles to overrule: "Player" just clears the letter.
  // "None" beside a letter that waits clears it too, unless a role would then give one.
  const waiting =
    stored?.set_by.startsWith(WAITING) && stored.rank !== "player";
  if (rank === "player" && (!who.account || waiting)) {
    const roleGives = rankInForce(
      settings,
      null,
      who.account ? who.roles : undefined,
      who.byRole,
      who.onTeam,
    ).fromRoles;
    if (roleGives !== "captain" && roleGives !== "alternate") rank = null;
  }
  const confirms = who.account && !!stored?.set_by.startsWith(WAITING);
  if (rank === before && !confirms) return;
  if (rank === null)
    sql.exec(
      "DELETE FROM team_rank_overrides WHERE team_id = ? AND person_id = ?",
      teamId,
      personId,
    );
  else
    sql.exec(
      "INSERT INTO team_rank_overrides (team_id, person_id, rank, set_by, set_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(team_id, person_id) DO UPDATE SET rank = excluded.rank, set_by = excluded.set_by, set_at = excluded.set_at",
      teamId,
      personId,
      rank,
      who.account ? actorId : `${WAITING}${actorId}`,
      Date.now(),
    );
  sql.exec(
    "INSERT INTO team_audit (team_id, person_id, subject, before, after, actor_id, at) VALUES (?, ?, 'rank', ?, ?, ?, ?)",
    teamId,
    personId,
    before,
    rank,
    actorId,
    Date.now(),
  );
}

const HOUR = 60 * 60 * 1000;
type MemberSync = {
  after: string;
  count: number;
  next: number;
  completedAt: number | null;
  error: string | null;
};
type Kv = {
  get<T>(key: string): T | undefined;
  put(key: string, value: unknown): void;
};

/**
 * Background audiences read cached roles. When a Who's in open or nudge batch
 * is due within 60 minutes and the last completed member sync is over an hour
 * old, asks `syncMemberPage` to run now. Returns true when it did, so the
 * caller reschedules.
 */
export function requestMemberSync(kv: Kv, dueAt: number, now = Date.now()) {
  const job = kv.get<MemberSync>("member-sync");
  if (!job || job.next <= now || job.after !== "0") return false;
  if (dueAt - now > HOUR) return false;
  if (job.completedAt !== null && now - job.completedAt < HOUR) return false;
  kv.put("member-sync", { ...job, count: 0, next: now });
  return true;
}
