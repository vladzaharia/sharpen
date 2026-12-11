import { env } from "cloudflare:workers";
import { base64url } from "./bytes";
import { sha256 } from "./sha256";

const encoder = new TextEncoder();
/** The purpose of the signature: no other signature made with the session secret can stand in for it. */
const PURPOSE = "sharpen:server-link:v1";
/** 16 bytes: 128 bits, 22 base64url characters. */
const BYTES = 16;
export const SERVER_SIGNATURE = /^[A-Za-z0-9_-]{22}$/;

export function hmacSha256(key: Uint8Array, message: Uint8Array): Uint8Array {
  const block = key.length > 64 ? sha256(key) : key;
  const inner = new Uint8Array(64 + message.length);
  const outer = new Uint8Array(96);
  for (let i = 0; i < 64; i++) {
    const byte = block[i] ?? 0;
    inner[i] = byte ^ 0x36;
    outer[i] = byte ^ 0x5c;
  }
  inner.set(message, 64);
  outer.set(sha256(inner), 64);
  return sha256(outer);
}

/** The proof that a link to this server was issued by Sharpen. No expiry: links in old posts keep working. */
export function signServer(secret: string, guildId: string): string {
  return base64url(
    hmacSha256(
      encoder.encode(secret),
      encoder.encode(`${PURPOSE}:${guildId}`),
    ).slice(0, BYTES),
  );
}
export function validServerSignature(
  secret: string | undefined,
  guildId: string,
  signature: string | null | undefined,
): boolean {
  if (!secret || secret.length < 32 || !signature) return false;
  if (!SERVER_SIGNATURE.test(signature)) return false;
  const expected = encoder.encode(signServer(secret, guildId));
  const given = encoder.encode(signature);
  let difference = 0;
  for (let i = 0; i < expected.length; i++)
    difference |= (expected[i] as number) ^ (given[i] as number);
  return difference === 0;
}
/** The signature for links the bot builds, or none when the app has no signing secret. */
export function linkSignature(guildId: string): string | undefined {
  const secret = (env as { SESSION_SECRET?: string }).SESSION_SECRET;
  return secret && secret.length >= 32
    ? signServer(secret, guildId)
    : undefined;
}
