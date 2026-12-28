import type { Core } from "./core/module";
import { SLOT_REGISTRY, type SlotId } from "./core/module-registry";
import {
  channelOf,
  forgetVerified,
  refusedChannels,
  resolveChannel,
  storedChannel,
} from "./core/slots";
import { DiscordError, discordRead, discordRequest } from "./discord";
import type { Env } from "./env";
import {
  ADMINISTRATOR,
  CREATE_PRIVATE_THREADS,
  INSTALL_PERMISSIONS,
  KNOWN_PERMISSIONS,
  MENTION_EVERYONE,
  PIN_MESSAGES,
  type RightsOn,
  rightsFor,
  SEND_IN_THREADS,
  SEND_MESSAGES,
  VIEW_CHANNEL,
} from "./install-permissions.ts";
import type { Actor } from "./settings";
import { FORUM, forumsKnown } from "./team/ticket/room";

export { INSTALL_PERMISSIONS };

export interface ChannelOverwrite {
  id: string;
  type: number;
  allow: string;
  deny: string;
}

/** The bot's install link; with a guild it re-authorises the bot in that server only. */
export function installUrl(
  applicationId: string,
  guildId?: string | null,
  permissions = INSTALL_PERMISSIONS,
) {
  const url = new URL("https://discord.com/oauth2/authorize");
  url.searchParams.set("client_id", applicationId);
  url.searchParams.set("scope", "bot applications.commands");
  url.searchParams.set("permissions", permissions.toString());
  if (guildId) {
    url.searchParams.set("guild_id", guildId);
    url.searchParams.set("disable_guild_select", "true");
  }
  return url.toString();
}

/** The role Discord made for the bot when it was added. */
const ownRole = (roles: GuildLists["roles"], applicationId: string) =>
  roles.find((role) => role.tags?.bot_id === applicationId);

/**
 * The address that asks Discord for what this server needs, for a manager of it. Adding again
 * replaces the role's rights, so it carries the install set, what is on and what the role holds
 * now, also a right to ring everyone that the server gave by hand: its roles ring because of it.
 * Null while the role cannot be read.
 */
export function allowUrl(
  applicationId: string,
  guildId: string,
  roles: GuildLists["roles"] | null,
  on: RightsOn,
) {
  const own = roles && ownRole(roles, applicationId);
  if (!own) return null;
  return installUrl(
    applicationId,
    guildId,
    INSTALL_PERMISSIONS |
      rightsFor(on) |
      (BigInt(own.permissions) & (KNOWN_PERMISSIONS | MENTION_EVERYONE)),
  );
}

/** What is on in a server that needs more than the install set, from what is stored. */
export function rightsOn(core: Core, teamIds: readonly string[]): RightsOn {
  const channel = (slotId: SlotId, teamId?: string) =>
    channelOf(resolveChannel(core, slotId, teamId)) ||
    storedChannel(core, slotId, teamId);
  const forums = forumsKnown(core.storage);
  return {
    pins: (
      ["sharpening.panel", "stick-puck.schedule", "stick-puck.dropIn"] as const
    ).some((slotId) => !!channelOf(resolveChannel(core, slotId))),
    captains: [undefined, ...teamIds].some(
      (teamId) => !!channelOf(resolveChannel(core, "team.captains", teamId)),
    ),
    forum: [
      channel("team.games"),
      ...teamIds.map((teamId) => channel("team.channel", teamId)),
    ].some((id) => !!id && forums.includes(id)),
  };
}

/**
 * The roles the bot cannot ring: not open to being mentioned, and the bot may not ring
 * everyone. It is never asked for that right.
 */
export function silentRoles(
  roles: GuildLists["roles"],
  guildId: string,
  applicationId: string,
) {
  const own = ownRole(roles, applicationId);
  const held = [guildId, own?.id];
  const granted = roles
    .filter((role) => held.includes(role.id))
    .reduce((all, role) => all | BigInt(role.permissions), 0n);
  if (granted & (MENTION_EVERYONE | ADMINISTRATOR)) return [];
  return roles.filter((role) => !role.mentionable).map((role) => role.id);
}

