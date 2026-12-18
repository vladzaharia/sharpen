import type { Env } from "../../src/env";

/** Fake credentials. None of these is ever sent anywhere: tests block the network. */
export const FAKE_APPLE = {
  APPLE_CLIENT_ID: "here.sharpen.test-signin",
  APPLE_TEAM_ID: "TEAM123456",
  APPLE_KEY_ID: "KEY1234567",
} as const;
export const FAKE_GOOGLE = {
  GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "test-only-google-client-secret",
} as const;

const base64 = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)));

/** A fresh ECDSA key pair and its PKCS#8 PEM, made at run time so no key material is ever committed. */
export async function generateKey(namedCurve: "P-256" | "P-384" = "P-256") {
  const pair = (await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const body = base64(
    (await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer,
  );
  return {
    pem: `-----BEGIN PRIVATE KEY-----\n${body.match(/.{1,64}/g)?.join("\n")}\n-----END PRIVATE KEY-----\n`,
    publicKey: pair.publicKey,
    privateKey: pair.privateKey,
  };
}

/** A copy of the test environment holding fake credentials for the providers asked for. Each copy builds its own library instance. Call `worker.fetch(request, copy, ctx)` with it; `SELF` stays unconfigured. */
export async function withCredentials(
  base: Env,
  providers?: { apple?: string | false; google?: boolean },
): Promise<Env> {
  providers ??= { apple: (await generateKey()).pem, google: true };
  return {
    ...base,
    ...(providers.apple
      ? { ...FAKE_APPLE, APPLE_PRIVATE_KEY: providers.apple }
      : {}),
    ...(providers.google ? FAKE_GOOGLE : {}),
  } as unknown as Env;
}
