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

/** What the install link asks for: the panel, posts with thumbnails, galleries and drawn files, and the Captains thread. */
export const INSTALL_PERMISSIONS =
  VIEW_CHANNEL |
  SEND_MESSAGES |
  EMBED_LINKS |
  ATTACH_FILES |
  READ_MESSAGE_HISTORY |
  PIN_MESSAGES |
  CREATE_PRIVATE_THREADS |
  SEND_IN_THREADS;
