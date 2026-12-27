// The headings of a guide as its search reads them.
import { normalize } from "./find.mjs";

const words = (html) =>
  html
    .replace(/<(svg|figure|script)\b[\s\S]*?<\/\1>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(?:nbsp|#160);/g, " ")
    .replaceAll("&amp;", "&")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Each heading as [name, "#id", words]. The guide's other words stand with the first
 * heading that has them, in its name or in the text under it. What the guide says
 * before its first heading, or nowhere, leads to its top.
 */
export function headings(html, others = "") {
  const found = [
    ...html.matchAll(/<h([23])\b[^>]*\sid="([^"]+)"[^>]*>([\s\S]*?)<\/h\1>/g),
  ];
  const parts = found.map((match, at) => ({
    name: words(match[3]),
    at: `#${match[2]}`,
    text: ` ${normalize(words(html.slice(match.index, found[at + 1]?.index)))}`,
    words: [],
  }));
  const lead = ` ${normalize(words(html.slice(0, found[0]?.index)))}`;
  for (const other of new Set(
    others
      .split(",")
      .map((word) => word.trim())
      .filter(Boolean),
  )) {
    const said = ` ${normalize(other)}`;
    const parted = said.trim().split(" ");
    const named = (name) =>
      parted.every((word) => ` ${normalize(name)}`.includes(` ${word}`));
    const part =
      parts.find(({ name }) => named(name)) ??
      (lead.includes(said)
        ? undefined
        : parts.find(({ text }) => text.includes(said)));
    part?.words.push(other);
  }
  return parts.map((part) => [part.name, part.at, part.words.join(", ")]);
}
