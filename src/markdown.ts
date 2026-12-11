/** Escapes the characters Discord reads as markdown. */
export const escapeMarkdown = (value: string) =>
  value.replace(/[\\`*_~|<>[\]()#]/g, "\\$&");
