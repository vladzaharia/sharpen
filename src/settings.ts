import { OFFER_SETTING_LABELS } from "./copy";
import { integerBounds } from "./core/sections";
import { slotValue } from "./core/slots";
import { InputError } from "./errors";
import { isSnowflake } from "./protocol";
import { leadDays } from "./recurrence";
import { DEFAULT_TEAM_SETTINGS, validateTeamSettings } from "./team/settings";

import { DEFAULT_TIMEZONE, timeZoneName } from "./zones";

export const DEFAULT_SETTINGS = {
  timeZone: DEFAULT_TIMEZONE,
  organizerRoleId: "",
  /** Every member may create sessions; chosen explicitly, never implied by an empty role. */
  everyoneCanSchedule: false,
  operatorRoleId: "",
  /** Roles whose holders are administrators, besides the Discord permissions. */
  administratorRoleIds: [] as string[],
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

export function isAdmin(actor: Actor, settings: Settings): boolean {
  return (
    (/^\d+$/.test(actor.permissions) &&
      (BigInt(actor.permissions) & 40n) !== 0n) ||
    settings.administratorRoleIds.some((id) => actor.roles.includes(id))
  );
}
// While Sharpening is off its roles grant nothing; administrators keep the operator layout.
export function isOperator(
  actor: Actor,
  settings: Settings,
  sharpening = true,
): boolean {
  return (
    isAdmin(actor, settings) ||
    (sharpening &&
      Boolean(
        settings.operatorRoleId &&
          actor.roles.includes(settings.operatorRoleId),
      ))
  );
}
// The one session-creation gate for /sharpen and the dashboard. Administrators and managers always may; with the everyone choice on, every member may; otherwise the organizer role's holders may; with none set, Sharpeners may.
export function canSchedule(
  actor: Actor,
  settings: Settings,
  sharpening = true,
): boolean {
  if (
    isAdmin(actor, settings) ||
    settings.managerRoleIds.some((id) => actor.roles.includes(id))
  )
    return true;
  if (!sharpening) return false;
  if (settings.everyoneCanSchedule) return true;
  if (!settings.organizerRoleId) return isOperator(actor, settings, sharpening);
  return actor.roles.includes(settings.organizerRoleId);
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
  ] as const) {
    const value = (input as Record<string, unknown>)[key] ?? "";
    if (typeof value !== "string" || (value !== "" && !isSnowflake(value)))
      throw new InputError("Choose a role or channel from the list.", key);
    // @everyone shares the guild id and is never in a member's roles.
    if (value !== "" && value === guildId && key.endsWith("RoleId"))
      throw new InputError("Choose a role other than @everyone.", key);
    settings[key] = value;
  }
  // Choosing a different organizer role turns the everyone choice off; a save that does not name it keeps it.
  const everyone =
    (input as Record<string, unknown>).everyoneCanSchedule ??
    previous?.everyoneCanSchedule ??
    false;
  if (typeof everyone !== "boolean")
    throw new InputError(
      "Choose who can create sessions.",
      "everyoneCanSchedule",
    );
  settings.everyoneCanSchedule =
    everyone &&
    !(
      settings.organizerRoleId &&
      settings.organizerRoleId !== previous?.organizerRoleId
    );
  settings.announcementChannelId = slotValue(
    "sharpening.sessions",
    (input as Record<string, unknown>).announcementChannelId,
  );
  // A save from a screen without the Announcements slot keeps it.
  settings.announcementsChannelId = slotValue(
    "core.announcements",
    (input as Record<string, unknown>).announcementsChannelId ??
      previous?.announcementsChannelId,
  );
  for (const [key, fallback] of [
    ["managerRoleIds", []],
    // A save that does not name the administrator roles keeps them.
    ["administratorRoleIds", previous?.administratorRoleIds ?? []],
  ] as const) {
    const ids = (input as Record<string, unknown>)[key] ?? fallback;
    if (
      !Array.isArray(ids) ||
      ids.length > 5 ||
      new Set(ids).size !== ids.length ||
      ids.some(
        (id) => typeof id !== "string" || !isSnowflake(id) || id === guildId,
      )
    )
      throw new InputError("Choose up to 5 roles from the list.", key);
    settings[key] = ids;
  }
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
  for (const key of ["managerRoleIds", "administratorRoleIds"] as const)
    for (const id of settings[key]) {
      const team = linkedRoles.get(id);
      if (team && !previous?.[key].includes(id))
        throw new InputError(`Linked to ${team}.`, key);
    }
  for (const [key, name] of [
    ["slotMinutes", "Slot length"],
    ["maxSlots", "Max slots"],
    ["bookingCloseMinutes", "Booking cutoff"],
    ["cancellationCloseMinutes", "Cancel cutoff"],
    ["cyclesPerBlade", "Passes per blade"],
    ["lowRingPercent", "Low ring"],
  ] as const) {
    const { min, max } = integerBounds(key);
    const value =
      (input as Record<string, unknown>)[key] ?? DEFAULT_SETTINGS[key];
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < min ||
      value > max
    )
      throw new InputError(`${name}: choose ${min}–${max}.`, key);
    settings[key] = value;
  }
  settings.announcementDaysBefore = leadDays(
    (input as Record<string, unknown>).announcementDaysBefore ??
      DEFAULT_SETTINGS.announcementDaysBefore,
    "announcementDaysBefore",
  );
  // Absent offer fields keep the stored ones, so a save from a screen without them changes nothing.
  const offer = (input as Record<string, unknown>).sharpening;
  const given =
    offer && typeof offer === "object"
      ? (offer as Record<string, unknown>)
      : {};
  const stored = previous?.sharpening ?? DEFAULT_SETTINGS.sharpening;
  settings.sharpening = { ...stored };
  for (const [key, name] of [
    ["offerHoldDays", OFFER_SETTING_LABELS.offerHoldDays],
    ["offerExtra", OFFER_SETTING_LABELS.offerExtra],
    ["offerSweepHours", OFFER_SETTING_LABELS.offerSweepHours],
  ] as const) {
    const { min, max } = integerBounds(key);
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
  settings.sharpening.panelChannelId = slotValue(
    "sharpening.panel",
    given.panelChannelId ?? stored.panelChannelId,
  );
  settings.team = validateTeamSettings(
    (input as Record<string, unknown>).team,
    previous?.team,
    settings.timeZone,
    previous?.timeZone,
  );
  return settings;
}
