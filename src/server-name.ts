const SHOWN_NAME = 40;
// A scheme, `www.`, an address, a dotted host ending in a common top-level domain, or an invite.
const LINK_LIKE = [
  /[a-z][a-z0-9+.-]*:\/\//i,
  /\b(?:https?|ftp|wss?|file|data|javascript|mailto|discord|intent):/i,
  /\bwww\./i,
  /@\s*[a-z0-9-]+\.[a-z]{2,}/i,
  /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|gg|co|me|app|dev|xyz|info|biz|us|uk|de|ru|cn|tv|ly|link|click|site|online|shop|store|top|club|to|cc|gl|sh|ai|fr|eu|ca|au|jp|br|in|nl|es|it|pl|ch|se|no|fi|tk|ml|ga|cf|gq|icu|vip|live|fun|pro|win|bid|work|page|cloud|tech|world|space|today|news|team|chat|zip|mov|here|example|invalid|local|localhost)\b/i,
  /\b(?:discord(?:app)?|dsc|invite)\s*\.\s*(?:gg|com)\b/i,
  /(?:^|[^a-z0-9])gg\s*\/\s*[a-z0-9]/i,
  /\/invite\b/i,
];
/**
 * The server name that may be shown under "Sign in", or null for none.
 * Control, zero-width and bidirectional characters go and whitespace collapses; a name that looks like a link or an invite is not shown at all; the rest is cut to 40 characters.
 */
export function cleanServerName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value
    .normalize("NFKC")
    .replace(/[。｡]/g, ".")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/[\p{Z}\s]+/gu, " ")
    .trim();
  if (!name) return null;
  const dotted = name.replace(/\s*\.\s*/g, ".");
  if (LINK_LIKE.some((pattern) => pattern.test(name) || pattern.test(dotted)))
    return null;
  const letters = [...name];
  return letters.length > SHOWN_NAME
    ? `${letters
        .slice(0, SHOWN_NAME - 1)
        .join("")
        .trimEnd()}…`
    : name;
}
