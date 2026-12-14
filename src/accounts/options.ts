import type { BetterAuthOptions } from "better-auth";
import { bearer } from "better-auth/plugins/bearer";
import { username } from "better-auth/plugins/username";
import type { Env } from "../env";
import {
  cookieDomain,
  HOST_ROLES,
  hostMode,
  originOf,
  productionOrigins,
} from "../hosts";
import {
  COOKIE_CACHE_SECONDS,
  PERSON_SESSION_SECONDS,
  SESSION_UPDATE_AGE_SECONDS,
} from "./lifetimes";

/** Library paths nothing here uses. `disabledPaths` is enforced by `auth.handler` only, not by server-side `auth.api` calls. */
const DISABLED_PATHS = [
  "/sign-up/email",
  "/sign-in/email",
  "/change-password",
  "/reset-password",
  "/request-password-reset",
  "/delete-user",
  "/delete-user/callback",
  "/change-email",
  "/update-user",
  "/update-session",
  "/link-social",
  "/unlink-account",
  "/is-username-available",
  "/revoke-session",
  "/revoke-sessions",
  "/revoke-other-sessions",
  "/list-sessions",
  "/list-accounts",
  "/account-info",
  "/get-access-token",
  "/refresh-token",
  "/send-verification-email",
  "/verify-email",
  "/verify-password",
];

/** Demo usernames are email-shaped. */
const USERNAME_PATTERN = /^[a-z0-9._%+@-]{3,254}$/i;

/** Every origin whose requests may carry a session: all hosts, plus the legacy app hosts in production. */
export function accountOrigins(origin: string): string[] {
  const mode = hostMode(new URL(origin).hostname);
  if (mode === "single") return [origin];
  return [
    ...HOST_ROLES.map((role) => originOf(origin, role)),
    ...(mode === "production" ? productionOrigins() : []),
  ];
}

export function accountsOptions(env: Env, origin: string): BetterAuthOptions {
  const domain = cookieDomain(new URL(origin).hostname);
  return {
    database: env.ACCOUNTS,
    baseURL: originOf(origin, "auth"),
    basePath: "/auth",
    secret: `${env.SESSION_SECRET}\0accounts`,
    trustedOrigins: accountOrigins(origin),
    user: {
      additionalFields: {
        discordId: { type: "string", required: false, unique: true },
        kind: {
          type: "string",
          required: true,
          input: false,
          defaultValue: "person",
        },
        disabledAt: { type: "date", required: false, input: false },
      },
    },
    session: {
      expiresIn: PERSON_SESSION_SECONDS,
      updateAge: SESSION_UPDATE_AGE_SECONDS,
      cookieCache: { enabled: true, maxAge: COOKIE_CACHE_SECONDS },
      additionalFields: {
        audience: { type: "string", required: false, input: false },
      },
    },
    advanced: {
      cookiePrefix: "sharpen",
      useSecureCookies: true,
      crossSubDomainCookies: { enabled: Boolean(domain), domain },
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
    },
    rateLimit: { enabled: true, storage: "database", window: 60, max: 100 },
    disabledPaths: DISABLED_PATHS,
    telemetry: { enabled: false },
    plugins: [
      username({
        usernameValidator: (value) => USERNAME_PATTERN.test(value),
        maxUsernameLength: 254,
      }),
      bearer({ requireSignature: true }),
    ],
  };
}
