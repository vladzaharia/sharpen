// Imports nothing, so the registration script can read it outside the Worker.
export const ADMINISTRATOR = 1n << 3n;
export const VIEW_CHANNEL = 1n << 10n;
export const SEND_MESSAGES = 1n << 11n;
export const EMBED_LINKS = 1n << 14n;
export const ATTACH_FILES = 1n << 15n;
export const READ_MESSAGE_HISTORY = 1n << 16n;
export const PIN_MESSAGES = 1n << 51n;
export const CREATE_PRIVATE_THREADS = 1n << 36n;
export const SEND_IN_THREADS = 1n << 38n;
/** Never asked for; a server may have given it. */
export const MENTION_EVERYONE = 1n << 17n;

/** What the install link asks for: posts with thumbnails, galleries and drawn files. */
export const INSTALL_PERMISSIONS =
  VIEW_CHANNEL |
  SEND_MESSAGES |
  EMBED_LINKS |
  ATTACH_FILES |
  READ_MESSAGE_HISTORY;

/**
 * Every right an address may ask for. Never Administrator. The right to ring everyone is carried only
 * where the role already holds it.
 */
export const KNOWN_PERMISSIONS =
  INSTALL_PERMISSIONS | PIN_MESSAGES | CREATE_PRIVATE_THREADS | SEND_IN_THREADS;

/** What a server has on that needs more than the install set. */
export type RightsOn = {
  /** A post that is pinned: the panel, a week of ice times. */
  pins: boolean;
  captains: boolean;
  forum: boolean;
};

export const rightsFor = (on: RightsOn) =>
  (on.pins ? PIN_MESSAGES : 0n) |
  (on.captains ? CREATE_PRIVATE_THREADS | SEND_IN_THREADS : 0n) |
  (on.forum ? SEND_IN_THREADS : 0n);
