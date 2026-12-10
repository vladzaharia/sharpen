import { OFFER_SETTING_LABELS } from "./copy";
import { InputError } from "./errors";
import { isSnowflake } from "./protocol";
import { DEFAULT_TEAM_SETTINGS, validateTeamSettings } from "./team/settings";

import { DEFAULT_TIMEZONE, timeZoneName } from "./zones";

export const DEFAULT_SETTINGS = {
  timeZone: DEFAULT_TIMEZONE,
  organizerRoleId: "",
  operatorRoleId: "",
  managerRoleIds: [] as string[],
  captainRoleId: "",
  alternateRoleId: "",
  priorityRoleId: "",
  bookingRoleId: "",
  announcementChannelId: "",
  /** The slot `core.announcements`: posts without their own channel. */
  announcementsChannelId: "",
  slotMinutes: 5,
  maxSlots: 20,
  announcementDaysBefore: 3,
  bookingCloseMinutes: 0,
  cancellationCloseMinutes: 0,
  cyclesPerBlade: 4,
  lowRingPercent: 20,
  team: DEFAULT_TEAM_SETTINGS,
  sharpening: {
    offerHoldDays: 14,
    offerExtra: 0,
    offerSweepHours: 24,
    /** The slot `sharpening.panel`. */
    panelChannelId: "",
  },
};
export type Settings = typeof DEFAULT_SETTINGS;
export type Actor = {
  id: string;
  name: string;
  avatar?: string | null;
  roles: string[];
  permissions: string;
};

export function isAdmin(actor: Actor): boolean {
  return (
    /^\d+$/.test(actor.permissions) && (BigInt(actor.permissions) & 40n) !== 0n
  );
}
// While Sharpening is off its roles grant nothing; administrators keep the operator layout.
export function isOperator(
  actor: Actor,
  settings: Settings,
  sharpening = true,
): boolean {
  return (
    isAdmin(actor) ||
    (sharpening &&
      Boolean(
        settings.operatorRoleId &&
          actor.roles.includes(settings.operatorRoleId),
      ))
  );
}
// The one session-creation gate for /sharpen and the dashboard: without an organizer role every member may create.
export function canSchedule(
  actor: Actor,
  settings: Settings,
  sharpening = true,
): boolean {
  if (!sharpening) return isAdmin(actor);
  return (
    !settings.organizerRoleId ||
    isAdmin(actor) ||
    actor.roles.includes(settings.organizerRoleId)
  );
}
const RANK_ROLES = [
  "operatorRoleId",
  "captainRoleId",
  "alternateRoleId",
] as const;
export function validateSettings(
  input: unknown,
  guildId?: string,
  linkedRoles: ReadonlyMap<string, string> = new Map(),
  previous?: Settings,
): Settings {
  if (!input || typeof input !== "object")
    throw new InputError("Couldn’t read those settings. Try again.");
  const settings = {
    ...DEFAULT_SETTINGS,
    timeZone: timeZoneName(
      (input as Record<string, unknown>).timeZone ?? DEFAULT_TIMEZONE,
    ),
  };
  for (const key of [
    "organizerRoleId",
    "operatorRoleId",
    "captainRoleId",
    "alternateRoleId",
    "priorityRoleId",
    "bookingRoleId",
    "announcementChannelId",
  ] as const) {
    const value = (input as Record<string, unknown>)[key] ?? "";
    if (typeof value !== "string" || (value !== "" && !isSnowflake(value)))
      throw new InputError("Choose a role or channel from the list.", key);
    // @everyone shares the guild id and is never in a member's roles.
    if (value !== "" && value === guildId && key.endsWith("RoleId"))
      throw new InputError("Choose a role other than @everyone.", key);
    settings[key] = value;
  }
  // A save from a screen without the Announcements slot keeps it.
  const announcements =
    (input as Record<string, unknown>).announcementsChannelId ??
    previous?.announcementsChannelId ??
    "";
  if (
    typeof announcements !== "string" ||
    (announcements !== "" && !isSnowflake(announcements))
  )
    throw new InputError(
      "Choose a role or channel from the list.",
      "announcementsChannelId",
    );
  settings.announcementsChannelId = announcements;
  const managers = (input as Record<string, unknown>).managerRoleIds ?? [];
  if (
    !Array.isArray(managers) ||
    managers.length > 5 ||
    new Set(managers).size !== managers.length ||
    managers.some(
      (id) => typeof id !== "string" || !isSnowflake(id) || id === guildId,
    )
  )
    throw new InputError(
      "Choose up to 5 roles from the list.",
      "managerRoleIds",
    );
  settings.managerRoleIds = managers;
  if (
    settings.captainRoleId &&
    settings.captainRoleId === settings.alternateRoleId
  )
    throw new InputError(
      "Captain and Alternate need different roles.",
      "alternateRoleId",
    );
  // Only a role setting that changes is refused for a team link, so an unrelated save never is.
  for (const key of RANK_ROLES) {
    const id = settings[key];
    const team = linkedRoles.get(id);
    if (id && team && id !== previous?.[key])
      throw new InputError(`Linked to ${team}.`, key);
  }
  for (const id of settings.managerRoleIds) {
    const team = linkedRoles.get(id);
    if (team && !previous?.managerRoleIds.includes(id))
      throw new InputError(`Linked to ${team}.`, "managerRoleIds");
  }
  for (const [key, name, min, max] of [
    ["slotMinutes", "Slot length", 1, 30],
    ["maxSlots", "Max slots", 1, 20],
    ["announcementDaysBefore", "Post days before", 0, 60],
    ["bookingCloseMinutes", "Booking cutoff", 0, 1440],
    ["cancellationCloseMinutes", "Cancel cutoff", 0, 1440],
    ["cyclesPerBlade", "Passes per blade", 1, 20],
    ["lowRingPercent", "Low ring", 0, 50],
  ] as const) {
    const value =
      (input as Record<string, unknown>)[key] ?? DEFAULT_SETTINGS[key];
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < min ||
      value > max
    )
      throw new InputError(`${name}: choose ${min}–${max}.`);
    settings[key] = value;
  }
  // Absent offer fields keep the stored ones, so a save from a screen without them changes nothing.
  const offer = (input as Record<string, unknown>).sharpening;
  const given =
    offer && typeof offer === "object"
      ? (offer as Record<string, unknown>)
      : {};
  const stored = previous?.sharpening ?? DEFAULT_SETTINGS.sharpening;
  settings.sharpening = { ...stored };
  for (const [key, name, min, max] of [
    ["offerHoldDays", OFFER_SETTING_LABELS.offerHoldDays, 7, 28],
    ["offerExtra", OFFER_SETTING_LABELS.offerExtra, 0, 3],
    ["offerSweepHours", OFFER_SETTING_LABELS.offerSweepHours, 6, 72],
  ] as const) {
    const value = given[key] ?? stored[key];
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < min ||
      value > max
    )
      throw new InputError(`${name}: choose ${min}–${max}.`, key);
    settings.sharpening[key] = value;
  }
  const panel = given.panelChannelId ?? stored.panelChannelId;
  if (typeof panel !== "string" || (panel !== "" && !isSnowflake(panel)))
    throw new InputError("Choose a channel.", "panelChannelId");
  settings.sharpening.panelChannelId = panel;
  settings.team = validateTeamSettings(
    (input as Record<string, unknown>).team,
    previous?.team,
    settings.timeZone,
    previous?.timeZone,
  );
  return settings;
}
