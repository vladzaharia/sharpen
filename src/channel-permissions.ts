import type { Core } from "./core/module";
import { SLOT_REGISTRY, type SlotId } from "./core/module-registry";
import { channelOf, resolveChannel } from "./core/slots";
import { DiscordError, discordRequest } from "./discord";

export interface ChannelOverwrite {
  id: string;
  type: number;
  allow: string;
  deny: string;
}

const ADMINISTRATOR = 1n << 3n;
const VIEW_CHANNEL = 1n << 10n;
const SEND_MESSAGES = 1n << 11n;
const EMBED_LINKS = 1n << 14n;
const PIN_MESSAGES = 1n << 51n;
const CREATE_PRIVATE_THREADS = 1n << 36n;
const SEND_IN_THREADS = 1n << 38n;

/** What the install link asks for: the panel, posts with thumbnails and galleries, and the Captains thread. */
export const INSTALL_PERMISSIONS =
  VIEW_CHANNEL |
  SEND_MESSAGES |
  EMBED_LINKS |
  PIN_MESSAGES |
  CREATE_PRIVATE_THREADS |
  SEND_IN_THREADS;

/** The bot's install link; with a guild it re-authorises the bot in that server only. */
export function installUrl(applicationId: string, guildId?: string | null) {
  const url = new URL("https://discord.com/oauth2/authorize");
  url.searchParams.set("client_id", applicationId);
  url.searchParams.set("scope", "bot applications.commands");
  url.searchParams.set("permissions", INSTALL_PERMISSIONS.toString());
  if (guildId) {
    url.searchParams.set("guild_id", guildId);
    url.searchParams.set("disable_guild_select", "true");
  }
  return url.toString();
}

export function channelPermissions(
  guildId: string,
  memberId: string,
  memberRoles: string[],
  roles: { id: string; permissions: string }[],
  overwrites: ChannelOverwrite[],
): bigint {
  let permissions = 0n;
  for (const role of roles)
    if (role.id === guildId || memberRoles.includes(role.id))
      permissions |= BigInt(role.permissions);
  if (permissions & ADMINISTRATOR) return ~0n;
  const apply = (entries: ChannelOverwrite[]) => {
    permissions &= ~entries.reduce((all, o) => all | BigInt(o.deny), 0n);
    permissions |= entries.reduce((all, o) => all | BigInt(o.allow), 0n);
  };
  apply(overwrites.filter((o) => o.type === 0 && o.id === guildId));
  apply(overwrites.filter((o) => o.type === 0 && memberRoles.includes(o.id)));
  apply(overwrites.filter((o) => o.type === 1 && o.id === memberId));
  return permissions;
}

export const canViewChannel = (permissions: bigint) =>
  (permissions & VIEW_CHANNEL) === VIEW_CHANNEL;

export function hasPanelPermissions(permissions: bigint) {
  const needed = VIEW_CHANNEL | SEND_MESSAGES | PIN_MESSAGES;
  return (permissions & needed) === needed;
}

export function hasPostPermissions(permissions: bigint) {
  const needed = VIEW_CHANNEL | SEND_MESSAGES;
  return (permissions & needed) === needed;
}

/**
 * What the Captains thread needs: a private thread and messages inside it. The bot creates the
 * thread, and a private thread's creator may add and remove its members (Discord's rule), so
 * Manage Threads is not needed.
 */
export function hasThreadPermissions(permissions: bigint) {
  const needed = VIEW_CHANNEL | CREATE_PRIVATE_THREADS | SEND_IN_THREADS;
  return (permissions & needed) === needed;
}

/** "unset": no channel serves the slot (a DM or no post). "missing": deleted or unreadable. "cant-post": the bot lacks a permission the slot needs. */
export type SlotHealth = "ok" | "unset" | "missing" | "cant-post";

/**
 * The one answer to whether a slot works, for the effective channel it resolves to; Settings,
 * the Teams page and the Discord cards all ask here.
 */
export async function slotHealth(
  core: Core,
  slotId: SlotId,
  teamId?: string,
): Promise<SlotHealth> {
  const channelId = channelOf(resolveChannel(core, slotId, teamId));
  if (!channelId) return "unset";
  const env = core.env;
  const guildId =
    core.storage.kv.get<string>("guild-id") ?? core.league?.guildId;
  if (!env || !guildId) return "unset";
  const botId = env.DISCORD_APPLICATION_ID;
  const token = env.DISCORD_BOT_TOKEN;
  let granted: bigint;
  try {
    const [member, roles, channel] = await Promise.all([
      discordRequest<{ roles: string[] }>(
        "GET",
        `/guilds/${guildId}/members/${botId}`,
        undefined,
        token,
      ),
      discordRequest<{ id: string; permissions: string }[]>(
        "GET",
        `/guilds/${guildId}/roles`,
        undefined,
        token,
      ),
      discordRequest<{ permission_overwrites?: ChannelOverwrite[] }>(
        "GET",
        `/channels/${channelId}`,
        undefined,
        token,
      ),
    ]);
    granted = channelPermissions(
      guildId,
      botId,
      member?.roles ?? [],
      roles ?? [],
      channel?.permission_overwrites ?? [],
    );
  } catch (error) {
    if (
      error instanceof DiscordError &&
      (error.status === 403 || error.status === 404)
    )
      return "missing";
    throw error;
  }
  if (!canViewChannel(granted)) return "missing";
  const needs = SLOT_REGISTRY[slotId].needs;
  const allowed =
    needs === "thread"
      ? hasThreadPermissions
      : needs === "pin"
        ? hasPanelPermissions
        : hasPostPermissions;
  return allowed(granted) ? "ok" : "cant-post";
}
