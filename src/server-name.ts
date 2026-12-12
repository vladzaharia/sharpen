/** How long the sign-in page waits for a server's name, and how long a name is kept per server. */
export const BRAND_WAIT_MS = 800;
export const BRAND_CACHE_SECONDS = 180;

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
// Letters, combining marks, digits, spaces and this punctuation stay; every other character is a space. The Lisu tone letters look like a dot and a comma.
const NOT_KEPT = /[\u{A4F8}-\u{A4FD}]|[^\p{L}\p{M}\p{Nd}\s'’&!,()#+-]+/gu;
const segmenter = new Intl.Segmenter();
/**
 * The server name that may be shown under "Sign in", or null for none.
 * Control and format characters go. A name that looks like a link or an invite is not shown at all. Otherwise only letters, marks, digits, spaces and a little punctuation are kept (a dot, a slash or any look-alike becomes a space), whitespace collapses, and the name is cut to 40 characters on a whole-character boundary.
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
  // A cut name ends in an ellipsis, which NFKC spells "...": it is kept so that cleaning twice gives the same name.
  const cut = /\.{3}$/.test(name);
  const kept = (cut ? name.slice(0, -3) : name)
    .replace(NOT_KEPT, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!/[\p{L}\p{Nd}]/u.test(kept)) return null;
  if (!cut && [...kept].length <= SHOWN_NAME) return kept;
  let out = "";
  let length = 0;
  for (const { segment } of segmenter.segment(kept)) {
    const size = [...segment].length;
    if (length + size > SHOWN_NAME - 1) break;
    out += segment;
    length += size;
  }
  return `${out.trimEnd()}…`;
}
