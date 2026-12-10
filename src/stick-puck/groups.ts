import type { SessionGroup, SessionKind } from "./types";

export type Classified = { group?: SessionGroup; name?: string };

const NEVER = [
  /sub\s*goalie/i,
  /\bdbhl\b/i,
  /\b(freestyle|aspire|ice dance|figure|learn to skate|lts)\b/i,
];
const INVITE_ONLY = /invite[- ]only/i;
const FEMALE = /\b(female|women(['’]?s)?|girls?|ladies)\b/i;
const YOUTH =
  /\b(youth|ltp|famil(y|ies)|sjha|kids?)\b|\b\d{1,2}\s*(and|&)\s*under\b|\bu\d{1,2}\b|\b\d{1,2}u\b|\bunder\s*\d{1,2}\b/i;
const AGE_PLUS = /\b(\d{2})\s*\+/g;
const AGE_OVER = /\b\d{2}\s*(and|&)\s*(over|older|up)\b/i;
const SKILLS = /\bskills?\b/i;
/** A drop-in whose name reduces to one of these is the plain drop-in (its name only labels it). */
const PLAIN_NAMES = new Set([
  "",
  "weekend",
  "lunch hockey",
  "novice",
  "beginner",
]);
export const NAME_MAX = 40;

const older = (title: string) =>
  [...title.matchAll(AGE_PLUS)].some((m) => m[1] !== "18") ||
  AGE_OVER.test(title);

/** Table-driven, first rule wins. An age-limited invite-only drop-in is "45 and over"; other invite-only wins over the rest. */
const RULES: {
  kinds: readonly SessionKind[];
  group: (kind: SessionKind) => SessionGroup;
  test: (title: string, flags?: { inviteOnly?: boolean }) => boolean;
}[] = [
  {
    kinds: ["drop-in"],
    group: () => "45-plus",
    test: (title, flags) =>
      (INVITE_ONLY.test(title) || !!flags?.inviteOnly) && older(title),
  },
  {
    kinds: ["drop-in"],
    group: () => "invite-only",
    test: (title, flags) => INVITE_ONLY.test(title) || !!flags?.inviteOnly,
  },
  {
    kinds: ["stick-puck", "drop-in"],
    group: () => "female",
    test: (t) => FEMALE.test(t),
  },
  {
    kinds: ["stick-puck", "drop-in"],
    group: (kind) => (kind === "drop-in" ? "youth" : "youth-family"),
    test: (t) => YOUTH.test(t),
  },
  { kinds: ["drop-in"], group: () => "45-plus", test: older },
  { kinds: ["drop-in"], group: () => "skills", test: (t) => SKILLS.test(t) },
];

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

/** null: never posted (sub-goalie sign-up, DBHL, non-hockey "drop-in" skating). */
export function classify(
  kind: SessionKind,
  title: string,
  flags?: { inviteOnly?: boolean },
): Classified | null {
  // Stick and Puck keeps every title it kept before groups existed.
  if (kind === "drop-in" && NEVER.some((re) => re.test(title))) return null;
  const name = kind === "drop-in" ? dropInName(title) : "";
  const named = name ? { name } : {};
  for (const rule of RULES)
    if (rule.kinds.includes(kind) && rule.test(title, flags))
      return { group: rule.group(kind), ...named };
  if (kind === "stick-puck") return {};
  // "weekend" has no name of its own: it is the plain drop-in.
  if (name.toLowerCase() === "weekend") return {};
  return PLAIN_NAMES.has(name.toLowerCase()) ? named : { group: "named", name };
}
