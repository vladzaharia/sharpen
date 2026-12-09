import { InputError } from "../errors";
import { DEFAULT_TIMEZONE } from "../zones";
import { validateQuietHours } from "./timing";

/** off: nothing team-related runs or shows; setup: linking and data, nothing posts; on: posts and DMs run (7.1). */
export type TeamState = "off" | "setup" | "on";
export const TEAM_STATES: readonly TeamState[] = ["off", "setup", "on"];

/** How much of the league's site this server may read: nothing, the schedule, or everything (5.1). */
export type FetchScope = "off" | "schedule" | "full";
export const FETCH_SCOPES: readonly FetchScope[] = ["off", "schedule", "full"];

export const DEFAULT_TEAM_SETTINGS = {
  state: "off" as TeamState,
  quietStart: "22:00",
  quietEnd: "08:00",
  fetchScope: "full" as FetchScope,
  /** Where league alerts post; null: they don't post. */
  alertsChannelId: null as string | null,
  /** Start a found season by itself when every team carries over (design 8.3). */
  autoRollover: false,
};
export type TeamSettings = typeof DEFAULT_TEAM_SETTINGS;

/**
 * The `team` part of the settings, called from `validateSettings`. The state
 * changes only through `teamTransition`, so a settings save keeps the stored one.
 */
