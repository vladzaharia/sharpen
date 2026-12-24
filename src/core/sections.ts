import {
  DUTY_NAMES,
  EDITOR_REFUSED,
  MODULE_OFF,
  type SECTION_NAMES,
  type SETTING_GROUP_NAMES,
  SETTING_INVALID,
  SETTINGS_STALE,
  SETTINGS_UNKNOWN,
  SLOT_CHANNEL_REFUSED,
  SLOT_ROLE_REFUSED,
} from "../copy";
import { InputError } from "../errors";
import { type Settings, validateSettings } from "../settings";
import { PACKS } from "../stick-puck/packs/index";
import { SP_DAYS, SP_HOURS } from "../stick-puck/types";
import { checkGameSettings } from "../team/settings";
import type { Access } from "./access";
import type { Core } from "./module";
import {
  type ModuleId,
  type ModuleSource,
  moduleOn,
  ROLE_REGISTRY,
  type RoleSlotId,
  SLOT_REGISTRY,
  type SlotId,
} from "./module-registry";

/**
 * Settings sections (settings design 4.1, 4.3): pure data shared by the Worker and the web, and
 * `validateSection`, the one check of a section save from the web action and the Discord modal.
 */
export type SectionId = Exclude<keyof typeof SECTION_NAMES, "switches">;
export type GroupId = keyof typeof SETTING_GROUP_NAMES;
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
  | "choices"
  | "weekday"
  | "messages";
export type SectionField = {
  /** The value key of the web payload; the last segment of `path`, so a validation error's field names it. */
  id: string;
  /** Dotted path into the stored settings; none for the message defaults and for a section's own store (`SectionStore`). */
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
  /** Choices of a `choice` or `choices` field, as stored. */
  choices?: readonly string[];
  /** A `choices` field with no list: its section's store checks every value. */
  checkedBy?: "store";
  /** The accepted range of an `integer` field, both ends included: the control and the save read this one declaration. */
  min?: number;
  max?: number;
  /** Words after an `integer` field's number. */
  unit?: string;
  /** The ISO weekdays (1 Monday to 7 Sunday) a `weekday` field accepts, in display order. */
  days?: readonly number[];
  /** The field may be unset: "" or null is stored as null. */
  optional?: true;
  /** The server default row's column this field saves to, with the message defaults, so a maximum settles seats. Read through the section's store. */
  column?: "max_skaters" | "max_goalies";
};
/**
 * A section whose values live outside the settings (a module's own table). Its fields have no
 * `path`: `validateSection` checks them by kind and returns them under `own`, and the section save
 * writes them in the same transaction as the settings. Attached on the server (`sectionStore`), so
 * this file stays free of server code.
 */
