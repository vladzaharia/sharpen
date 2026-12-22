import {
  type Actor,
  canSchedule,
  isAdmin,
  isOperator,
  type Settings,
} from "../settings";

export type Tier =
  | "administrator"
  | "manager"
  | "sharpener"
  | "organizer"
  | "member";
export type Access = {
  /** The highest tier the actor holds. */
  tier: Tier;
  administrator: boolean;
  manager: boolean;
  sharpener: boolean;
  /** May schedule a session while Sharpening is enabled. */
  organizer: boolean;
  /** Holds the server-wide Captain or Alternate role; the rank on a team comes from `effectiveRank`. */
  captain: boolean;
  alternate: boolean;
};

/**
 * Every tier the actor holds, from the live member roles passed in. With
 * `sharpening` false the sharpening roles grant nothing (settings design 2.3).
 */
export function computeAccess(
  actor: Actor,
  settings: Settings,
  sharpening = true,
): Access {
  const administrator = isAdmin(actor, settings);
  const manager =
    administrator ||
    settings.managerRoleIds.some((id) => actor.roles.includes(id));
  const sharpener = isOperator(actor, settings, sharpening);
  const organizer = sharpening && canSchedule(actor, settings, sharpening);
  const holds = (id: string) => Boolean(id) && actor.roles.includes(id);
  return {
    tier: administrator
      ? "administrator"
      : manager
        ? "manager"
        : sharpener
          ? "sharpener"
          : organizer &&
              settings.organizerRoleId &&
              !settings.everyoneCanSchedule
            ? "organizer"
            : "member",
    administrator,
    manager,
    sharpener,
    organizer,
    captain: holds(settings.captainRoleId),
    alternate: holds(settings.alternateRoleId),
  };
}

/** The independent grants shared by the server picker and the live profile. */
export const staffGrants = (access: Access) => ({
  administrator: access.administrator,
  manager: access.manager,
  operator: access.sharpener,
  scheduler: access.organizer,
});
export type StaffGrants = ReturnType<typeof staffGrants>;

/**
 * Who may turn a module on or off: server administrators, meaning the
 * Administrator or Manage Server permission. Managers by role, Sharpeners,
 * Captains and members may not. Every path (the web action, the Workshop
 * handler, later Discord) and the Settings button use this one function.
 */
export const canSwitchModules = (access: Pick<Access, "administrator">) =>
  access.administrator;

type Sql = Pick<SqlStorage, "exec">;
/** Role id to the name of the team it is linked to; empty until the team roles table exists. */
export function linkedTeamRoles(sql: Sql): Map<string, string> {
  const exists = sql
    .exec("SELECT 1 FROM sqlite_master WHERE name = 'team_roles'")
    .toArray().length;
  if (!exists) return new Map();
  return new Map(
    sql
      .exec<{ role_id: string; name: string }>(
        "SELECT team_roles.role_id, teams.name FROM team_roles JOIN teams ON teams.id = team_roles.team_id",
      )
      .toArray()
      .map((row) => [row.role_id, row.name]),
  );
}
