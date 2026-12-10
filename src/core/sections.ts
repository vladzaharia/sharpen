import {
  EDITOR_REFUSED,
  type GROUP_NAMES,
  MODULE_OFF,
  type SECTION_NAMES,
  SETTINGS_UNKNOWN,
} from "../copy";
import { InputError } from "../errors";
import { type Settings, validateSettings } from "../settings";
import type { Access } from "./access";
import {
  type ModuleId,
  type ModuleSource,
  moduleOn,
  type RoleSlotId,
  type SlotId,
} from "./module-registry";

/**
 * Settings sections (settings design 4.1, 4.3): pure data shared by the Worker and the web, and
 * `validateSection`, the one check of a section save from the web action and the Discord modal.
 */
export type SectionId = Exclude<keyof typeof SECTION_NAMES, "switches">;
export type GroupId = keyof typeof GROUP_NAMES;
/** Who may change a field: an administrator, a manager (administrators too), or a sharpener (administrators too). */
export type Editor = "admin" | "manager" | "sharpener";
export type FieldKind =
  | "channel"
  | "role"
  | "roles"
  | "integer"
  | "boolean"
  | "text"
  | "choice"
  | "messages";
export type SectionField = {
  /** The value key of the web payload; the last segment of `path`, so a validation error's field names it. */
  id: string;
  /** Dotted path into the stored settings; none for the message defaults, stored in their own table. */
  path?: string;
  kind: FieldKind;
  group: GroupId;
  editor: Editor;
  /** Shown and saved only while this module is on. */
  module?: ModuleId;
  slot?: SlotId | RoleSlotId;
  /** The Discord modal component id; absent: edited on the web only. */
  discord?: string;
  /** An older modal that carried this field: its group and component id. */
  legacy?: { group: GroupId; discord: string };
  /** Choices of a `choice` field, as stored. */
  choices?: readonly string[];
};
export type SectionDescriptor = {
  id: SectionId;
  /** The section is refused while this is off; "core" never is, "offers" needs both modules. */
  owner: ModuleId | "offers" | "core";
  fields: readonly SectionField[];
};

const f = (
  id: string,
  group: GroupId,
  kind: FieldKind,
  editor: Editor,
  extra: Partial<SectionField> = {},
): SectionField => ({ id, path: id, group, kind, editor, ...extra });