export type SectionStore = {
  read(core: Core): Record<string, unknown>;
  /** What the read says besides the values (lines and labels), for those who see the section. */
  describe?(
    core: Core,
    now: number,
  ): Record<string, string | string[] | { value: string; label: string }[]>;
  save(core: Core, values: Record<string, unknown>, by: string): void;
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
/** A slot's field: its editor is the slot's, so the two can never disagree. */
const slotField = (
  id: string,
  group: GroupId,
  kind: "channel" | "role" | "roles",
  slot: SlotId | RoleSlotId,
  extra: Partial<SectionField> = {},
): SectionField =>
  f(
    id,
    group,
    kind,
    kind === "channel"
      ? SLOT_REGISTRY[slot as SlotId].editor
      : ROLE_REGISTRY[slot as RoleSlotId].editor,
    { slot, ...extra },
  );

/** A field kept in its section's own store: no path. */
const ownField = ({ path: _path, ...field }: SectionField): SectionField =>
  field;

/** Sections in display order, Teams before Sharpening. Modules is its own switch (`module-state`), not a section save. */
export const SECTIONS: readonly SectionDescriptor[] = [
  {
    id: "roles",
    owner: "core",
    fields: [
      slotField(
        "administratorRoleIds",
        "ranks",
        "roles",
        "core.administrators",
      ),
      slotField("managerRoleIds", "ranks", "roles", "core.managers", {
        discord: "managers",
      }),
      slotField("captainRoleId", "ranks", "role", "team.captains", {
        module: "team",
        discord: "captain",
      }),
      slotField("alternateRoleId", "ranks", "role", "team.alternates", {
        module: "team",
        discord: "alternate",
      }),
      slotField("organizerRoleId", "access", "role", "sharpening.organizers", {
        module: "sharpening",
        discord: "organizer",
      }),
      slotField("operatorRoleId", "access", "role", "sharpening.sharpeners", {
        module: "sharpening",
        discord: "operator",
      }),
      slotField("priorityRoleId", "access", "role", "sharpening.priority", {
        module: "sharpening",
        discord: "priority",
      }),
      slotField("bookingRoleId", "access", "role", "sharpening.reserve", {
        module: "sharpening",
        discord: "booking",
      }),
    ],
  },
  {
    id: "channels",
    owner: "core",
    fields: [
      slotField(
        "announcementsChannelId",
        "channels",
        "channel",
        "core.announcements",
        { discord: "announcements" },
      ),
      slotField("gamesChannelId", "team-channels", "channel", "team.games", {
        path: "team.gamesChannelId",
        module: "team",
        discord: "games",
      }),
      slotField(
        "captainsChannelId",
        "team-channels",
        "channel",
        "team.captains",
        { path: "team.captainsChannelId", module: "team", discord: "captains" },
      ),
      slotField(
        "alertsChannelId",
        "team-channels",
        "channel",
        "team.leagueAlerts",
        { path: "team.alertsChannelId", module: "team", discord: "alerts" },
      ),
      slotField(
        "announcementChannelId",
        "channels",
        "channel",
        "sharpening.sessions",
        {
          module: "sharpening",
          discord: "sessions",
          legacy: { group: "announcements", discord: "channel" },
        },
      ),
      slotField("panelChannelId", "channels", "channel", "sharpening.panel", {
        path: "sharpening.panelChannelId",
        module: "sharpening",
        discord: "panel",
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
      ownField(
        f("maxSkaters", "teams", "integer", "manager", {
          column: "max_skaters",
          min: 1,
          max: 40,
          optional: true,
        }),
      ),
      ownField(
        f("maxGoalies", "teams", "integer", "manager", {
          column: "max_goalies",
          min: 1,
          max: 4,
          optional: true,
        }),
      ),
      ownField(
        f("dutiesOn", "teams", "choices", "manager", {
          choices: Object.keys(DUTY_NAMES),
        }),
      ),
      { id: "messages", group: "teams", kind: "messages", editor: "manager" },
    ],
  },
  {
    id: "sharpening",
    owner: "sharpening",
    fields: [
      f("slotMinutes", "booking", "integer", "admin", {
        discord: "slotMinutes",
        min: 1,
        max: 30,
        unit: "min",
      }),
      f("maxSlots", "booking", "integer", "admin", {
        discord: "maxSlots",
        min: 1,
        max: 20,
      }),
      f("bookingCloseMinutes", "booking", "integer", "admin", {
        discord: "bookingCloseMinutes",
        min: 0,
        max: 1440,
        unit: "min",
      }),
      f("cancellationCloseMinutes", "booking", "integer", "admin", {
        discord: "cancellationCloseMinutes",
        min: 0,
        max: 1440,
        unit: "min",
      }),
      f("everyoneCanSchedule", "booking", "boolean", "admin", {
        discord: "everyone",
      }),
      f("announcementDaysBefore", "announcements", "integer", "sharpener", {
        discord: "days",
        min: 0,
        max: 60,
        unit: "days before",
      }),
      f("cyclesPerBlade", "equipment", "integer", "admin", {
        discord: "cycles",
        min: 1,
        max: 20,
        unit: "per blade",
      }),
      f("lowRingPercent", "equipment", "integer", "admin", {
        discord: "lowRingPercent",
        min: 0,
        max: 50,
        unit: "%",
      }),
    ],
  },
  {
    id: "offers",
    owner: "offers",
    fields: (
      [
        ["offerHoldDays", 7, 28, "days after a sharpen"],
        ["offerExtra", 0, 3, undefined],
        ["offerSweepHours", 6, 72, "hours before"],
      ] as const
    ).map(([id, min, max, unit]) =>
      f(id, "offers", "integer", "admin", {
        path: `sharpening.${id}`,
        discord: id,
        min,
        max,
        unit,
      }),
    ),
  },
  {
    id: "ice-times",
    owner: "stick-puck",
    fields: [
      ownField(
        f("area", "ice-times", "choice", "admin", {
          choices: Object.keys(PACKS),
          optional: true,
        }),
      ),
      ownField(
        f("follow", "ice-times", "choices", "admin", { checkedBy: "store" }),
      ),
      ownField(
        slotField("channelId", "ice-times", "channel", "stick-puck.schedule", {
          optional: true,
        }),
      ),
      ownField(
        slotField(
          "dropInChannelId",
          "ice-times",
          "channel",
          "stick-puck.dropIn",
          { optional: true },
        ),
      ),
      ownField(
        f("groups", "ice-times", "choices", "admin", { checkedBy: "store" }),
      ),
      ownField(
        f("postDay", "ice-times", "weekday", "admin", { days: SP_DAYS }),
      ),
      ownField(
        f("postHour", "ice-times", "integer", "admin", {
          min: SP_HOURS[0] ?? 6,
          max: SP_HOURS.at(-1) ?? 23,
        }),
      ),
    ],
  },
];
/** Fields edited on the web only: every other field has a Discord component, so parity covers it. */
export const WEB_ONLY: readonly string[] = ["messages"];
export const SECTION_REGISTRY = Object.fromEntries(
  SECTIONS.map((section) => [section.id, section]),
) as Record<SectionId, SectionDescriptor>;
/** The accepted range of an integer field, from its declaration. */
export function integerBounds(id: string): { min: number; max: number } {
  for (const section of SECTIONS)
    for (const field of section.fields)
      if (
        field.id === id &&
        field.kind === "integer" &&
        field.min !== undefined &&
        field.max !== undefined
      )
        return { min: field.min, max: field.max };
  throw new Error(`No range declared for ${id}`);
}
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

/** What a sharpener who is not a manager sees (settings design 4.1): Sharpening › Posts, with the channel and zone it posts by. */
const POSTS_VIEW = new Set([
  "announcementDaysBefore",
  "announcementChannelId",
  "timeZone",
]);
/** Whether a rank may see a field at all, whatever is switched on. */
const rankSees = (field: SectionField, access: Access) =>
  access.manager || (access.sharpener && POSTS_VIEW.has(field.id));
/**
 * The one rule of what a person sees in settings, for the web read, the Discord card and
 * `validateSection`: by rank, and, given the modules, only fields of modules that are on.
 */
export function viewableFields(
  access: Access,
  modules?: ModuleSource,
): { section: SectionId; field: SectionField }[] {
  return SECTIONS.flatMap((section) =>
    modules && sectionOff(section.owner, modules)
      ? []
      : section.fields
          .filter(
            (field) =>
              rankSees(field, access) &&
              !(modules && sectionOff(field.module, modules)),
          )
          .map((field) => ({ section: section.id, field })),
  );
}

/** The explicit server assignments this person may see, each once. A fallback or
 * a team's own channel is not another server setting. Ice times has a separate store. */
export function assigned(
  settings: Settings,
  access: Access,
  available: ModuleSource,
  ice?: unknown,
) {
  const roles = new Set<string>();
  const channels = new Set<string>();
  for (const { field } of viewableFields(access, available)) {
    if (!field.slot) continue;
    const value = field.path
      ? valueAt(settings, field.path)
      : valueAt(ice, field.id);
    const ids = field.kind === "channel" ? channels : roles;
    for (const id of Array.isArray(value) ? value : [value]) {
      if (typeof id === "string" && id) ids.add(id);
    }
  }
  return { roles: [...roles], channels: [...channels] };
}

export function assignments(...given: Parameters<typeof assigned>) {
  const { roles, channels } = assigned(...given);
  return { roles: roles.length, channels: channels.length };
}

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
  /** The section's own stored values (`SectionStore.read`), for a section that has a store. */
  own?: Record<string, unknown>;
  access: Access;
  modules: ModuleSource;
  guildId?: string;
  linkedRoles?: ReadonlyMap<string, string>;
};
export type SectionResult = {
  settings: Settings;
  /** The server's message defaults to save, when the save names them. */
  messages?: Record<string, unknown>;
  /** The values of the section's own store to save, keyed by section id. */
  own?: Partial<Record<SectionId, Record<string, unknown>>>;
};

const SNOWFLAKE = /^\d{17,20}$/;
/** An array of choices compares in any order. */
const canon = (field: SectionField, value: unknown) =>
  field.kind === "choices" && Array.isArray(value) ? [...value].sort() : value;
/**
 * A value of a section's own store, checked by its kind with the same refusals as a stored field:
 * the value to keep, or an error naming the field. Unset ("" or null) is kept as null.
 */
function checkOwn(field: SectionField, value: unknown): unknown {
  const bad = (message: string) => new InputError(message, field.id);
  if (field.optional && (value === "" || value === null)) return null;
  switch (field.kind) {
    case "channel":
      if (typeof value !== "string" || !SNOWFLAKE.test(value))
        throw bad(SLOT_CHANNEL_REFUSED);
      return value;
    case "role":
      if (typeof value !== "string" || !SNOWFLAKE.test(value))
        throw bad(SLOT_ROLE_REFUSED);
      return value;
    case "roles":
      if (
        !Array.isArray(value) ||
        !value.every((id) => typeof id === "string" && SNOWFLAKE.test(id))
      )
        throw bad(SLOT_ROLE_REFUSED);
      return value;
    case "choice":
      if (typeof value !== "string" || !field.choices?.includes(value))
        throw bad(SETTING_INVALID);
      return value;
    case "choices":
      if (
        !Array.isArray(value) ||
        new Set(value).size !== value.length ||
        !value.every(
          (item) =>
            typeof item === "string" &&
            (field.choices
              ? field.choices.includes(item)
              : field.checkedBy === "store"),
        )
      )
        throw bad(SETTING_INVALID);
      return value;
    case "weekday":
      if (typeof value !== "number" || !field.days?.includes(value))
        throw bad(SETTING_INVALID);
      return value;
    case "integer":
      if (
        typeof value !== "number" ||
        !Number.isInteger(value) ||
        (field.min !== undefined && value < field.min) ||
        (field.max !== undefined && value > field.max)
      )
        throw bad(SETTING_INVALID);
      return value;
    case "boolean":
      if (typeof value !== "boolean") throw bad(SETTING_INVALID);
      return value;
    case "text":
      if (typeof value !== "string") throw bad(SETTING_INVALID);
      return value;
    default:
      throw bad(SETTINGS_UNKNOWN);
  }
}

/**
 * The one check of a section save, for the web action and the Discord modal alike. A field the
 * person may not see is refused before its value is compared, so a refusal never tells a stored
 * value. A field is changed when it differs from `base`, the values the editor opened (or the
 * stored value without one); a changed field whose stored value has moved since is refused as
 * stale, so one editor never reverts another. Only a changed field needs its module on and its editor.
 */
export function validateSection(
  sectionId: unknown,
  values: unknown,
  previous: Settings,
  ctx: SectionContext,
  base?: Record<string, unknown>,
): SectionResult {
  if (!isSectionId(sectionId)) throw new InputError(SETTINGS_UNKNOWN);
  const section = SECTION_REGISTRY[sectionId];
  if (!values || typeof values !== "object" || Array.isArray(values))
    throw new InputError(SETTINGS_UNKNOWN);
  let input = structuredClone(previous) as unknown as Record<string, unknown>;
  let messages: Record<string, unknown> | undefined;
  const own: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    const field = section.fields.find((candidate) => candidate.id === key);
    if (!field) throw new InputError(SETTINGS_UNKNOWN, key);
    if (!rankSees(field, ctx.access))
      throw new InputError(EDITOR_REFUSED[field.editor], key);
    const inStore = !field.path && field.kind !== "messages";
    const stored =
      field.kind === "messages"
        ? undefined
        : inStore
          ? ctx.own?.[field.id]
          : valueAt(previous, field.path ?? field.id);
    const opened = base && Object.hasOwn(base, key) ? base[key] : stored;
    if (field.kind !== "messages") {
      if (same(canon(field, opened), canon(field, value))) continue;
      if (!same(canon(field, opened), canon(field, stored)))
        throw new InputError(SETTINGS_STALE, key);
    }
    const off =
      sectionOff(section.owner, ctx.modules) ??
      sectionOff(field.module, ctx.modules);
    if (off) throw new InputError(MODULE_OFF[off], key);
    if (!mayEdit(field.editor, ctx.access))
      throw new InputError(EDITOR_REFUSED[field.editor], key);
    if (field.kind === "messages") {
      if (!value || typeof value !== "object" || Array.isArray(value))
        throw new InputError(SETTINGS_UNKNOWN, key);
      checkGameSettings(value as Record<string, unknown>, true);
      messages = { ...messages, ...(value as Record<string, unknown>) };
      continue;
    }
    if (inStore) {
      const kept = checkOwn(field, value);
      if (field.column) messages = { ...messages, [field.column]: kept };
      else own[field.id] = kept;
      continue;
    }
    input = withValue(input, field.path ?? field.id, value);
  }
  const settings = validateSettings(
    input,
    ctx.guildId,
    ctx.linkedRoles,
    previous,
  );
  return {
    settings,
    ...(messages ? { messages } : {}),
    ...(Object.keys(own).length ? { own: { [sectionId]: own } } : {}),
  };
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
