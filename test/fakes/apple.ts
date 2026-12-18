import type { Mock } from "vitest";
import { FAKE_APPLE } from "./oauth-keys";

const ISSUER = "https://appleid.apple.com";
const TOKEN_URL = "https://appleid.apple.com/auth/token";
const KEYS_URL = "https://appleid.apple.com/auth/keys";
const REDIRECT_URI = "https://auth.sharpen.here/auth/callback/apple";

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
const text = (value: unknown) =>
  b64url(new TextEncoder().encode(JSON.stringify(value)));
const decode = (part: string) =>
  JSON.parse(atob(part.replaceAll("-", "+").replaceAll("_", "/"))) as Record<
    string,
    unknown
  >;
const unb64url = (part: string) =>
  Uint8Array.from(atob(part.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
    c.charCodeAt(0),
  );

const RSA = {
  name: "RSASSA-PKCS1-v1_5",
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]),
  hash: "SHA-256",
} as const;

async function rsaPair() {
  return (await crypto.subtle.generateKey(RSA, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
}

/** What Apple's token endpoint puts in the id token, before any test override. */
export interface AppleIdentity {
  sub: string;
  /** Set only when a test wants Apple to report an address; we ask for none. */
  email?: string;
  /** The nonce from the authorize URL. Omitted from the token when undefined. */
  nonce?: string | null;
  /** Claims to set or, with `undefined`, remove. */
  claims?: Record<string, unknown>;
  /** "forged" signs with a key that is not in the key set, under the set's key id. */
  signer?: "apple" | "forged";
  /** The header's algorithm; anything but RS256 is signed as RS256 regardless. */
  alg?: string;
  /** The header's key id, when it should not be the key set's. */
  kid?: string;
}

/** A fake Apple with its own RSA key set. It answers the token endpoint (checking the ES256 client secret against `secretKey`, and each code only once) and the key set; every other URL rejects. */
export async function fakeApple(
  outbound: Mock,
  identity: AppleIdentity,
  options: { secretKey: CryptoKey; keys?: "down" },
) {
  const apple = await rsaPair();
  const forged = await rsaPair();
  const kid = `fake-${crypto.randomUUID().slice(0, 8)}`;
  const jwk = (await crypto.subtle.exportKey(
    "jwk",
    apple.publicKey,
  )) as JsonWebKey;
  const used = new Set<string>();
  const calls: { url: string; body?: URLSearchParams }[] = [];
  const secrets: {
    header: Record<string, unknown>;
    claims: Record<string, unknown>;
  }[] = [];

  /** An id token as Apple would sign it, for the given identity. */
  async function idToken(who: AppleIdentity = identity) {
    const now = Math.floor(Date.now() / 1000);
    const claims: Record<string, unknown> = {
      iss: ISSUER,
      aud: FAKE_APPLE.APPLE_CLIENT_ID,
      exp: now + 600,
      iat: now,
      sub: who.sub,
      auth_time: now,
      nonce_supported: true,
      ...(who.nonce ? { nonce: who.nonce } : {}),
      ...(who.email
        ? { email: who.email, email_verified: "true", is_private_email: "true" }
        : {}),
    };
    for (const [name, value] of Object.entries(who.claims ?? {}))
      if (value === undefined) delete claims[name];
      else claims[name] = value;
    const signing = `${text({ alg: who.alg ?? "RS256", kid: who.kid ?? kid })}.${text(claims)}`;
    const key = who.signer === "forged" ? forged.privateKey : apple.privateKey;
    const signature = await crypto.subtle.sign(
      RSA.name,
      key,
      new TextEncoder().encode(signing),
    );
    return `${signing}.${b64url(signature)}`;
  }

  /** Whether the client secret is an ES256 JWT for the Services ID, signed by the configured key. */
  async function secretValid(secret: string | null) {
    const [head, body, signature, extra] = (secret ?? "").split(".");
    if (!head || !body || !signature || extra !== undefined) return false;
    const header = decode(head);
    const claims = decode(body);
    secrets.push({ header, claims });
    const now = Math.floor(Date.now() / 1000);
    return (
      header.alg === "ES256" &&
      header.kid === FAKE_APPLE.APPLE_KEY_ID &&
      claims.iss === FAKE_APPLE.APPLE_TEAM_ID &&
      claims.sub === FAKE_APPLE.APPLE_CLIENT_ID &&
      claims.aud === ISSUER &&
      typeof claims.iat === "number" &&
      typeof claims.exp === "number" &&
      claims.iat <= now &&
      claims.exp > now &&
      (await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        options.secretKey,
        unb64url(signature),
        new TextEncoder().encode(`${head}.${body}`),
      ))
    );
  }

  outbound.mockImplementation(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : undefined;
      const url = String(request?.url ?? input);
      const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
      if (method === "POST" && url === TOKEN_URL) {
        const raw = init?.body ?? (request ? await request.clone().text() : "");
        const body = new URLSearchParams(String(raw));
        calls.push({ url, body });
        if (!(await secretValid(body.get("client_secret"))))
          return Response.json({ error: "invalid_client" }, { status: 400 });
        const code = body.get("code") ?? "";
        if (
          body.get("grant_type") !== "authorization_code" ||
          body.get("client_id") !== FAKE_APPLE.APPLE_CLIENT_ID ||
          body.get("redirect_uri") !== REDIRECT_URI ||
          !body.get("code_verifier") ||
          !code ||
          used.has(code)
        )
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        used.add(code);
        return Response.json({
          access_token: "apple-access-token",
          refresh_token: "apple-refresh-token",
          token_type: "Bearer",
          expires_in: 3600,
          id_token: await idToken(),
        });
      }
      if (method === "GET" && url === KEYS_URL) {
        calls.push({ url });
        if (options.keys === "down")
          return new Response("unavailable", { status: 503 });
        return Response.json({
          keys: [{ ...jwk, kid, alg: "RS256", use: "sig" }],
        });
      }
      throw new Error(`Unexpected network request in test: ${url}`);
    },
  );
  return {
    calls,
    secrets,
    idToken,
    /** Apple echoes the nonce of the attempt the browser is in. */
    setNonce(nonce: string | undefined) {
      identity.nonce = nonce;
    },
  };
}
