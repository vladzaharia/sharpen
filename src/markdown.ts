/**
 * A typed name (a person, team, session or rink): one line, with no markup,
 * mention or link left in it.
 */
export const escapeMarkdown = (value: string) =>
  value
    .replace(/\s*[\r\n]+\s*/g, " ")
    .replace(/[\\`*_~|<>[\]()#]/g, "\\$&")
    // A zero-width space: Discord reads no mention or address across it.
    .replace(/@|:(?=\/\/)|discord\.gg(?=\/)/gi, "$&\u200b");
// A plain address, with any brackets it opens itself.
const ADDRESS = /(https:\/\/(?:[^\s<>()[\]`|]|\([^\s<>()[\]`|]*\))+)/;
/** One line of a text: the odd parts of the split are addresses. */
const textLine = (line: string) =>
  line
    .split(ADDRESS)
    .map((part, index) => {
      const address = part.replace(/[.,:;"'!?*_~]+$/, "");
      // An address that was cut short would open somewhere else.
      return index % 2 && !address.endsWith("…")
        ? `<${address}>${escapeMarkdown(part.slice(address.length))}`
        : escapeMarkdown(part);
    })
    .join("");
/**
 * A typed text (an announcement, description, note or answer): it keeps its
 * lines and its plain https addresses, and nothing else in it acts.
 */
export const escapeText = (value: string) =>
  value.split(/\r?\n/).map(textLine).join("\n");
