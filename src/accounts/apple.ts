import type { BetterAuthPlugin } from "better-auth";
import {
  addOAuthServerContext,
  createAuthMiddleware,
  getOAuthState,
} from "better-auth/api";
import type { OAuth2Tokens } from "better-auth/oauth2";
import { base64url, hex } from "../bytes.ts";
import type { Env } from "../env.ts";
import { PLACEHOLDER_EMAIL_DOMAIN } from "./lifetimes.ts";
import type { Providers } from "./methods.ts";

/** How long a client secret lives: 180 days. Apple refuses one that lives longer than 15 777 000 seconds. */
export const APPLE_SECRET_SECONDS = 15_552_000;
/** A secret is replaced a day before it ends, so none is sent close to its end. */
const RENEW_SECONDS = 86_400;
const APPLE_ISSUER = "https://appleid.apple.com";
const APPLE_KEYS = "https://appleid.apple.com/auth/keys";
/** The key in the library's server-held OAuth state that keeps an attempt's nonce. */
const NONCE_KEY = "appleNonce";

const encoder = new TextEncoder();
const part = (value: unknown) =>
  base64url(encoder.encode(JSON.stringify(value)));
const bytesOf = (text: string) =>
  Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
    c.charCodeAt(0),
  );
const clientId = (env: Env) => env.APPLE_CLIENT_ID.trim();

const secrets = new Map<string, { secret: string; iat: number; exp: number }>();
const secretKey = (env: Env) =>
  [
    env.APPLE_TEAM_ID,
    env.APPLE_KEY_ID,
    env.APPLE_CLIENT_ID,
    env.APPLE_PRIVATE_KEY,
  ].join("\0");
const usable = (
  entry: { iat: number; exp: number } | undefined,
  now: number,
): entry is { secret: string; iat: number; exp: number } => {
  const seconds = Math.floor(now / 1000);
  return Boolean(
    entry && entry.iat <= seconds && seconds < entry.exp - RENEW_SECONDS,
  );
};

/** The ES256 client secret Apple's token endpoint asks for, signed with the team's key. One is reused until a day before it ends. */
export async function appleClientSecret(
  env: Env,
  now: number,
): Promise<string> {
  const cacheKey = secretKey(env);
  const cached = secrets.get(cacheKey);
  if (usable(cached, now)) return cached.secret;
  const iat = Math.floor(now / 1000);
  const exp = iat + APPLE_SECRET_SECONDS;
  const signing = `${part({ alg: "ES256", kid: env.APPLE_KEY_ID.trim() })}.${part(
    {
      iss: env.APPLE_TEAM_ID.trim(),
      iat,
      exp,
      aud: APPLE_ISSUER,
      sub: clientId(env),
    },
  )}`;
  const body = env.APPLE_PRIVATE_KEY.replace(
    /-----(BEGIN|END) PRIVATE KEY-----|\s/g,
    "",
  );
  const key = await crypto.subtle.importKey(
    "pkcs8",
    Uint8Array.from(atob(body), (c) => c.charCodeAt(0)),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  // WebCrypto signs ECDSA as raw r‖s, which is what a JWS needs.
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    encoder.encode(signing),
  );
  const secret = `${signing}.${base64url(new Uint8Array(signature))}`;
  secrets.set(cacheKey, { secret, iat, exp });
  return secret;
}

type Refusal =
  | "format"
  | "keys"
  | "signature"
  | "issuer"
  | "audience"
  | "expired"
  | "issued"
  | "subject"
  | "nonce";

const KEYS_REQUEST = new Request(APPLE_KEYS);
const KEYS_SECONDS = 3600;
const KEYS_TIMEOUT_MS = 5000;
type AppleJwk = { kid?: unknown; kty?: unknown; n?: unknown; e?: unknown };

/** Apple's key set, from the cache for an hour; `fresh` goes to Apple. Null when Apple cannot be reached. */
async function appleKeys(fresh: boolean): Promise<AppleJwk[] | null> {
  const cache = await caches.open("apple-keys").catch(() => null);
  const read = async (response: Response | undefined) =>
    (
      (await response?.json().catch(() => null)) as {
        keys?: AppleJwk[];
      } | null
    )?.keys ?? null;
  const hit = fresh
    ? undefined
    : await cache?.match(KEYS_REQUEST).catch(() => undefined);
  const cached = await read(hit);
  if (cached) return cached;
  const response = await fetch(APPLE_KEYS, {
    redirect: "manual",
    signal: AbortSignal.timeout(KEYS_TIMEOUT_MS),
  }).catch(() => null);
  if (!response?.ok) return null;
  const body = await response.text().catch(() => null);
  const keys = body === null ? null : await read(new Response(body));
  if (!keys) return null;
  await cache
    ?.put(
      KEYS_REQUEST,
      new Response(body, {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": `max-age=${KEYS_SECONDS}`,
        },
      }),
    )
    .catch(() => undefined);
  return keys;
}

