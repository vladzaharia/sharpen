import { SLOT_CHANNEL_INVALID } from "../copy";
import { InputError } from "../errors";
import type { Core } from "./module";
import {
  CHANNEL_SLOTS,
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

/**
 * kv: channel ids read from Discord and found in this server, by a slot save or by the scrub of
 * ids stored before saves were checked. A slot resolves only to these, so an id never checked
 * reads as unset (fail closed).
 */
const VERIFIED = "slot-verified";
/** kv: channel ids in use at the first wake after the deploy that the scrub has not read yet. */
const PENDING = "slot-pending";

type Storage = Core["storage"];
const isChannelId = (id: unknown): id is string =>
  typeof id === "string" && /^\d{17,20}$/.test(id);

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

/** A slot's own verified channel, or "": the reader the walk uses for each entry. */
function ownChannel(core: Core, teamId?: string) {
  const settings = core.storage.kv.get<Record<string, unknown>>("settings");
  const verified = verifiedChannels(core.storage);
  const column = (sql: string, ...bindings: string[]) =>
    channelRows(core.storage, sql, ...bindings)[0] ?? "";
  const own = (id: SlotId) => {
    const path = settingsPath(id);
    if (path) return at(settings, path);
    if (id === "stick-puck.schedule")
      return column("SELECT channel_id FROM sp_settings WHERE id = 1");
    if (id === "stick-puck.dropIn")
      return column(
        "SELECT drop_in_channel_id AS channel_id FROM sp_settings WHERE id = 1",
      );
    if (!teamId) return "";
    // A team channel counts once it is confirmed and has no conflict.
    return column(
      "SELECT channel_id FROM teams WHERE id = ? AND channel_confirmed_at IS NOT NULL AND channel_conflict IS NULL AND channel_id IS NOT NULL",
      teamId,
    );
  };
  return Object.assign(
    (id: SlotId) => {
      const channelId = own(id);
      return verified.has(channelId) ? channelId : "";
    },
    { stored: own },
  );
}

/** A slot's stored channel whether or not it is verified: only for what a person is told about it. */
export const storedChannel = (core: Core, slotId: SlotId, teamId?: string) =>
  ownChannel(core, teamId).stored(slotId);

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
  const modules = modulesOf(core.storage);
  return walkCandidates(
    slotId,
    ownChannel(core, teamId),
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

/**
 * A team's own channel by the resolver's reader, without its fallbacks: the Captains poster reads
 * only this entry. Game cards and results read `teamPostChannel`. It is read while Teams is off
 * too; delivery skips a module that is off.
 */
export const teamChannel = (core: Core, teamId: string) =>
  ownChannel(core, teamId)("team.channel");

/**
 * Where a team's game posts go: its own channel, else the server's Game posts, else Announcements
 * (the registry's chain for `team.channel`, walked as `resolveChannel` walks it). `via` says which entry
 * answered; none when nothing is set. The sender and the Teams page both read this.
 */
export function teamPostChannel(
  core: Core,
  teamId: string,
): { channelId: string; via: SlotId } | null {
  // The same walk as `resolveChannel`, with Teams counted on: the counts of what turning it on starts read this too.
  const found = walkSlot("team.channel", ownChannel(core, teamId), () => true);
  return "channelId" in found && found.via !== "invoked"
    ? { channelId: found.channelId, via: found.via }
    : null;
}

/** The channel ids a slot may resolve to. */
export const verifiedChannels = (storage: Storage) =>
  new Set(storage.kv.get<string[]>(VERIFIED) ?? []);

/** Rows of a module's table; none while that table is missing (its module failed to migrate). */
const channelRows = (storage: Storage, sql: string, ...bindings: string[]) => {
  try {
    return storage.sql
      .exec<{ channel_id: string | null }>(sql, ...bindings)
      .toArray()
      .map((row) => row.channel_id);
  } catch {
    return [];
  }
};

/** Every channel id a slot stores: the settings slots, each team's channel and Ice times'. */
export function storedChannels(storage: Storage): Set<string> {
  const settings = storage.kv.get<Record<string, unknown>>("settings");
  const ids = [
    ...CHANNEL_SLOTS.map((slot) => {
      const path = settingsPath(slot.id);
      return path ? at(settings, path) : "";
    }),
    ...channelRows(
      storage,
      "SELECT channel_id FROM teams WHERE channel_id IS NOT NULL",
    ),
    ...channelRows(
      storage,
      "SELECT channel_id FROM sp_settings WHERE channel_id IS NOT NULL",
    ),
    ...channelRows(
      storage,
      "SELECT drop_in_channel_id AS channel_id FROM sp_settings WHERE drop_in_channel_id IS NOT NULL",
    ),
  ];
  return new Set(ids.filter(isChannelId));
}

const REFUSED = "slot-refused";
/** Channels Discord answered 403 for, each with when: kept stored, never verified, read again after a day. */
export const refusedChannels = (storage: Storage) =>
  storage.kv.get<Record<string, number>>(REFUSED) ?? {};
export function markRefused(storage: Storage, channelId: string, at: number) {
  storage.kv.put(REFUSED, { ...refusedChannels(storage), [channelId]: at });
}
/** Forgets the refusals, one channel or all: the next check reads again at once. */
export function clearRefused(storage: Storage, channelId?: string) {
  const refused = refusedChannels(storage);
  if (channelId === undefined) storage.kv.delete(REFUSED);
  else if (delete refused[channelId]) storage.kv.put(REFUSED, refused);
}
/** Whether a channel was refused within the last day: it is not read again yet. */
export const REFUSED_RETRY_MS = 86_400_000;
export const refusedRecently = (
  storage: Storage,
  channelId: string,
  now = Date.now(),
) =>
  now - (refusedChannels(storage)[channelId] ?? -Infinity) < REFUSED_RETRY_MS;

/** The channels an older Worker left in use, that only the scrub resolves. */
export const pendingChannels = (storage: Storage) =>
  new Set(storage.kv.get<string[]>(PENDING) ?? []);

/**
 * Once, at the object's first wake after the deploy and before it handles anything: every
 * channel an active post (queued, or sent and still edited or pinned) or a slot uses becomes
 * pending, so replacing it in a slot does not release its posts before the scrub has read it.
 */
export function snapshotPending(storage: Storage) {
  if (storage.kv.get(PENDING) !== undefined) return;
  const posts = channelRows(
    storage,
    "SELECT DISTINCT channel_id FROM posts WHERE active = 1 AND channel_id IS NOT NULL",
  );
  storage.kv.put(PENDING, [
    ...new Set([...posts.filter(isChannelId), ...storedChannels(storage)]),
  ]);
}

/** The scrub has read a pending channel and verified or cleared it. */
export function resolvePending(storage: Storage, channelId: string) {
  const pending = pendingChannels(storage);
  if (pending.delete(channelId)) storage.kv.put(PENDING, [...pending]);
}

/** Channels stored or pending that were never verified: nothing is sent, edited or pinned there. */
export function heldChannels(storage: Storage): Set<string> {
  const verified = verifiedChannels(storage);
  return new Set(
    [...storedChannels(storage), ...pendingChannels(storage)].filter(
      (id) => !verified.has(id),
    ),
  );
}

/**
 * Records channels just read from Discord and found in this server. Call it inside the
 * transaction that stores them; ids no slot stores, none pending and no active post uses are
 * dropped.
 */
export function recordVerified(storage: Storage, ids: readonly unknown[]) {
  const fresh = [...new Set(ids.filter(isChannelId))];
  if (!fresh.length) return;
  const used = new Set([
    ...storedChannels(storage),
    ...pendingChannels(storage),
    ...channelRows(
      storage,
      "SELECT DISTINCT channel_id FROM posts WHERE active = 1 AND channel_id IS NOT NULL",
    ),
  ]);
  const kept = [...verifiedChannels(storage)].filter(
    (id) => used.has(id) && !fresh.includes(id),
  );
  storage.kv.put(VERIFIED, [...kept, ...fresh]);
  for (const id of fresh) clearRefused(storage, id);
}

/** A stored channel found in another server or gone: no slot resolves to it again. */
export function forgetVerified(storage: Storage, channelId: string) {
  const verified = verifiedChannels(storage);
  if (verified.delete(channelId)) storage.kv.put(VERIFIED, [...verified]);
}

/**
 * Unsets a channel wherever it is stored: the settings slots, a team's channel (with its
 * confirmation), Ice times' and a session's, and turns off every post queued or sent
 * there. Run it in one transaction.
 */
export function clearStoredChannel(storage: Storage, channelId: string) {
  let settings = storage.kv.get<Record<string, unknown>>("settings");
  if (settings) {
    for (const slot of CHANNEL_SLOTS) {
      const path = settingsPath(slot.id);
      if (path && at(settings, path) === channelId)
        settings = writeSlot(settings, slot.id, "");
    }
    storage.kv.put("settings", settings);
  }
  for (const sql of [
    "UPDATE teams SET channel_id = NULL, channel_confirmed_by = NULL, channel_confirmed_at = NULL, channel_conflict = NULL WHERE channel_id = ?",
    "UPDATE sp_settings SET channel_id = NULL WHERE channel_id = ?",
    "UPDATE sp_settings SET drop_in_channel_id = NULL WHERE drop_in_channel_id = ?",
    "UPDATE sessions SET config = json_set(config, '$.channelId', '') WHERE json_extract(config, '$.channelId') = ?",
    "UPDATE posts SET active = 0 WHERE channel_id = ? AND active = 1",
  ])
    try {
      storage.sql.exec(sql, channelId);
    } catch {
      // That module's table is missing: it stores nothing.
    }
  forgetVerified(storage, channelId);
  clearRefused(storage, channelId);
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
