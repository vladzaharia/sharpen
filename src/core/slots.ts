import type { Core } from "./module";
import {
  moduleOn,
  modulesOf,
  SLOT_REGISTRY,
  type SlotId,
} from "./module-registry";

/** Where a post for a slot goes (settings design 3.1). */
export type Resolved =
  | { channelId: string; via: SlotId | "invoked" }
  | { dm: true }
  | { none: true };

type Stored = Record<string, unknown> | null | undefined;

const at = (settings: Stored, path: string): string => {
  let value: unknown = settings;
  for (const key of path.split("."))
    value =
      value && typeof value === "object"
        ? (value as Record<string, unknown>)[key]
        : undefined;
  return typeof value === "string" ? value : "";
};

/**
 * The walk, free of storage: `read` gives a slot's own channel. The slot's own value, then each
 * fallback's own value in order, then its end: a DM, the channel the command ran in, or none.
 * A slot of a module that is off, and a team slot without a team, never answers.
 */
export function walkSlot(
  slotId: SlotId,
  read: (slotId: SlotId) => string,
  on: (module: string) => boolean,
  invoked?: string,
): Resolved {
  const slot = SLOT_REGISTRY[slotId];
  if (slot.module !== "core" && !on(slot.module)) return { none: true };
  for (const id of [slotId, ...slot.fallback]) {
    const owner = SLOT_REGISTRY[id].module;
    if (owner !== "core" && !on(owner)) continue;
    const channelId = read(id);
    if (channelId) return { channelId, via: id };
  }
  if (slot.end === "dm") return { dm: true };
  if (slot.end === "invoked" && invoked)
    return { channelId: invoked, via: "invoked" };
  return { none: true };
}

/**
 * The one reader of a channel slot: every post path calls it, and no code reads a channel key
 * directly. `teamId` names the team for the team channel; `invoked` is the channel a command
 * ran in, for slots that end there.
 */
export function resolveChannel(
  core: Core,
  slotId: SlotId,
  teamId?: string,
  invoked?: string,
): Resolved {
  const settings = core.storage.kv.get<Record<string, unknown>>("settings");
  const modules = modulesOf(core.storage);
  const read = (id: SlotId) => {
    if (id !== "team.channel") return at(settings, SLOT_REGISTRY[id].stored);
    if (!teamId) return "";
    // A team channel counts once it is confirmed and has no conflict.
    return (
      core.storage.sql
        .exec<{ channel_id: string }>(
          "SELECT channel_id FROM teams WHERE id = ? AND channel_confirmed_at IS NOT NULL AND channel_conflict IS NULL AND channel_id IS NOT NULL",
          teamId,
        )
        .toArray()[0]?.channel_id ?? ""
    );
  };
  return walkSlot(
    slotId,
    read,
    (module) => moduleOn(modules, module as never),
    invoked,
  );
}

/** The channel id of a result, or "" when the post goes by DM or is skipped. */
export const channelOf = (resolved: Resolved) =>
  "channelId" in resolved ? resolved.channelId : "";

/** The channel sessions post to from the settings alone, for a card that shows it (no team or module state). */
export const sessionsChannel = (settings: Stored) =>
  channelOf(
    walkSlot(
      "sharpening.sessions",
      (id) => at(settings, SLOT_REGISTRY[id].stored),
      () => true,
    ),
  );
