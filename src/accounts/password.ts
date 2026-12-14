export const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const HASH_BYTES = 32;
const PREFIX = "pbkdf2-sha256";
const encoder = new TextEncoder();

function toBase64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function fromBase64url(value: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const raw = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

async function derive(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password.normalize("NFKC")),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS },
      key,
      HASH_BYTES * 8,
    ),
  );
}

/** "pbkdf2-sha256$100000$<salt>$<hash>", with a fresh salt per password. */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await derive(password, salt);
  return `${PREFIX}$${PBKDF2_ITERATIONS}$${toBase64url(salt)}$${toBase64url(hash)}`;
}

export async function verifyPassword(data: {
  hash: string;
  password: string;
}): Promise<boolean> {
  const [prefix, rounds, saltText, hashText, extra] = data.hash.split("$");
  const salt = fromBase64url(saltText ?? "");
  const expected = fromBase64url(hashText ?? "");
  // Only the iteration count this code writes is accepted, so a stored row cannot make a check cheap.
  if (
    prefix !== PREFIX ||
    rounds !== String(PBKDF2_ITERATIONS) ||
    extra !== undefined ||
    salt?.length !== SALT_BYTES ||
    expected?.length !== HASH_BYTES
  )
    return false;
  const actual = await derive(data.password, salt);
  let difference = 0;
  for (let i = 0; i < HASH_BYTES; i += 1)
    difference |= (actual[i] ?? 0) ^ (expected[i] ?? 0);
  return difference === 0;
}

/** 24 random bytes as 32 base64url characters. */
export function generatePassword(): string {
  return toBase64url(crypto.getRandomValues(new Uint8Array(24)));
}
