import { SLOT_CHANNEL_INVALID } from "../copy";
import { InputError } from "../errors";
import type { Core } from "./module";
import {
  moduleOn,
  modulesOf,
  ROLE_REGISTRY,
  type RoleSlotId,
  SLOT_REGISTRY,
  type SlotId,
} from "./module-registry";

/** Where a post for a slot goes (settings design 3.1). */
export type Resolved =
  | { channelId: string; via: SlotId | "invoked" }
  | { dm: true }
  | { none: true };

type Stored = Record<string, unknown> | null | undefined;

/** kv: channel ids found in another server; no slot resolves to them. */
const FOREIGN = "slot-foreign";

/** A stored value at a dotted path; unset, whether `""`, null or absent, reads as `""`. */
const at = (settings: Stored, path: string): string => {
  let value: unknown = settings;
  for (const key of path.split("."))
    value =
      value && typeof value === "object"
        ? (value as Record<string, unknown>)[key]
        : undefined;
  return typeof value === "string" ? value : "";
};

const settingsPath = (slotId: SlotId) => {
  const stored = SLOT_REGISTRY[slotId].stored;
  return "settings" in stored ? stored.settings : null;
};

/**
 * The walk, free of storage: `read` gives a slot's own channel. The slot's own value, then each
 * fallback's own value in order, then its end: a DM, the channel the command ran in, or nothing.
 * A slot of a module that is off, and a team slot without a team, lists nothing.
 */
export function walkCandidates(
  slotId: SlotId,
  read: (slotId: SlotId) => string,
  on: (module: string) => boolean,
  invoked?: string,
): Resolved[] {
  const slot = SLOT_REGISTRY[slotId];
  if (slot.module !== "core" && !on(slot.module)) return [];
  const list: Resolved[] = [];
  for (const id of [slotId, ...slot.fallback]) {
    const owner = SLOT_REGISTRY[id].module;
    if (owner !== "core" && !on(owner)) continue;
    const channelId = read(id);
    if (channelId) list.push({ channelId, via: id });
  }
  if (slot.end === "dm") list.push({ dm: true });
  if (slot.end === "invoked" && invoked)
    list.push({ channelId: invoked, via: "invoked" });
  return list;
}

/** The first candidate of the walk, or none. */
export const walkSlot = (...args: Parameters<typeof walkCandidates>) =>
  walkCandidates(...args)[0] ?? ({ none: true } as const);

/**
 * Every place a slot's post may go, in order, each with its source: the slot's channel, its
 * fallbacks' channels, then a DM or the invoked channel. A sender tries the next on failure
 * (S05: thread, team channel, DM; S06: team channel, game posts, announcements).
 */
export function candidates(
  core: Core,
  slotId: SlotId,
  teamId?: string,
  invoked?: string,
): Resolved[] {
  const settings = core.storage.kv.get<Record<string, unknown>>("settings");
  const modules = modulesOf(core.storage);
  const foreign = new Set(core.storage.kv.get<string[]>(FOREIGN) ?? []);
  const column = (sql: string, ...bindings: string[]) =>
    core.storage.sql
      .exec<{ channel_id: string | null }>(sql, ...bindings)
      .toArray()[0]?.channel_id ?? "";
  const own = (id: SlotId) => {
    const path = settingsPath(id);
    if (path) return at(settings, path);
    if (id === "stick-puck.schedule")
      return column("SELECT channel_id FROM sp_settings WHERE id = 1");
    if (!teamId) return "";
    // A team channel counts once it is confirmed and has no conflict.
    return column(
      "SELECT channel_id FROM teams WHERE id = ? AND channel_confirmed_at IS NOT NULL AND channel_conflict IS NULL AND channel_id IS NOT NULL",
      teamId,
    );
  };
  return walkCandidates(
    slotId,
    (id) => {
      const channelId = own(id);
      return foreign.has(channelId) ? "" : channelId;
    },
    (module) => moduleOn(modules, module as never),
    invoked,
  );
}

/**
 * The one reader of a channel slot: every post path calls it, and no code reads a channel key
 * directly. `teamId` names the team for the team channel; `invoked` is the channel a command
 * ran in, for slots that end there.
 */
export const resolveChannel = (
  core: Core,
  slotId: SlotId,
  teamId?: string,
  invoked?: string,
): Resolved => candidates(core, slotId, teamId, invoked)[0] ?? { none: true };

/** Records a stored channel found in another server, so no slot posts to it again. */
export function markForeign(core: Core, channelId: string) {
  const foreign = core.storage.kv.get<string[]>(FOREIGN) ?? [];
  if (!foreign.includes(channelId))
    core.storage.kv.put(FOREIGN, [...foreign, channelId].slice(-50));
}

/** The channel id of a result, or "" when the post goes by DM or is skipped. */
export const channelOf = (resolved: Resolved) =>
  "channelId" in resolved ? resolved.channelId : "";

/** The channel sessions post to from the settings alone, for a card that shows it (no team or module state). */
export const sessionsChannel = (settings: Stored) =>
  channelOf(
    walkSlot(
      "sharpening.sessions",
      (id) => {
        const path = settingsPath(id);
        return path ? at(settings, path) : "";
      },
      () => true,
    ),
  );

/** The one check of a slot's stored value: a channel id, or `""` for unset (null and absent read the same). */
export function slotValue(slotId: SlotId, value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value !== "string" || !/^\d{17,20}$/.test(value))
    throw new InputError(
      SLOT_CHANNEL_INVALID,
      (settingsPath(slotId) ?? "channelId").split(".").pop(),
    );
  return value;
}

/** The settings with one settings-stored slot set to a checked value: the one write path for a slot. */
export function writeSlot<T extends Record<string, unknown>>(
  settings: T,
  slotId: SlotId,
  value: unknown,
): T {
  const path = settingsPath(slotId);
  if (!path) throw new Error(`${slotId} is not stored in the settings`);
  const keys = path.split(".");
  const next: Record<string, unknown> = { ...settings };
  let node = next;
  for (const key of keys.slice(0, -1)) {
    const child = node[key];
    node[key] = child && typeof child === "object" ? { ...child } : {};
    node = node[key] as Record<string, unknown>;
  }
  node[keys[keys.length - 1] as string] = slotValue(slotId, value);
  return next as T;
}

/** The roles a role slot maps to; none while unset or while its module is off. */
export function resolveRole(
  core: Core,
  slotId: RoleSlotId,
  teamId?: string,
): string[] {
  const slot = ROLE_REGISTRY[slotId];
  if (slot.module !== "core" && !moduleOn(modulesOf(core.storage), slot.module))
    return [];
  if ("table" in slot.stored)
    return teamId
      ? core.storage.sql
          .exec<{ role_id: string }>(
            "SELECT role_id FROM team_roles WHERE team_id = ? AND conflict IS NULL ORDER BY role_id",
            teamId,
          )
          .toArray()
          .map((row) => row.role_id)
      : [];
  const value =
    core.storage.kv.get<Record<string, unknown>>("settings")?.[
      slot.stored.settings
    ];
  const roles = Array.isArray(value) ? value : [value];
  return roles.filter(
    (role): role is string => typeof role === "string" && role !== "",
  );
}
