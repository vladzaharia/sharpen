import type { BetterAuthOptions } from "better-auth";
import type { Env } from "../env";
import { appleProvider } from "./apple";
import { PLACEHOLDER_EMAIL_DOMAIN } from "./lifetimes.ts";

/** A method signed in to through a provider's page. */
export type OAuthMethodId = "discord" | "apple" | "google";
export type MethodId = OAuthMethodId | "email";
export type Providers = NonNullable<BetterAuthOptions["socialProviders"]>;

export interface SignInMethod {
  id: OAuthMethodId;
  kind: "oauth";
  /** The method's name in rows: "Discord". */
  label: string;
  /** Whether a person can take it off their account. Discord is who they are, so never. */
  removable: boolean;
  /** GET path on the auth host that starts sign-in; the app sheet may name it as `via`. */
  start: `/auth/${string}`;
  /** The sign-in page button. `mark` is inline SVG markup; `className` the full class list. */
  button: { text: string; mark: string; className: string };
  /** Whether this environment holds what the method needs. */
  ready(env: Env): boolean;
  /** This method's entry for the library's `socialProviders`. A method with none is not offered to the library. */
  provider?(env: Env): Providers;
  /** The linked identity a row shows. Never an email, placeholder or token. */
  identity(user: { name: string }, account: { accountId: string }): string;
}

/** Discord's logo, for the one button that starts Discord sign-in. */
export const DISCORD_MARK =
  '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path fill="currentColor" d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z"/></svg>';

/** Whether the secrets a Discord sign-in needs are all present. */
export const discordReady = (env: Env) =>
  Boolean(
    env.SESSION_SECRET &&
      env.SESSION_SECRET.length >= 32 &&
      env.DISCORD_APPLICATION_ID &&
      env.DISCORD_CLIENT_SECRET,
  );

/** The Discord entry, for pages that are about Discord in particular. */
export const DISCORD_METHOD: SignInMethod = {
  id: "discord",
  kind: "oauth",
  label: "Discord",
  removable: false,
  start: "/auth/discord",
  button: {
    text: "Continue with Discord",
    mark: DISCORD_MARK,
    className: "button button--discord",
  },
  ready: discordReady,
  provider: (env) => ({
    discord: {
      clientId: env.DISCORD_APPLICATION_ID,
      clientSecret: env.DISCORD_CLIENT_SECRET,
      disableDefaultScope: true,
      scope: ["identify"],
      prompt: "none",
      overrideUserInfoOnSignIn: true,
      // No email is asked for; the library needs one, so each person gets an address that is never shown or mailed.
      mapProfileToUser: (profile) => ({
        name: profile.username,
        email: `${profile.id}@${PLACEHOLDER_EMAIL_DOMAIN}`,
        emailVerified: false,
        discordId: profile.id,
        kind: "person",
      }),
    },
  }),
  identity: (user) => user.name,
};

/** Every secret Apple needs. Sign in with Apple is on only when all are set. */
export const APPLE_SECRETS = [
  "APPLE_CLIENT_ID",
  "APPLE_TEAM_ID",
  "APPLE_KEY_ID",
  "APPLE_PRIVATE_KEY",
] as const;
/** Every secret Google needs. Sign in with Google is on only when both are set. */
export const GOOGLE_SECRETS = [
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
] as const;

const present = (env: Env, names: readonly string[]) =>
  names.every((name) =>
    Boolean(
      (env as unknown as Record<string, string | undefined>)[name]?.trim(),
    ),
  );

const BER_LENGTH = (bytes: Uint8Array, at: number) => {
  const first = bytes[at];
  if (first === undefined) return null;
  if (first < 0x80) return { length: first, next: at + 1 };
  const width = first & 0x7f;
  if (width < 1 || width > 2) return null;
  let length = 0;
  for (let i = 1; i <= width; i += 1)
    length = length * 256 + (bytes[at + i] ?? 0);
  return { length, next: at + 1 + width };
};
const hasBytes = (bytes: Uint8Array, needle: number[]) =>
  bytes.some((_, i) => needle.every((b, j) => bytes[i + j] === b));
/** The ecPublicKey and prime256v1 object identifiers. */
const EC_PUBLIC_KEY = [0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01];
const PRIME_256_V1 = [
  0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07,
];

