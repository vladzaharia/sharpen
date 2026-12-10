/** A drop-in some systems publish as two entries: one for skaters, one for goalies. */
export type Role = "skater" | "goalie";

/** Words that mark a role, and words stripped to find the title the two entries share. */
export type RoleWords = { goalie: RegExp; skater: RegExp; strip: RegExp };

/** Skater and goalie as whole words, and a leading "Skater - " as a prefix. */
export const DAYSMART_ROLES: RoleWords = {
  goalie: /\bgoalie\b/i,
  skater: /\bskater\b/i,
  strip: /^(skater|goalie)\s*-\s*|\b(skater|goalie)\b/gi,
};

/** DaySmart titles where goalies are plural, as in "Shinny Goalies". */
export const DAYSMART_PLURAL_ROLES: RoleWords = {
  goalie: /\bgoalies?\b/i,
  skater: /\bskaters?\b/i,
  strip: /^(skaters?|goalies?)\s*-\s*|\b(skaters?|goalies?)\b/gi,
};

/** City registration titles: player(s), goalie(s), "(Players Only)", "Goalie Registration", "Goalie-no charge", "- Goalie". */
export const REGISTRATION_ROLES: RoleWords = {
  goalie: /\bgoalies?\b/i,
  skater: /\b(skaters?|players?)\b/i,
  strip:
    /\(\s*(skaters?|players?|goalies?)(\s+only)?\s*\)|^\s*(skaters?|players?|goalies?)\s*-\s*|\b(skater|player|goalie)s?\s+registration\b|\bgoalies?\s*-\s*no\s+charge\b|(\s*-\s*)?\b(skaters?|players?|goalies?)\b/gi,
};

/** The role a title names, the first one it names; none when it names neither. */
export function roleOf(title: string, words: RoleWords): Role | undefined {
  const goalie = title.search(words.goalie);
  const skater = title.search(words.skater);
  if (goalie < 0 && skater < 0) return undefined;
  if (skater < 0) return "goalie";
  if (goalie < 0) return "skater";
  return goalie < skater ? "goalie" : "skater";
}

/** The title without its role words: spaces collapsed, lower case. */
export const baseTitle = (title: string, words: RoleWords): string =>
  title.replace(words.strip, " ").replace(/\s+/g, " ").trim().toLowerCase();

/** One entry per skater entry, with the first goalie entry of the same pair key. A goalie entry with no skater twin is dropped; an entry naming no role counts as a skater entry. */
export function pairRoles<T>(
  entries: { pair: string; role: Role | undefined; item: T }[],
): { skater: T; goalie?: T }[] {
  const goalies = new Map<string, T>();
  for (const e of entries)
    if (e.role === "goalie" && !goalies.has(e.pair))
      goalies.set(e.pair, e.item);
  const pairs: { skater: T; goalie?: T }[] = [];
  for (const e of entries) {
    if (e.role === "goalie") continue;
    const goalie = goalies.get(e.pair);
    pairs.push(
      goalie === undefined ? { skater: e.item } : { skater: e.item, goalie },
    );
  }
  return pairs;
}
