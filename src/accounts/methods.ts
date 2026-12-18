import type { BetterAuthOptions } from "better-auth";
import type { Env } from "../env";
import { PLACEHOLDER_EMAIL_DOMAIN } from "./lifetimes.ts";

/** A method signed in to through a provider's page. */
export type OAuthMethodId = "discord";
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
  /** This method's entry for the library's `socialProviders`. */
  provider(env: Env): Providers;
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
export const SIGN_IN_METHODS: readonly SignInMethod[] = [DISCORD_METHOD];

/** Every method a person can hold, in the order My Profile lists them. */
export const ACCOUNT_METHODS: readonly (SignInMethod | EmailMethod)[] = [
  DISCORD_METHOD,
  EMAIL_METHOD,
];

/** Methods that can authorize an app session, including email but never a demo password. */
export const accountMethodId = (value: unknown) =>
  ACCOUNT_METHODS.find((method) => method.id === value)?.id;

export const methodById = (id: string) =>
  SIGN_IN_METHODS.find((method) => method.id === id);

/** The library's `socialProviders`: every method's entry, in registry order. */
export const socialProvidersFor = (env: Env): Providers =>
  Object.assign({}, ...SIGN_IN_METHODS.map((method) => method.provider(env)));