/** Sections in display order. Modules is its own switch (`module-state`), not a section save. */
export const SECTIONS: readonly SectionDescriptor[] = [
  {
    id: "roles",
    owner: "core",
    fields: [
      f("managerRoleIds", "ranks", "roles", "admin", {
        slot: "core.managers",
        discord: "managers",
      }),
      f("captainRoleId", "ranks", "role", "manager", {
        slot: "team.captains",
        module: "team",
        discord: "captain",
      }),
      f("alternateRoleId", "ranks", "role", "manager", {
        slot: "team.alternates",
        module: "team",
        discord: "alternate",
      }),
      f("organizerRoleId", "access", "role", "admin", {
        slot: "sharpening.organizers",
        module: "sharpening",
        discord: "organizer",
      }),
      f("operatorRoleId", "access", "role", "admin", {
        slot: "sharpening.sharpeners",
        module: "sharpening",
        discord: "operator",
      }),
      f("priorityRoleId", "access", "role", "admin", {
        slot: "sharpening.priority",
        module: "sharpening",
        discord: "priority",
      }),
      f("bookingRoleId", "access", "role", "admin", {
        slot: "sharpening.reserve",
        module: "sharpening",
        discord: "booking",
      }),
    ],
  },
  {
    id: "channels",
    owner: "core",
    fields: [
      f("announcementsChannelId", "channels", "channel", "admin", {
        slot: "core.announcements",
        discord: "announcements",
      }),
      f("announcementChannelId", "channels", "channel", "admin", {
        slot: "sharpening.sessions",
        module: "sharpening",
        discord: "sessions",
        legacy: { group: "announcements", discord: "channel" },
      }),
      f("panelChannelId", "channels", "channel", "admin", {
        path: "sharpening.panelChannelId",
        slot: "sharpening.panel",
        module: "sharpening",
        discord: "panel",
      }),
      f("gamesChannelId", "team-channels", "channel", "manager", {
        path: "team.gamesChannelId",
        slot: "team.games",
        module: "team",
        discord: "games",
      }),
      f("captainsChannelId", "team-channels", "channel", "manager", {
        path: "team.captainsChannelId",
        slot: "team.captains",
        module: "team",
        discord: "captains",
      }),
      f("alertsChannelId", "team-channels", "channel", "manager", {
        path: "team.alertsChannelId",
        slot: "team.leagueAlerts",
        module: "team",
        discord: "alerts",
      }),
    ],
  },
  {
    id: "time",
    owner: "core",
    fields: [
      f("timeZone", "time", "text", "admin", {
        discord: "timeZone",
        legacy: { group: "booking", discord: "timeZone" },
      }),
      f("quietStart", "time", "text", "manager", {
        path: "team.quietStart",
        module: "team",
        discord: "quietStart",
      }),
      f("quietEnd", "time", "text", "manager", {
        path: "team.quietEnd",
        module: "team",
        discord: "quietEnd",
      }),
    ],
  },
  {
    id: "sharpening",
    owner: "sharpening",
    fields: [
      f("slotMinutes", "booking", "integer", "admin", {
        discord: "slotMinutes",
      }),
      f("maxSlots", "booking", "integer", "admin", { discord: "maxSlots" }),
      f("bookingCloseMinutes", "booking", "integer", "admin", {
        discord: "bookingCloseMinutes",
      }),
      f("cancellationCloseMinutes", "booking", "integer", "admin", {
        discord: "cancellationCloseMinutes",
      }),
      f("everyoneCanSchedule", "booking", "boolean", "admin", {
        discord: "everyone",
      }),
      f("announcementDaysBefore", "announcements", "integer", "sharpener", {
        discord: "days",
      }),
      f("cyclesPerBlade", "equipment", "integer", "admin", {
        discord: "cycles",
      }),
      f("lowRingPercent", "equipment", "integer", "admin", {
        discord: "lowRingPercent",
      }),
    ],
  },
  {
    id: "teams",
    owner: "team",
    fields: [
      f("fetchScope", "teams", "choice", "admin", {
        path: "team.fetchScope",
        discord: "fetchScope",
        choices: ["off", "schedule", "full"],
      }),
      f("autoRollover", "teams", "boolean", "manager", {
        path: "team.autoRollover",
        discord: "autoRollover",
      }),
      { id: "messages", group: "teams", kind: "messages", editor: "manager" },
    ],
  },
  {
    id: "offers",
    owner: "offers",
    fields: (["offerHoldDays", "offerExtra", "offerSweepHours"] as const).map(
      (id) =>
        f(id, "offers", "integer", "admin", {
          path: `sharpening.${id}`,
          discord: id,
        }),
    ),
  },
];
export const SECTION_REGISTRY = Object.fromEntries(
  SECTIONS.map((section) => [section.id, section]),
) as Record<SectionId, SectionDescriptor>;
export const isSectionId = (value: unknown): value is SectionId =>
  typeof value === "string" && Object.hasOwn(SECTION_REGISTRY, value);

/** The module that is off and keeps a section (or one of its fields) from saving, if any. */
export function sectionOff(
  owner: SectionDescriptor["owner"] | ModuleId | undefined,
  modules: ModuleSource,
): ModuleId | undefined {
  if (!owner || owner === "core") return undefined;
  const needs: ModuleId[] =
    owner === "offers" ? ["team", "sharpening"] : [owner];
  return needs.find((id) => !moduleOn(modules, id));
}

export const mayEdit = (editor: Editor, access: Access) =>
  editor === "admin"
    ? access.administrator
    : editor === "manager"
      ? access.manager
      : access.administrator || access.sharpener;

/** The fields a person sees in a section: those of modules that are on. */
export const visibleFields = (
  section: SectionDescriptor,
  modules: ModuleSource,
) => section.fields.filter((field) => !sectionOff(field.module, modules));

