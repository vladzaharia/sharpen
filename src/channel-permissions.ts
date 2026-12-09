export interface ChannelOverwrite {
  id: string;
  type: number;
  allow: string;
  deny: string;
}

const ADMINISTRATOR = 1n << 3n;
const VIEW_CHANNEL = 1n << 10n;
const SEND_MESSAGES = 1n << 11n;
const PIN_MESSAGES = 1n << 51n;
const CREATE_PRIVATE_THREADS = 1n << 36n;
const SEND_IN_THREADS = 1n << 38n;

/** What the install link asks for: the panel, posts, and the Captains thread. */
export const INSTALL_PERMISSIONS =
  VIEW_CHANNEL |
  SEND_MESSAGES |
  PIN_MESSAGES |
  CREATE_PRIVATE_THREADS |
  SEND_IN_THREADS;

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
