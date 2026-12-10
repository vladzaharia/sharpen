import type { Pack, SessionGroup, SessionKind } from "./types";

export type Classified = { group?: SessionGroup; name?: string };

/** A drop-in whose name reduces to one of these is the plain drop-in (its name only labels it). */
const PLAIN_NAMES = new Set([
  "",
  "weekend",
  "lunch hockey",
  "novice",
  "beginner",
]);
export const NAME_MAX = 40;

/** Normalised display name of a drop-in, "" for the plain unnamed one. */
export function dropInName(raw: string): string {
  const stripped = raw
    .replace(/^(skater|goalie)\s*-\s*/i, "")
    .replace(/\b(skater|goalie)\b/gi, "")
    .replace(/\(\s*invite[- ]only\s*\)|invite[- ]only/gi, "")
    .replace(
      /\s+-\s+(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?\s+\d{1,2}(:\d{2})?\s*[ap]m?$/i,
      "",
    )
    .replace(/\bdrop[- ]?in\b/gi, "")
    .replace(/\(\s*18\s*\+\s*\)|\b18\s*\+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^adult\b/i, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-|·/]+|[\s\-|·/]+$/g, "");
  let start = true;
  const cased = stripped
    .split(" ")
    .map((word) => {
      const keep = start || /.[A-Z]/.test(word);
      start = word === "/";
      return keep ? word : word.toLowerCase();
    })
    .join(" ");
  if (cased.length <= NAME_MAX) return cased;
  const cut = cased.slice(0, NAME_MAX + 1);
  const space = cut.lastIndexOf(" ");
  return (space > 0 ? cut.slice(0, space) : cut.slice(0, NAME_MAX)).trim();
}

/** The key of a named drop-in's switch: its name lower-cased, trimmed, with single inner spaces. */
export const nameKey = (name: string): string =>
  Array.from(name.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim())
    .slice(0, NAME_MAX)
    .join("")
    .trim();

/** null: never posted by the pack (sub-goalie sign-up, non-hockey "drop-in" skating). */
export function classify(
  pack: Pack,
  kind: SessionKind,
  title: string,
  flags?: { inviteOnly?: boolean },
): Classified | null {
  if (pack.never[kind].some((re) => re.test(title))) return null;
  const name = kind === "drop-in" ? dropInName(title) : "";
  const named = name ? { name } : {};
  for (const rule of pack.rules)
    if (rule.kind === kind && rule.test(title, flags))
      return { group: rule.group, ...named };
  if (kind === "stick-puck") return {};
  // "weekend" has no name of its own: it is the plain drop-in.
  if (name.toLowerCase() === "weekend") return {};
  return PLAIN_NAMES.has(name.toLowerCase()) ? named : { group: "named", name };
}