/** A stored value at a dotted path. */
export const valueAt = (root: unknown, path: string): unknown =>
  path
    .split(".")
    .reduce<unknown>(
      (node, key) =>
        node && typeof node === "object"
          ? (node as Record<string, unknown>)[key]
          : undefined,
      root,
    );
const withValue = (
  root: Record<string, unknown>,
  path: string,
  value: unknown,
): Record<string, unknown> => {
  const [key, ...rest] = path.split(".") as [string, ...string[]];
  if (!rest.length) return { ...root, [key]: value };
  const child = root[key];
  return {
    ...root,
    [key]: withValue(
      child && typeof child === "object"
        ? (child as Record<string, unknown>)
        : {},
      rest.join("."),
      value,
    ),
  };
};
/** Unset reads the same whether it is "", null or absent. */
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? "") === JSON.stringify(b ?? "");

export type SectionContext = {
  access: Access;
  modules: ModuleSource;
  guildId?: string;
  linkedRoles?: ReadonlyMap<string, string>;
};
export type SectionResult = {
  settings: Settings;
  /** The server's message defaults to save, when the save names them. */
  messages?: Record<string, unknown>;
};

/**
 * The one check of a section save, for the web action and the Discord modal alike. Only the given
 * fields change; a field whose value is unchanged never needs its editor, so a panel saved by a
 * manager may carry an administrator's field as it stands. The section's module must be on.
 */
export function validateSection(
  sectionId: unknown,
  values: unknown,
  previous: Settings,
  ctx: SectionContext,
): SectionResult {
  if (!isSectionId(sectionId)) throw new InputError(SETTINGS_UNKNOWN);
  const section = SECTION_REGISTRY[sectionId];
  const off = sectionOff(section.owner, ctx.modules);
  if (off) throw new InputError(MODULE_OFF[off]);
  if (!values || typeof values !== "object" || Array.isArray(values))
    throw new InputError(SETTINGS_UNKNOWN);
  let input = structuredClone(previous) as unknown as Record<string, unknown>;
  let messages: Record<string, unknown> | undefined;
  for (const [key, value] of Object.entries(values)) {
    const field = section.fields.find((candidate) => candidate.id === key);
    if (!field) throw new InputError(SETTINGS_UNKNOWN, key);
    const fieldOff = sectionOff(field.module, ctx.modules);
    if (fieldOff) throw new InputError(MODULE_OFF[fieldOff], key);
    if (field.kind === "messages") {
      if (!value || typeof value !== "object" || Array.isArray(value))
        throw new InputError(SETTINGS_UNKNOWN, key);
      if (!mayEdit(field.editor, ctx.access))
        throw new InputError(EDITOR_REFUSED[field.editor], key);
      messages = value as Record<string, unknown>;
      continue;
    }
    const path = field.path ?? field.id;
    if (same(valueAt(previous, path), value)) continue;
    if (!mayEdit(field.editor, ctx.access))
      throw new InputError(EDITOR_REFUSED[field.editor], key);
    input = withValue(input, path, value);
  }
  const settings = validateSettings(
    input,
    ctx.guildId,
    ctx.linkedRoles,
    previous,
  );
  return messages ? { settings, messages } : { settings };
}

/** The fields a group's Discord modal carries: its own, and those an older modal of that id carried. */
export const groupFields = (group: GroupId) =>
  SECTIONS.flatMap((section) =>
    section.fields.flatMap((field) =>
      field.group === group && field.discord
        ? [{ section: section.id, field, discord: field.discord }]
        : field.legacy?.group === group && field.legacy.discord
          ? [{ section: section.id, field, discord: field.legacy.discord }]
          : [],
    ),
  );
export const GROUP_IDS = [
  ...new Set(SECTIONS.flatMap((s) => s.fields.map((field) => field.group))),
] as GroupId[];
export const isGroupId = (value: unknown): value is GroupId =>
  GROUP_IDS.includes(value as GroupId);
/** The section a group belongs to. */
export const groupSection = (group: GroupId) =>
  SECTIONS.find((section) =>
    section.fields.some((field) => field.group === group),
  ) as SectionDescriptor;
