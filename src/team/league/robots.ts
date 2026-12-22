/** robots.txt (RFC 9309), read by `LeagueFeed` (5.1 rule 2). */
export type RobotsRule = {
  allow: boolean;
  pattern: string;
  /** The precedence of a rule that stands for a longer one; `pattern.length` when absent. */
  weight?: number;
};
export type RobotsRules = { rules: RobotsRule[]; crawlDelayMs?: number };

/** The product token the group is chosen by. */
export const ROBOTS_AGENT = "sharpenbot";

/** Longer than any rule a real site writes; bounds the work one rule costs. */
const MAX_RULE_CHARS = 512;
/** Real rules use one or two; bounds the searches one rule costs. */
const MAX_WILDCARDS = 8;
/** Far above a real file; bounds the work one address costs. */
const MAX_RULES = 1000;
/** A longer wait than an hour would stop a source for days at a time. */
const MAX_CRAWL_DELAY_S = 3600;

type Group = {
  agents: string[];
  rules: RobotsRule[];
  delay?: number;
  /** A Disallow past `MAX_RULES` was left unread. */
  over?: boolean;
};

/** Percent-decodes what can be decoded, so `/%68lm/` and `/hlm/` compare equal; lower case, because the league's server ignores case. */
export function normalizePath(path: string): string {
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    decoded = path.replace(/%([0-9a-f]{2})/gi, (match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return code < 0x80 ? String.fromCharCode(code) : match;
    });
  }
  return decoded.toLowerCase();
}

/** The group naming the agent when one exists (all such groups merged), else every `User-agent: *` group; no group allows everything. */
export function parseRobots(text: string, agent = ROBOTS_AGENT): RobotsRules {
  const groups: Group[] = [];
  let current: Group | undefined;
  let lastWasAgent = false;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const hash = raw.indexOf("#");
    const line = (hash < 0 ? raw : raw.slice(0, hash)).trim();
    const colon = line.indexOf(":");
    if (colon < 1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === "allow" || key === "disallow") {
      if (!value) continue;
      if (current.rules.length < MAX_RULES)
        current.rules.push({ allow: key === "allow", pattern: value });
      else if (key === "disallow") current.over = true;
    } else if (key === "crawl-delay") {
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds >= 0)
        current.delay = Math.min(seconds, MAX_CRAWL_DELAY_S);
    }
  }
  const token = agent.toLowerCase();
  const named = groups.filter((group) =>
    group.agents.some((name) => name.split("/")[0]?.trim() === token),
  );
  const chosen = named.length
    ? named
    : groups.filter((group) => group.agents.includes("*"));
  const delays = chosen
    .map((group) => group.delay)
    .filter((delay): delay is number => delay !== undefined);
  const all = chosen.flatMap((group) => group.rules);
  const rules = all.slice(0, MAX_RULES).flatMap(bounded);
  // What was left unread might forbid anything.
  if (
    chosen.some((group) => group.over) ||
    all.slice(MAX_RULES).some((rule) => !rule.allow)
  )
    rules.push({ allow: false, pattern: "/", weight: Number.MAX_SAFE_INTEGER });
  return {
    rules,
    ...(delays.length
      ? { crawlDelayMs: delays.reduce((a, b) => Math.max(a, b)) * 1000 }
      : {}),
  };
}

/** The literal parts of a pattern between its wildcards. */
function split(pattern: string) {
  const anchored = pattern.endsWith("$");
  const body = normalizePath(anchored ? pattern.slice(0, -1) : pattern);
  return { anchored, parts: body.replace(/\*+/g, "*").split("*") };
}

/** A rule past the limits is never matched in full: an Allow is dropped, and a Disallow forbids its whole literal start. */
function bounded(rule: RobotsRule): RobotsRule[] {
  if (
    rule.pattern.length <= MAX_RULE_CHARS &&
    split(rule.pattern).parts.length <= MAX_WILDCARDS + 1
  )
    return [rule];
  if (rule.allow) return [];
  const start = rule.pattern.split(/[*%$]/, 1)[0] ?? "";
  return [
    {
      allow: false,
      pattern: start.slice(0, MAX_RULE_CHARS),
      weight: rule.pattern.length,
    },
  ];
}

/** One pass over the path: each part is taken at its first place after the one before it. */
function matches(pattern: string, path: string): boolean {
  const { anchored, parts } = split(pattern);
  const first = parts[0] ?? "";
  if (!path.startsWith(first)) return false;
  let at = first.length;
  if (parts.length === 1) return !anchored || at === path.length;
  const last = anchored ? (parts.pop() ?? "") : "";
  for (const part of parts.slice(1)) {
    const found = path.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return !anchored || (path.length - last.length >= at && path.endsWith(last));
}

const weightOf = (rule: RobotsRule) => rule.weight ?? rule.pattern.length;

/** Longest matching pattern wins; Allow wins a tie; no match allows. `path` is the path and query. */
export function allowed(robots: RobotsRules, path: string): boolean {
  const target = normalizePath(path);
  if (target === "/robots.txt") return true;
  let best: RobotsRule | undefined;
  for (const rule of robots.rules) {
    if (!matches(rule.pattern, target)) continue;
    if (
      !best ||
      weightOf(rule) > weightOf(best) ||
      (weightOf(rule) === weightOf(best) && rule.allow)
    )
      best = rule;
  }
  return best?.allow ?? true;
}