/** Who reads a channel, by roles: everyone, or the roles let in by name. */
export function channelReaders(
  guildId: string,
  roles: { id: string; permissions: string }[],
  overwrites: ChannelOverwrite[],
) {
  const everyone = canViewChannel(
    channelPermissions(guildId, "0", [], roles, overwrites),
  );
  return {
    everyone,
    roleIds: everyone
      ? []
      : overwrites
          .filter(
            (o) =>
              o.type === 0 &&
              o.id !== guildId &&
              (BigInt(o.allow) & VIEW_CHANNEL) === VIEW_CHANNEL,
          )
          .map((o) => o.id),
  };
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

/**
 * "unset": no channel serves the slot (a DM or no post). "missing": deleted, unreadable or in
 * another server. "cant-post": the bot lacks a permission the slot needs. "unknown": Discord
 * could not answer and nothing was known before; shown without a badge.
 */
export type SlotHealth = "ok" | "unset" | "missing" | "cant-post" | "unknown";

type ChannelInfo = {
  guild_id?: string;
  type: number;
  permission_overwrites?: ChannelOverwrite[];
};
type GuildRole = { id: string; permissions: string };
/** Text and announcement channels take posts and pins; private threads need a text channel. */
const slotTypes = (slotId: SlotId) =>
  SLOT_REGISTRY[slotId].needs === "thread"
    ? [0]
    : // A forum takes one post a game: only the two channels game posts go to.
      slotId === "team.channel" || slotId === "team.games"
      ? [0, 5, FORUM]
      : [0, 5];

/** Whether a channel Discord returned can serve the slot in this server. */
export const channelFits = (
  channel: Pick<ChannelInfo, "guild_id" | "type"> | null | undefined,
  guildId: string,
  slotId: SlotId,
) =>
  !!channel &&
  channel.guild_id === guildId &&
  slotTypes(slotId).includes(channel.type);

/** The one rule of a role chosen for a role slot: one of this server's roles that members can hold (not @everyone, not a bot's managed role). */
export const roleFits = (
  role: { id: string; managed?: boolean } | null | undefined,
  guildId: string,
) => !!role && role.id !== guildId && !role.managed;

type Choice = { id: string; name: string };
/** A server's channels and roles as Discord lists them. */
export type GuildLists = {
  channels: (ChannelInfo & Choice)[];
  roles: (GuildRole &
    Choice & {
      managed?: boolean;
      color?: number;
      mentionable?: boolean;
      tags?: { bot_id?: string };
    })[];
};
/** Null is a list Discord will not give just now. */
export type KnownLists = {
  [List in keyof GuildLists]: GuildLists[List] | null;
};

/** Reads one list from Discord. A page asks the server's Workshop (`guildLists`), which shares the read. */
export const readGuildList = async <List extends keyof GuildLists>(
  env: Pick<Env, "DISCORD_BOT_TOKEN">,
  guildId: string,
  list: List,
) =>
  (await discordRead<GuildLists[List]>(
    `/guilds/${guildId}/${list}`,
    env.DISCORD_BOT_TOKEN,
  )) ?? ([] as unknown as GuildLists[List]);

/** The channels this person can view and the roles a form may offer; null while Discord will not say. */
export function guildChoices(
  { channels, roles: guildRoles }: KnownLists,
  guildId: string,
  actor: Pick<Actor, "id" | "roles">,
  manager: boolean,
) {
  if (!channels || !guildRoles) return null;
  const choice = ({ id, name }: Choice) => ({ id, name });
  const offered = (...types: number[]) =>
    channels
      .filter(
        (channel) =>
          types.includes(channel.type) &&
          (manager ||
            canViewChannel(
              channelPermissions(
                guildId,
                actor.id,
                actor.roles,
                guildRoles,
                channel.permission_overwrites ?? [],
              ),
            )),
      )
      .map(choice);
  return {
    channels: offered(0, 5),
    /** Offered only where game posts go. */
    forums: offered(FORUM),
    roles: guildRoles.filter((role) => roleFits(role, guildId)).map(choice),
  };
}

/**
 * The one check of a channel chosen for a slot, wherever it is saved (web or Discord): it is in
 * this server and is a kind of channel the slot can use. A refusal reads `SLOT_CHANNEL_REFUSED`.
 * Whether the bot may post there is `slotHealth`'s Can't post, shown once it is saved.
 */
export async function validateSlotChannel(
  token: string,
  guildId: string,
  slotId: SlotId,
  channelId: string,
): Promise<boolean> {
  if (!/^\d{17,20}$/.test(channelId)) return false;
  try {
    const channel = await discordRequest<ChannelInfo>(
      "GET",
      `/channels/${channelId}`,
      undefined,
      token,
    );
    return channelFits(channel, guildId, slotId);
  } catch (error) {
    if (
      error instanceof DiscordError &&
      (error.status === 403 || error.status === 404)
    )
      return false;
    throw error;
  }
}

/**
 * The one check of a channel chosen for a post by someone who does not manage the server: they
 * can see it and write in it themselves. A caller that already read the channel passes it in.
 * A refusal reads `CHANNEL_MEMBER_REFUSED`.
 */
export async function memberMayPost(
  token: string,
  guildId: string,
  actor: Pick<Actor, "id" | "roles">,
  channelId: string,
  known?: Pick<ChannelInfo, "guild_id" | "permission_overwrites"> | null,
): Promise<boolean> {
  const get = <T>(path: string) =>
    discordRequest<T>("GET", path, undefined, token);
  try {
    const channel = known ?? (await get<ChannelInfo>(`/channels/${channelId}`));
    if (channel?.guild_id !== guildId) return false;
    const roles = await get<GuildRole[]>(`/guilds/${guildId}/roles`);
    return hasPostPermissions(
      channelPermissions(
        guildId,
        actor.id,
        actor.roles,
        roles ?? [],
        channel.permission_overwrites ?? [],
      ),
    );
  } catch (error) {
    if (
      error instanceof DiscordError &&
      (error.status === 403 || error.status === 404)
    )
      return false;
    throw error;
  }
}

/**
 * The one check of roles chosen for role slots: each is a role of this server that members can
 * hold (not @everyone, not a bot's managed role). A refusal reads `SLOT_ROLE_REFUSED`.
 */
export async function validateSlotRole(
  token: string,
  guildId: string,
  roleIds: readonly string[],
): Promise<boolean> {
  if (!roleIds.length) return true;
  try {
    const roles = await discordRequest<{ id: string; managed?: boolean }[]>(
      "GET",
      `/guilds/${guildId}/roles`,
      undefined,
      token,
    );
    return roleIds.every((id) =>
      roleFits(
        roles?.find((role) => role.id === id),
        guildId,
      ),
    );
  } catch (error) {
    if (
      error instanceof DiscordError &&
      (error.status === 403 || error.status === 404)
    )
      return false;
    throw error;
  }
}

/**
 * The Discord reads behind `slotHealth`, shared by every slot of one render: the bot's member
 * and the guild's roles once, and each channel once. A caller that already holds the guild's
 * roles passes them in.
 */
export type HealthReads = {
  roles?: GuildRole[];
  guild?: Promise<[{ roles: string[] } | null, GuildRole[] | null]>;
  channels: Map<string, Promise<ChannelInfo | null>>;
};
export const healthReads = (roles?: GuildRole[]): HealthReads => ({
  roles,
  channels: new Map(),
});

/** Reads the bot's permissions in a channel. A settings render can share its guild and channel reads. */
export async function botChannelPermissions(
  env: Pick<Env, "DISCORD_APPLICATION_ID" | "DISCORD_BOT_TOKEN">,
  guildId: string,
  channelId: string,
  reads: HealthReads = healthReads(),
) {
  const botId = env.DISCORD_APPLICATION_ID;
  const get = <T>(path: string) =>
    discordRequest<T>("GET", path, undefined, env.DISCORD_BOT_TOKEN);
  reads.guild ??= Promise.all([
    get<{ roles: string[] }>(`/guilds/${guildId}/members/${botId}`),
    reads.roles
      ? Promise.resolve(reads.roles)
      : get<GuildRole[]>(`/guilds/${guildId}/roles`),
  ]);
  let read = reads.channels.get(channelId);
  if (!read) {
    read = get<ChannelInfo>(`/channels/${channelId}`);
    reads.channels.set(channelId, read);
  }
  const [[member, roles], channel] = await Promise.all([reads.guild, read]);
  const granted =
    channel?.guild_id !== undefined && channel.guild_id !== guildId
      ? 0n
      : channelPermissions(
          guildId,
          botId,
          member?.roles ?? [],
          roles ?? [],
          channel?.permission_overwrites ?? [],
        );
  return { channel, granted };
}

/** The permissions a slot needs and the bot does not have, as Discord names them. */
export const lackingPermissions = (
  slotId: SlotId,
  granted: bigint,
  forum = false,
) =>
  (
    [
      [VIEW_CHANNEL, "View Channel"],
      ...(SLOT_REGISTRY[slotId].needs === "thread"
        ? ([
            [CREATE_PRIVATE_THREADS, "Create Private Threads"],
            [SEND_IN_THREADS, "Send Messages in Threads"],
          ] as const)
        : forum
          ? ([
              [SEND_MESSAGES, "Create Posts"],
              [SEND_IN_THREADS, "Send Messages in Threads"],
            ] as const)
          : ([[SEND_MESSAGES, "Send Messages"]] as const)),
      ...(SLOT_REGISTRY[slotId].needs === "pin"
        ? ([[PIN_MESSAGES, "Pin Messages"]] as const)
        : []),
    ] as const
  ).flatMap(([needed, name]) => ((granted & needed) === needed ? [] : [name]));

/**
 * What `slotHealth` last found for a slot, with no Discord call: the one derivation of a slot
 * that has no usable channel, and of the stored state for one that has. Anything that counts
 * slots (the server directory) reads here, never from its own rule.
 */
export function knownSlotHealth(
  core: Core,
  slotId: SlotId,
  teamId?: string,
): SlotHealth {
  if (!channelOf(resolveChannel(core, slotId, teamId))) {
    // A stored channel Discord refused to show the bot is not used, and reads as Can't post.
    const stored = storedChannel(core, slotId, teamId);
    return stored && stored in refusedChannels(core.storage)
      ? "cant-post"
      : "unset";
  }
  return (
    core.storage.kv.get<SlotHealth>(`slot-health:${slotId}:${teamId ?? ""}`) ??
    "unknown"
  );
}

/** A forum: start a post, and reply in it. */
export const hasForumPermissions = (granted: bigint) =>
  hasPostPermissions(granted) &&
  (granted & SEND_IN_THREADS) === SEND_IN_THREADS;

/**
 * The one answer to whether a slot works, for the effective channel it resolves to; Settings,
 * the Teams page and the Discord cards all ask here, passing one `healthReads` per render.
 * A rate limit or an outage answers the last known state, or "unknown"; it never throws.
 * Only the state is returned, never a channel's name.
 */
export async function slotHealth(
  core: Core,
  slotId: SlotId,
  teamId?: string,
  reads: HealthReads = healthReads(),
  /** Hears what the bot lacks in a channel it cannot post in. */
  lacks?: (permissions: string[]) => void,
): Promise<SlotHealth> {
  const channelId = channelOf(resolveChannel(core, slotId, teamId));
  if (!channelId) return knownSlotHealth(core, slotId, teamId);
  const env = core.env;
  const guildId =
    core.storage.kv.get<string>("guild-id") ?? core.league?.guildId;
  if (!env || !guildId)
    throw new Error("slotHealth needs the server and its bindings");
  const known = `slot-health:${slotId}:${teamId ?? ""}`;
  let state: SlotHealth;
  try {
    const { channel, granted } = await botChannelPermissions(
      env,
      guildId,
      channelId,
      reads,
    );
    if (channel?.guild_id !== undefined && channel.guild_id !== guildId) {
      forgetVerified(core.storage, channelId);
      state = "missing";
    } else {
      const needs = SLOT_REGISTRY[slotId].needs;
      const forum = channel?.type === FORUM;
      const allowed = forum
        ? hasForumPermissions
        : needs === "thread"
          ? hasThreadPermissions
          : needs === "pin"
            ? hasPanelPermissions
            : hasPostPermissions;
      state = !canViewChannel(granted)
        ? "missing"
        : allowed(granted)
          ? "ok"
          : "cant-post";
      if (state === "cant-post")
        lacks?.(lackingPermissions(slotId, granted, forum));
    }
  } catch (error) {
    if (
      !(error instanceof DiscordError) ||
      (error.status !== 403 && error.status !== 404)
    )
      return core.storage.kv.get<SlotHealth>(known) ?? "unknown";
    state = error.status === 403 ? "cant-post" : "missing";
  }
  core.storage.kv.put(known, state);
  return state;
}

/** What the dashboard's last step checks in Discord: who else reads each team's channel, which roles cannot be rung, and the address that asks for more. */
export function setupReach(
  applicationId: string,
  guildId: string,
  lists: GuildLists,
  places: { channelId: string | null }[],
  on: RightsOn,
) {
  const bots = new Set(
    lists.roles.filter((role) => role.managed).map((role) => role.id),
  );
  const reach: Record<string, { everyone: boolean; roleIds: string[] }> = {};
  for (const { channelId } of places) {
    const channel = lists.channels.find((found) => found.id === channelId);
    if (!channel) continue;
    const readers = channelReaders(
      guildId,
      lists.roles,
      channel.permission_overwrites ?? [],
    );
    reach[channel.id] = {
      everyone: readers.everyone,
      roleIds: readers.roleIds.filter((id) => !bots.has(id)),
    };
  }
  return {
    reach,
    silent: silentRoles(lists.roles, guildId, applicationId),
    allow: allowUrl(applicationId, guildId, lists.roles, on),
  };
}