/** Apple's current signing key for this token, or null when Apple has none by that id. A key id the cache does not know goes to Apple once. */
async function appleKey(kid: string): Promise<CryptoKey | null | "keys"> {
  const named = (keys: AppleJwk[]) =>
    keys.find((k) => k.kid === kid && k.kty === "RSA");
  let keys = await appleKeys(false);
  if (!keys) return "keys";
  let jwk = named(keys);
  if (!jwk) {
    keys = await appleKeys(true);
    if (!keys) return "keys";
    jwk = named(keys);
  }
  if (typeof jwk?.n !== "string" || typeof jwk.e !== "string") return null;
  return crypto.subtle.importKey(
    "jwk",
    { kty: "RSA", n: jwk.n, e: jwk.e },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
}

/** Checks the token endpoint's id token in full: Apple's signature, issuer, this Services ID, expiry and this attempt's nonce. The library only decodes it. */
async function verifiedSubject(
  env: Env,
  idToken: string | undefined,
  nonce: string | undefined,
  now: number,
): Promise<{ sub: string } | Refusal> {
  const [head, body, signature, extra] = (idToken ?? "").split(".");
  if (!head || !body || !signature || extra !== undefined) return "format";
  let header: { alg?: unknown; kid?: unknown };
  let claims: Record<string, unknown>;
  try {
    header = JSON.parse(new TextDecoder().decode(bytesOf(head)));
    claims = JSON.parse(new TextDecoder().decode(bytesOf(body)));
  } catch {
    return "format";
  }
  if (header.alg !== "RS256" || typeof header.kid !== "string")
    return "signature";
  const key = await appleKey(header.kid).catch(() => null);
  if (key === "keys") return "keys";
  if (
    !key ||
    !(await crypto.subtle
      .verify(
        "RSASSA-PKCS1-v1_5",
        key,
        bytesOf(signature),
        encoder.encode(`${head}.${body}`),
      )
      .catch(() => false))
  )
    return "signature";
  if (claims.iss !== APPLE_ISSUER) return "issuer";
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(clientId(env))) return "audience";
  const seconds = Math.floor(now / 1000);
  if (typeof claims.exp !== "number" || claims.exp <= seconds) return "expired";
  // The token comes from the token endpoint just now: not older than ten minutes, not from the future past a minute of skew.
  if (
    typeof claims.iat !== "number" ||
    claims.iat < seconds - 600 ||
    claims.iat > seconds + 60
  )
    return "issued";
  if (typeof claims.sub !== "string" || !claims.sub) return "subject";
  if (!nonce || claims.nonce !== nonce) return "nonce";
  return { sub: claims.sub };
}

/** Who Apple says signed in: the subject only. We ask for no name or address and keep none; the library needs an address, so each identity gets one no person has. */
async function appleUserInfo(env: Env, token: OAuth2Tokens) {
  const state = await getOAuthState().catch(() => null);
  const nonce = state?.serverContext?.[NONCE_KEY];
  const verdict = await verifiedSubject(
    env,
    token.idToken,
    typeof nonce === "string" ? nonce : undefined,
    Date.now(),
  );
  if (typeof verdict === "string") {
    console.error(
      JSON.stringify({ event: "apple_id_token_refused", reason: verdict }),
    );
    // Null ends the callback on the finish page; a throw here would escape the library's redirect.
    return null;
  }
  const digest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(verdict.sub),
  );
  return {
    user: {
      name: "",
      email: `apple.${hex(new Uint8Array(digest)).slice(0, 32)}@${PLACEHOLDER_EMAIL_DOMAIN}`,
      emailVerified: false,
    },
    data: { sub: verdict.sub },
  };
}

/** Apple's entry for the library's `socialProviders`. Sign-in only finds a person who linked this identity; it never creates one. */
export function appleProvider(env: Env): Providers {
  const config = {
    clientId: clientId(env),
    // Read when the library builds Apple's URL or asks for tokens; `appleSignIn` renews it just before.
    get clientSecret() {
      return secrets.get(secretKey(env))?.secret ?? "";
    },
    disableSignUp: true,
    disableDefaultScope: true,
    scope: [],
    // A token posted by a client is never a sign-in; only the token endpoint's, checked in full.
    disableIdTokenSignIn: true,
    getUserInfo: (token: OAuth2Tokens) => appleUserInfo(env, token),
  };
  return {
    apple: async () => {
      await appleClientSecret(env, Date.now());
      // The library's Apple profile type lists claims we never read or keep.
      return config as unknown as Exclude<
        NonNullable<Providers["apple"]>,
        (...args: never[]) => unknown
      >;
    },
  };
}

const APPLE_STARTS = ["/sign-in/social", "/link-social"];
const startsApple = (context: { path?: string; body?: unknown }) =>
  APPLE_STARTS.includes(context.path ?? "") &&
  (context.body as { provider?: unknown } | undefined)?.provider === "apple";

/** Keeps Apple's client secret current and binds each attempt to a nonce the id token must carry. The library sends no nonce for Apple and `nonce` is a reserved parameter, so it is added here, kept in the server-held state, and checked in `appleUserInfo`. */
export const appleSignIn = (env: Env) =>
  ({
    id: "sharpen-apple",
    hooks: {
      before: [
        {
          matcher: (context) =>
            startsApple(context) || context.path === "/callback/:id",
          handler: createAuthMiddleware(async (ctx) => {
            await appleClientSecret(env, Date.now());
            if (startsApple(ctx))
              await addOAuthServerContext({
                [NONCE_KEY]: base64url(
                  crypto.getRandomValues(new Uint8Array(32)),
                ),
              });
          }),
        },
      ],
      after: [
        {
          matcher: startsApple,
          handler: createAuthMiddleware(async (ctx) => {
            const returned = ctx.context.returned as { url?: unknown } | null;
            const nonce = (await getOAuthState().catch(() => null))
              ?.serverContext?.[NONCE_KEY];
            if (typeof returned?.url !== "string" || typeof nonce !== "string")
              return;
            const url = new URL(returned.url);
            url.searchParams.set("nonce", nonce);
            ctx.context.returned = { ...returned, url: url.toString() };
            if (ctx.context.responseHeaders?.get("location"))
              ctx.setHeader("location", url.toString());
          }),
        },
      ],
    },
  }) satisfies BetterAuthPlugin;
