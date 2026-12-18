import { TEAM_TEXT_REFUSED } from "../copy";
import { InputError } from "../errors";

/** Check short, user-authored messages, never private reports or imported data.
 * Match explicit threats and scam patterns, not hockey terms or a list of words. */
export function teamTextError(text: string) {
  const links: string[] = [];
  const words = text
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(/https?:\/\/[^\s<>]+/giu, (url) => {
      links.push(url);
      return " ";
    })
    .toLowerCase()
    .replace(/[’‘]/gu, "'")
    .replace(/\s+/gu, " ")
    .trim();
  if (
    /\bi(?:'ll| will|'m going to| am going to|'m gonna) (?:kill|murder|rape) you\b/u.test(
      words,
    ) ||
    /(?:^|[!?.:,] ?)(?:go )?(?:kill|hang) your(?:self|selves)\b/u.test(words) ||
    (links.length &&
      /\b(?:claim|get|win) (?:your )?free (?:discord )?(?:nitro|bitcoin|crypto)\b/u.test(
        words,
      )) ||
    (!words && links.length >= 4 && new Set(links).size === 1)
  )
    return TEAM_TEXT_REFUSED;
  return null;
}

export function checkTeamText(text: string, field: string) {
  const issue = teamTextError(text);
  if (issue) throw new InputError(issue, field);
}