export function validateTeamSettings(
  input: unknown,
  previous?: TeamSettings,
  timeZone: string = DEFAULT_TIMEZONE,
  previousZone?: string,
): TeamSettings {
  const given =
    input && typeof input === "object"
      ? (input as Record<string, unknown>)
      : {};
  const state = previous?.state ?? given.state ?? DEFAULT_TEAM_SETTINGS.state;
  if (!TEAM_STATES.includes(state as TeamState))
    throw new InputError("Couldn’t change teams. Try again.", "team");
  const start =
    given.quietStart ??
    previous?.quietStart ??
    DEFAULT_TEAM_SETTINGS.quietStart;
  const end =
    given.quietEnd ?? previous?.quietEnd ?? DEFAULT_TEAM_SETTINGS.quietEnd;
  const unchanged =
    previous && start === previous.quietStart && end === previous.quietEnd;
  // The conversions are costly: run them only when the hours or the zone change.
  let quiet = { quietStart: start as string, quietEnd: end as string };
  if (!unchanged || (previousZone !== undefined && previousZone !== timeZone))
    try {
      quiet = validateQuietHours(start, end, timeZone);
    } catch (error) {
      if (!(unchanged && error instanceof InputError)) throw error;
      throw new InputError(
        "Quiet hours: pick another time for this time zone.",
        error.field,
      );
    }
  const scope =
    given.fetchScope ??
    previous?.fetchScope ??
    DEFAULT_TEAM_SETTINGS.fetchScope;
  if (!FETCH_SCOPES.includes(scope as FetchScope))
    throw new InputError("Pick Off, Schedule or Full.", "fetchScope");
  const channel =
    given.alertsChannelId !== undefined
      ? given.alertsChannelId
      : (previous?.alertsChannelId ?? null);
  if (
    channel !== null &&
    (typeof channel !== "string" || !/^\d{17,20}$/.test(channel))
  )
    throw new InputError("Choose a channel.", "alertsChannelId");
  const auto = given.autoRollover ?? previous?.autoRollover ?? false;
  if (typeof auto !== "boolean")
    throw new InputError("Choose on or off.", "autoRollover");
  return {
    ...DEFAULT_TEAM_SETTINGS,
    state: state as TeamState,
    ...quiet,
    fetchScope: scope as FetchScope,
    alertsChannelId: channel,
    autoRollover: auto,
  };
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

type Sql = Pick<SqlStorage, "exec">;

/** The message settings of a team after inheritance (design 8.4). */
export type GameSettings = {
  open_days: number;
  ping_role: boolean;
  nudge: boolean;
  nudge_minutes: number;
  gameday: "noon" | "3h" | "off";
  /** null: only a Captain or Alternate publishes the lineup. */
  roster_publish_minutes: number | null;
  max_lines: number;
  max_pairs: number;
  goalies: number;
  min_dressed: number;
  max_dressed: number | null;
  game_minutes: number;
};
type Row = Record<keyof GameSettings, number | string | null>;

const COLUMNS = [
  "open_days",
  "ping_role",
  "nudge",
  "nudge_minutes",
  "gameday",
  "roster_publish_minutes",
  "max_lines",
  "max_pairs",
  "goalies",
  "min_dressed",
  "max_dressed",
  "game_minutes",
] as const satisfies readonly (keyof GameSettings)[];
/** Columns that are allowed to stay empty on the server row. */
const OPEN = ["roster_publish_minutes", "max_dressed"];
const ONE_OF: Record<string, readonly (number | string)[]> = {
  open_days: [3, 5, 6, 7],
  gameday: ["noon", "3h", "off"],
  max_pairs: [2, 3],
};
const RANGE: Record<string, [string, number, number]> = {
  nudge_minutes: ["Nudge", 1, 14400],
  roster_publish_minutes: ["Lineup publish", 1, 14400],
  max_lines: ["Forward lines", 1, 4],
  goalies: ["Goalies", 0, 4],
  min_dressed: ["Minimum", 1, 40],
  max_dressed: ["Maximum", 1, 40],
  game_minutes: ["Length", 15, 240],
};
const FLAGS = ["ping_role", "nudge"];

function checked(column: string, raw: unknown): number | string | null {
  if (raw === null) return null;
  const value = typeof raw === "boolean" ? Number(raw) : raw;
  if (FLAGS.includes(column)) {
    if (value === 0 || value === 1) return value;
  } else if (ONE_OF[column]) {
    if (ONE_OF[column]?.includes(value as number | string))
      return value as number | string;
  } else if (RANGE[column]) {
    const [, min, max] = RANGE[column] as [string, number, number];
    if (
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= min &&
      value <= max
    )
      return value;
  }
  const range = RANGE[column];
  throw new InputError(
    range
      ? `${range[0]}: choose ${range[1]}–${range[2]}.`
      : "Choose one of the options.",
    column,
  );
}

const read = (sql: Sql, teamId: string): Row | undefined =>
  sql
    .exec<Row>("SELECT * FROM team_game_settings WHERE team_id = ?", teamId)
    .toArray()[0];

/** The server row, then the team's own non-empty columns over it. */
export function gameSettings(sql: Sql, teamId: string): GameSettings {
  const server = read(sql, "*");
  if (!server) throw new InputError("Message settings are unavailable.");
  const own = teamId === "*" ? undefined : read(sql, teamId);
  const merged = { ...server } as Row;
  for (const column of COLUMNS)
    merged[column] = own?.[column] ?? server[column];
  return {
    ...(merged as unknown as GameSettings),
    ping_role: merged.ping_role === 1,
    nudge: merged.nudge === 1,
  };
}

/** The columns a team sets itself; the rest show the server default. */
export function gameOverrides(sql: Sql, teamId: string): string[] {
  const own = read(sql, teamId);
  return own ? COLUMNS.filter((column) => own[column] !== null) : [];
}

/**
 * Saves some columns of a team's row, or of the server row for '*'. A null
 * clears a team column (it inherits again); the server row keeps a value in every
 * column except Lineup publish and Maximum. Runs in the caller's transaction.
 */
export function saveGameSettings(
  sql: Sql,
  teamId: string,
  patch: Record<string, unknown>,
) {
  const server = teamId === "*";
  if (!server) {
    const team = sql.exec("SELECT 1 FROM teams WHERE id = ?", teamId).toArray();
    if (!team.length) throw new InputError("Team not found.");
  }
  const changes: [string, number | string | null][] = [];
  for (const column of COLUMNS) {
    if (!(column in patch)) continue;
    const value = checked(column, patch[column]);
    if (server && value === null && !OPEN.includes(column))
      throw new InputError("Choose a value.", column);
    changes.push([column, value]);
  }
  const next = (column: "min_dressed" | "max_dressed") => {
    const change = changes.find(([name]) => name === column);
    if (!change) return gameSettings(sql, teamId)[column];
    return (change[1] ?? gameSettings(sql, "*")[column]) as number | null;
  };
  const [min, max] = [next("min_dressed"), next("max_dressed")];
  if (min !== null && max !== null && min > max)
    throw new InputError("Minimum can't be more than Maximum.", "min_dressed");
  sql.exec(
    "INSERT OR IGNORE INTO team_game_settings (team_id) VALUES (?)",
    teamId,
  );
  for (const [column, value] of changes)
    sql.exec(
      `UPDATE team_game_settings SET ${column} = ? WHERE team_id = ?`,
      value,
      teamId,
    );
}

/** Use defaults: the team inherits every column again. */
export function clearGameSettings(sql: Sql, teamId: string) {
  if (teamId === "*") throw new InputError("Choose a team.");
  sql.exec("DELETE FROM team_game_settings WHERE team_id = ?", teamId);
}
