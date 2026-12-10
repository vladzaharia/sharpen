import { describe, expect, it } from "vitest";
import {
  hmacSha256,
  signServer,
  validServerSignature,
} from "../src/server-link";

const secret = "test-session-secret-at-least-32-characters";
const guild = "100000000000000555";
const encoder = new TextEncoder();

async function reference(key: Uint8Array, message: Uint8Array) {
  const imported = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", imported, message));
}

describe("server link signature", () => {
  it("computes HMAC-SHA-256 as Web Crypto does, for short and long keys and messages", async () => {
    for (const [key, message] of [
      ["k", ""],
      [secret, "abc"],
      ["x".repeat(64), "m".repeat(55)],
      ["y".repeat(100), "m".repeat(56)],
      [secret, "z".repeat(300)],
    ] as const)
      expect(
        hmacSha256(encoder.encode(key), encoder.encode(message)),
        `${key.length}/${message.length}`,
      ).toEqual(await reference(encoder.encode(key), encoder.encode(message)));
  });
  it("is 22 base64url characters and verifies only for its own server", () => {
    const signature = signServer(secret, guild);
    expect(signature).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(validServerSignature(secret, guild, signature)).toBe(true);
    expect(validServerSignature(secret, "100000000000000556", signature)).toBe(
      false,
    );
    expect(validServerSignature(secret, guild, signature.slice(1))).toBe(false);
    expect(validServerSignature(secret, guild, `${signature}A`)).toBe(false);
    expect(validServerSignature(secret, guild, "")).toBe(false);
    expect(validServerSignature(secret, guild, null)).toBe(false);
    expect(validServerSignature(`${secret}x`, guild, signature)).toBe(false);
    expect(validServerSignature("", guild, signature)).toBe(false);
  });
});
