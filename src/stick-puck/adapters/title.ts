/** The longest title read: real ones are under 100 characters, and the patterns over titles stay quick at this length. */
export const TITLE_MAX = 300;

/** A rink system's title, cut and with its spaces collapsed, as each adapter first reads it. */
export const cleanTitle = (value: string): string =>
  value.slice(0, TITLE_MAX).replace(/\s+/g, " ").trim();
