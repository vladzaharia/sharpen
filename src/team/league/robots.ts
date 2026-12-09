/** robots.txt (RFC 9309), read by `LeagueFeed` (5.1 rule 2). */
export type RobotsRule = { allow: boolean; pattern: string };
export type RobotsRules = { rules: RobotsRule[]; crawlDelayMs?: number };

/** The product token the group is chosen by. */
export const ROBOTS_AGENT = "sharpenbot";

type Group = { agents: string[]; rules: RobotsRule[]; delay?: number };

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
    const line = raw.replace(/#.*$/, "").trim();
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
      if (value) current.rules.push({ allow: key === "allow", pattern: value });
    } else if (key === "crawl-delay") {
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds >= 0) current.delay = seconds;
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
  return {
    rules: chosen.flatMap((group) => group.rules),
    ...(delays.length ? { crawlDelayMs: Math.max(...delays) * 1000 } : {}),
  };
}

function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const body = normalizePath(anchored ? pattern.slice(0, -1) : pattern);
  const source = body
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${source}${anchored ? "$" : ""}`, "s").test(path);
}

/** Longest matching pattern wins; Allow wins a tie; no match allows. `path` is the path and query. */
export function allowed(robots: RobotsRules, path: string): boolean {
  const target = normalizePath(path);
  if (target === "/robots.txt") return true;
  let best: RobotsRule | undefined;
  for (const rule of robots.rules) {
    if (!matches(rule.pattern, target)) continue;
    if (
      !best ||
      rule.pattern.length > best.pattern.length ||
      (rule.pattern.length === best.pattern.length && rule.allow)
    )
      best = rule;
  }
  return best?.allow ?? true;
}
