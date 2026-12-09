import { InputError } from "../errors";

/** off: nothing team-related runs or shows; setup: linking and data, nothing posts; on: posts and DMs run (7.1). */
export type TeamState = "off" | "setup" | "on";
export const TEAM_STATES: readonly TeamState[] = ["off", "setup", "on"];

export const DEFAULT_TEAM_SETTINGS = { state: "off" as TeamState };
export type TeamSettings = typeof DEFAULT_TEAM_SETTINGS;

/**
 * The `team` part of the settings, called from `validateSettings`. The state
 * changes only through `teamTransition`, so a settings save keeps the stored one.
 */
export function validateTeamSettings(
  input: unknown,
  previous?: TeamSettings,
): TeamSettings {
  const given =
    input && typeof input === "object"
      ? (input as Record<string, unknown>)
      : {};
  const state = previous?.state ?? given.state ?? DEFAULT_TEAM_SETTINGS.state;
  if (!TEAM_STATES.includes(state as TeamState))
    throw new InputError("Couldn’t change teams. Try again.", "team");
  return { ...DEFAULT_TEAM_SETTINGS, state: state as TeamState };
}

/** The administrator's Set up, Turn on teams and Turn off; refuses a step out of order. */
export function teamTransition(
  from: TeamState,
  to: unknown,
  teamsWithRole: number,
): TeamState {
  if (!TEAM_STATES.includes(to as TeamState))
    throw new InputError("Couldn’t change teams. Try again.");
  if (to === from || to === "off") return to as TeamState;
  if (to === "setup") {
    if (from === "on") throw new InputError("Teams are already on.");
    return "setup";
  }
  if (from === "off") throw new InputError("Set up teams first.");
  if (teamsWithRole === 0) throw new InputError("Link a team to a role first.");
  return "on";
}