/** Whether the PEM is a PKCS#8 private key on the P-256 curve, which is what Apple issues and WebCrypto's ES256 imports. Checked structurally, so readiness stays synchronous. */
export function isApplePrivateKey(pem: string): boolean {
  const body =
    /^\s*-----BEGIN PRIVATE KEY-----([A-Za-z0-9+/=\s]+)-----END PRIVATE KEY-----\s*$/.exec(
      pem,
    )?.[1];
  if (!body) return false;
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(body.replace(/\s/g, "")), (c) =>
      c.charCodeAt(0),
    );
  } catch {
    return false;
  }
  const outer = bytes[0] === 0x30 ? BER_LENGTH(bytes, 1) : null;
  return Boolean(
    outer &&
      outer.next + outer.length === bytes.length &&
      hasBytes(bytes, EC_PUBLIC_KEY) &&
      hasBytes(bytes, PRIME_256_V1),
  );
}

const checkedKeys = new Map<string, boolean>();
/** Apple's key is judged once per isolate; a bad one is logged then, never its content. */
function appleKeyUsable(pem: string) {
  let usable = checkedKeys.get(pem);
  if (usable === undefined) {
    usable = isApplePrivateKey(pem);
    checkedKeys.set(pem, usable);
    if (!usable) console.error(JSON.stringify({ event: "apple_key_invalid" }));
  }
  return usable;
}

export const appleReady = (env: Env) =>
  present(env, APPLE_SECRETS) && appleKeyUsable(env.APPLE_PRIVATE_KEY);
export const googleReady = (env: Env) => present(env, GOOGLE_SECRETS);

/** Apple's own mark and colours belong to the button (see the buttons task); the entry names the control. */
export const APPLE_METHOD: SignInMethod = {
  id: "apple",
  kind: "oauth",
  label: "Apple",
  removable: true,
  start: "/auth/apple",
  button: {
    text: "Continue with Apple",
    mark: "",
    className: "button button--secondary button--provider",
  },
  ready: appleReady,
  provider: (env) => appleProvider(env),
  // We ask Apple for no name or address, so a row shows the label only.
  identity: () => "",
};

export const GOOGLE_METHOD: SignInMethod = {
  id: "google",
  kind: "oauth",
  label: "Google",
  removable: true,
  start: "/auth/google",
  button: {
    text: "Continue with Google",
    mark: "",
    className: "button button--secondary button--provider",
  },
  ready: googleReady,
  identity: () => "",
};

/** Email has no provider page, button or start: it signs in with a code or link (see `email.ts`). */
export interface EmailMethod {
  id: "email";
  kind: "email";
  label: string;
  removable: boolean;
  ready(env: Env): boolean;
}

export const EMAIL_METHOD: EmailMethod = {
  id: "email",
  kind: "email",
  label: "Email",
  removable: true,
  ready: (env) => Boolean(env.EMAIL),
};

/** The methods that start from a provider's page, in the order the sign-in page offers them. */
export const SIGN_IN_METHODS: readonly SignInMethod[] = [
  DISCORD_METHOD,
  APPLE_METHOD,
  GOOGLE_METHOD,
];

/** Every method a person can hold, in the order My Profile lists them. */
export const ACCOUNT_METHODS: readonly (SignInMethod | EmailMethod)[] = [
  DISCORD_METHOD,
  APPLE_METHOD,
  GOOGLE_METHOD,
  EMAIL_METHOD,
];

export const methodById = (id: string) =>
  SIGN_IN_METHODS.find((method) => method.id === id);

/** Every method this environment can offer, in registry order. Nothing else is shown, routed or listed. */
export const readyMethods = (env: Env): (SignInMethod | EmailMethod)[] =>
  ACCOUNT_METHODS.filter((method) => method.ready(env));

/** The provider-page methods this environment can offer, in the order the sign-in page lists them. */
export const readyOAuthMethods = (env: Env): SignInMethod[] =>
  SIGN_IN_METHODS.filter((method) => method.ready(env));

/** The starts a shell may name with `via`: those of the ready provider-page methods. */
export const signInStarts = (env: Env): ReadonlySet<string> =>
  new Set(readyOAuthMethods(env).map((method) => method.start));

/** The library's `socialProviders`: each ready method's entry, in registry order. */
export const socialProvidersFor = (env: Env): Providers =>
  Object.assign(
    {},
    ...readyOAuthMethods(env).map((method) => method.provider?.(env) ?? {}),
  );
