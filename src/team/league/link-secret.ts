/**
 * A link a person supplies is a secret: it is held only as AES-GCM ciphertext (design 5.2), sealed with a key derived
 * from the `LEAGUE_LINK_KEY` Worker secret. The additional data binds a ciphertext to where it lives, so a copy moved to
 * another team or queue row does not open. A missing or short key seals nothing: the calendar cannot be saved.
 */

const MIN_KEY = 32;
const enc = new TextEncoder();

export type Sealed = { secret: Uint8Array; iv: Uint8Array };

async function keyOf(raw: string | undefined, usage: "encrypt" | "decrypt") {
  if (!raw || raw.length < MIN_KEY) return null;
  const base = await crypto.subtle.importKey(
    "raw",
    enc.encode(raw),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: enc.encode("sharpen-league-link"),
      info: enc.encode("v1"),
    },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    [usage],
  );
}

/** Whether links can be sealed with this key. */
export function linkKeyReady(raw: string | undefined): boolean {
  return !!raw && raw.length >= MIN_KEY;
}

/** The ciphertext and IV of a link, bound to `aad`; null without a usable key. */
export async function sealLink(
  raw: string | undefined,
  url: string,
  aad: string,
): Promise<Sealed | null> {
  const key = await keyOf(raw, "encrypt");
  if (!key) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const secret = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: enc.encode(aad) },
      key,
      enc.encode(url),
    ),
  );
  return { secret, iv };
}

/** The link, or null when the key is missing or the data does not open (wrong key, wrong place, tampered). */
export async function openLink(
  raw: string | undefined,
  sealed: { secret: ArrayBuffer | Uint8Array; iv: ArrayBuffer | Uint8Array },
  aad: string,
): Promise<string | null> {
  const key = await keyOf(raw, "decrypt");
  if (!key) return null;
  try {
    const plain = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: new Uint8Array(sealed.iv),
        additionalData: enc.encode(aad),
      },
      key,
      new Uint8Array(sealed.secret),
    );
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

/**
 * A name for a link that stays the same for the same server and link, and tells nothing else: HMAC-SHA-256 under a key
 * derived from `LEAGUE_LINK_KEY` and the server, so it cannot be compared across servers or guessed from a public link
 * without the key. Null without a usable key.
 */
export async function linkHash(
  raw: string | undefined,
  guildId: string,
  url: string,
): Promise<string | null> {
  if (!raw || raw.length < MIN_KEY) return null;
  const base = await crypto.subtle.importKey(
    "raw",
    enc.encode(raw),
    "HKDF",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: enc.encode(`sharpen-league-link:${guildId}`),
      info: enc.encode("hash-v1"),
    },
    base,
    256,
  );
  const mac = await crypto.subtle.importKey(
    "raw",
    bits,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signed = new Uint8Array(
    await crypto.subtle.sign("HMAC", mac, enc.encode(url)),
  );
  return [...signed].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Where a team's link is bound. */
export const linkAad = (teamId: string, source: string) =>
  `link:${teamId}:${source}`;
/** Where a queued request's link is bound: the request key names the server and the link's hash. */
export const queueAad = (requestKey: string) => `queue:${requestKey}`;

/** The host names (with their subdomains) no link may name, from `LEAGUE_URL_DENY` (space or comma separated), read as `LEAGUE_URL_SERVERS` is. */
const DENY_ALL = "*";
export function denyHosts(env: { LEAGUE_URL_DENY?: string }): string[] {
  return (env.LEAGUE_URL_DENY ?? "")
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((entry) => {
      // Spelled as a link's host is: an IDN becomes punycode, case and a trailing dot go. An entry that cannot be read denies every fetch, never none.
      try {
        const host = new URL(`http://${entry.replace(/^\./, "")}`).hostname
          .toLowerCase()
          .replace(/\.$/, "");
        return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : DENY_ALL;
      } catch {
        return DENY_ALL;
      }
    });
}

/** The server ids that may use link sources, from `LEAGUE_URL_SERVERS` (space or comma separated), read as `PLATFORM_OPERATORS` is. */
export function linkServers(env: { LEAGUE_URL_SERVERS?: string }): string[] {
  return (env.LEAGUE_URL_SERVERS ?? "")
    .split(/[\s,]+/)
    .filter((id) => /^\d{17,20}$/.test(id));
}
