import type { Mock } from "vitest";
import { FAKE_GOOGLE } from "./oauth-keys";

const part = (value: unknown) =>
  btoa(JSON.stringify(value))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
const bytes = (buffer: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

const KID = "test-google-key";
const generate = () =>
  crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  ) as Promise<CryptoKeyPair>;
/** Google's signing key and a stranger's, made once per run so no key material is committed. */
let keys: Promise<{ google: CryptoKeyPair; stranger: CryptoKeyPair }> | null =
  null;
const signingKeys = () =>
  (keys ??= Promise.all([generate(), generate()]).then(
    ([google, stranger]) => ({ google, stranger }),
  ));

export interface GoogleIdentity {
  sub: string;
  /** Defaults to the fake client ID. */
  aud?: string;
  /** Defaults to Google's issuer. */
  iss?: string;
  /** Seconds from now; defaults to one hour ahead. */
  expiresIn?: number;
  /** Seconds ago; defaults to now. */
  issuedAgo?: number;
  /** A real address Google reports as the person's own. */
  email?: string;
  /** Signs with a key the key set does not hold. */
  forged?: boolean;
  /** The one code the token endpoint accepts; defaults to "google-code". */
  code?: string;
}

async function idToken(identity: GoogleIdentity) {
  const now = Math.floor(Date.now() / 1000);
  const header = part({ alg: "RS256", kid: KID, typ: "JWT" });
  const payload = part({
    iss: identity.iss ?? "https://accounts.google.com",
    aud: identity.aud ?? FAKE_GOOGLE.GOOGLE_CLIENT_ID,
    sub: identity.sub,
    iat: now - (identity.issuedAgo ?? 0),
    exp: now + (identity.expiresIn ?? 3600),
    ...(identity.email ? { email: identity.email, email_verified: true } : {}),
  });
  const pair = (await signingKeys())[identity.forged ? "stranger" : "google"];
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    pair.privateKey,
    new TextEncoder().encode(`${header}.${payload}`),
  );
  return `${header}.${payload}.${bytes(signature)}`;
}

/** Answers Google's token endpoint and key set on the test's outbound mock. A code works once, and only with the client's secret and a PKCE verifier. Every other URL rejects. */
export function fakeGoogle(outbound: Mock, identity: GoogleIdentity) {
  const calls: { url: string; body?: URLSearchParams }[] = [];
  const spent = new Set<string>();
  const code = identity.code ?? "google-code";
  outbound.mockImplementation(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : undefined;
      const url = String(request?.url ?? input);
      const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
      if (
        method === "GET" &&
        url === "https://www.googleapis.com/oauth2/v3/certs"
      ) {
        calls.push({ url });
        const jwk = await crypto.subtle.exportKey(
          "jwk",
          (await signingKeys()).google.publicKey,
        );
        return Response.json({
          keys: [{ ...jwk, kid: KID, alg: "RS256", use: "sig" }],
        });
      }
      if (method === "POST" && url === "https://oauth2.googleapis.com/token") {
        const raw =
          init?.body ?? (request ? await request.clone().text() : undefined);
        const body = new URLSearchParams(String(raw ?? ""));
        calls.push({ url, body });
        const headers = new Headers(init?.headers ?? request?.headers);
        const basic = `Basic ${btoa(`${FAKE_GOOGLE.GOOGLE_CLIENT_ID}:${FAKE_GOOGLE.GOOGLE_CLIENT_SECRET}`)}`;
        const secret =
          headers.get("authorization") === basic ||
          (body.get("client_secret") === FAKE_GOOGLE.GOOGLE_CLIENT_SECRET &&
            body.get("client_id") === FAKE_GOOGLE.GOOGLE_CLIENT_ID);
        if (
          !secret ||
          !body.get("code_verifier") ||
          body.get("grant_type") !== "authorization_code" ||
          body.get("code") !== code ||
          spent.has(code)
        )
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        spent.add(code);
        return Response.json({
          access_token: "google-access-token",
          id_token: await idToken(identity),
          token_type: "Bearer",
          expires_in: 3600,
          scope: "openid",
        });
      }
      throw new Error(`Unexpected network request in test: ${url}`);
    },
  );
  return { calls, code };
}
