/**
 * Every word someone typed goes into a message through here: one line, with no
 * markup, mention or link left in it.
 */
export const escapeMarkdown = (value: string) =>
  value
    .replace(/\s*[\r\n]+\s*/g, " ")
    .replace(/[\\`*_~|<>[\]()#]/g, "\\$&")
    // A zero-width space: Discord reads no mention or address across it.
    .replace(/@|:(?=\/\/)|discord\.gg(?=\/)/gi, "$&\u200b");
/** Typed words that keep their lines, such as a note. */
export const escapeLines = (value: string) =>
  value.split(/\r?\n/).map(escapeMarkdown).join("\n");
