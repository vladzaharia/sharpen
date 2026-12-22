/** A random number per session that every Sharpen page can read: a page keeps what it read only while the number stays the same. The server writes it and never reads it. */
export const MARKER_COOKIE = "sharpen_marker";
/** A page that finds no marker asks for one with this header. A link or an image on another site cannot send it. */
export const MARKER_HEADER = "X-Sharpen-Marker";
/** Random bytes in a marker, and the base64url characters they make. */
export const MARKER_BYTES = 16;
export const MARKER_LENGTH = 22;
