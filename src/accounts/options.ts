import type {
  BetterAuthOptions,
  GenericEndpointContext,
  Session,
  User,
} from "better-auth";
import { getOAuthState } from "better-auth/api";
import { bearer } from "better-auth/plugins/bearer";
import { username } from "better-auth/plugins/username";
import type { Env } from "../env";
import {
  cookieDomain,
  HOST_ROLES,
  hostMode,
  hostRole,
  originOf,
  productionOrigins,
} from "../hosts";
import { isSnowflake } from "../protocol";
import { appleSignIn } from "./apple";
import { accountEvents, emailRequests, recordEvent } from "./events";
import {
  type Audience,
  COOKIE_CACHE_SECONDS,
  lifetimeOf,
  PERSON_SESSION_SECONDS,
  PLACEHOLDER_EMAIL_DOMAIN,
  SESSION_UPDATE_AGE_SECONDS,
  type SignInMethodUsed,
} from "./lifetimes";
import { appleReady, socialProvidersFor } from "./methods";
import { hashPassword, verifyPassword } from "./password";
import { ISSUE_SESSION_PATH, sharpenSessions } from "./plugin";
import { isUnconfirmed, markUnconfirmed } from "./unconfirmed.ts";
import { isDemoUsername } from "./username";

/** Library paths nothing here serves. `disabledPaths` is enforced by `auth.handler` only, not by server-side `auth.api` calls; the library matches each entry exactly, and `sharpenSessions` refuses the `:param` entries. */
const DISABLED_PATHS = [
  "/sign-up/email",
  "/sign-in/email",
  "/change-password",
  "/reset-password",
  "/reset-password/:token",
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
  "/get-session",
  "/sign-out",
  "/ok",
  "/error",
  ISSUE_SESSION_PATH,
];

/** Where sign-in ends: the library redirects here after a callback, whether it worked or not. */
export const FINISH_PATH = "/auth/finish";

/** Every origin whose requests may carry a session: all hosts, plus the legacy app hosts in production. */
export function accountOrigins(origin: string): string[] {
  const mode = hostMode(new URL(origin).hostname);
  if (mode === "single") return [origin];
  return [
    ...HOST_ROLES.map((role) => originOf(origin, role)),
    ...(mode === "production" ? productionOrigins() : []),
  ].filter((each) => {
    // The public guides and rink pages sign nobody in.
    const role = hostRole(new URL(each).hostname);
    return role !== "docs" && role !== "rinks";
  });
}

type HookContext = GenericEndpointContext | null;

/** Decides a new session's audience and end, or refuses it. A demo account's session is always a review session. */
async function startingSession(
  env: Env,
  session: Session & Record<string, unknown>,
  ctx: HookContext,
) {
  if (!ctx) return false;
  const user = (await ctx.context.internalAdapter.findUserById(
    session.userId,
  )) as
    | (User & { kind?: string; discordId?: string | null; disabledAt?: Date })
    | null;
  if (!user || user.disabledAt) return false;
  const requested = session.audience ?? null;
  if (
    requested !== null &&
    requested !== "activity" &&
    requested !== "review" &&
    requested !== "link"
  )
    return false;
  const demo = user.kind === "demo";
  if (demo && (requested === "activity" || requested === "link")) return false;
  if (
    !demo &&
    (user.kind !== "person" ||
      !isSnowflake(user.discordId) ||
      requested === "review" ||
      ctx.path === "/sign-in/username")
  )
    return false;
  const audience: Audience | null = demo ? "review" : requested;
  let method: SignInMethodUsed | null;
  // The library names the route by its pattern, `/callback/:id`.
  const provider = ctx.path.startsWith("/callback/") ? ctx.params?.id : null;
  if (provider === "discord" || provider === "apple" || provider === "google")
    method = provider;
  else if (ctx.path === "/sign-in/username") method = "password";
  else if (ctx.path === ISSUE_SESSION_PATH)
    method = (session.method as SignInMethodUsed | null | undefined) ?? null;
  else return false;
  // An identity linked from an app's sheet signs in nothing until that app's web view confirms it.
  if (
    (method === "apple" || method === "google") &&
    (await isUnconfirmed(env, session.userId, method))
  )
    return false;
  return {
    data: {
      ...session,
      audience,
      method,
      expiresAt: new Date(Date.now() + lifetimeOf(audience) * 1000),
    },
  };
}

/** The library drops a field a request may not set from the Discord profile, so the callback's new person gets their Discord ID from the address the profile mapping made: `<id>@placeholder`. Only Discord's callback creates a person this way. */
async function creatingUser(
  user: User & Record<string, unknown>,
  ctx: HookContext,
) {
  if (user.discordId || !ctx?.path.startsWith("/callback/")) return;
  const [id, domain, extra] = user.email.split("@");
  if (domain !== PLACEHOLDER_EMAIL_DOMAIN || extra !== undefined) return;
  if (!isSnowflake(id)) return;
  return { data: { ...user, discordId: id } };
}

/** Provider data kept off every account row: nothing here is ever needed after the identity is proven. */
const TOKEN_FIELDS = {
  accessToken: undefined,
  refreshToken: undefined,
  idToken: undefined,
  accessTokenExpiresAt: undefined,
  refreshTokenExpiresAt: undefined,
  scope: undefined,
};

/** A Discord account row belongs only to the person whose Discord ID it names. An Apple or Google row is made only by a person asking from their own session to link it, never by a sign-in. Nothing else is ever linked, whether by the library or by this app. No row keeps a provider token. */
async function linkingAccount(
  account: { providerId: string; accountId: string; userId: string },
  ctx: HookContext,
) {
  // The server's own writes carry no request: the Activity links only the person it found by Discord ID, and the demo script is the operator's.
  if (!ctx || account.providerId === "credential") return;
  if (
    account.providerId !== "discord" &&
    account.providerId !== "apple" &&
    account.providerId !== "google"
  )
    return false;
  const user = (await ctx.context.internalAdapter.findUserById(
    account.userId,
  )) as (User & { kind?: string; discordId?: string | null }) | null;
  if (user?.kind !== "person") return false;
  if (account.providerId === "discord") {
    if (user.discordId !== account.accountId) return false;
  } else {
    // A sign-in that meets an address it knows would join the two; only a link the person started, for their own account, may add the row.
    const link = (await getOAuthState().catch(() => null))?.link as
      | { userId?: string }
      | undefined;
    if (!link || link.userId !== account.userId) return false;
    // One of each provider per account, however the callback was reached.
    const held = await ctx.context.internalAdapter.findAccounts(account.userId);
    if (held.some(({ providerId }) => providerId === account.providerId))
      return false;
  }
  return { data: { ...account, ...TOKEN_FIELDS } };
}

/** An update never brings a provider token back onto a row. */
async function updatingAccount(data: Record<string, unknown>) {
  return { data: { ...data, ...TOKEN_FIELDS } };
}

/** Discord's profile mapping writes a placeholder address and `emailVerified: false` over the person's own on every sign-in. A callback never changes either. */
async function updatingUser(
  data: Partial<User> & Record<string, unknown>,
  ctx: HookContext,
) {
  if (!ctx?.path.startsWith("/callback/")) return;
  // The runner merges returned data over a copy another hook made, so a key cannot be deleted from it; an undefined value is dropped by the adapter.
  return { data: { ...data, email: undefined, emailVerified: undefined } };
}

/** The library renews every session to a person's lifetime; a demo or Activity session never moves past its own end. Never refuses: a refusal answers 401 and clears the cookie. */
async function renewingSession(
  data: Partial<Session> & Record<string, unknown>,
  ctx: HookContext,
) {
  if (data.expiresAt === undefined) return;
  const current = ctx?.context.session?.session as
    | (Session & { audience?: string | null })
    | undefined;
  if (!current) {
    // The hook runner merges returned data over its input, so drop the key from the input itself.
    const { expiresAt: _, ...rest } = data;
    delete data.expiresAt;
    return { data: rest };
  }
  const audience = current.audience ?? null;
  if (audience !== "activity" && audience !== "review" && audience !== "link")
    return;
  const end =
    new Date(current.createdAt).getTime() + lifetimeOf(audience) * 1000;
  return {
    data: {
      ...data,
      expiresAt: new Date(Math.min(new Date(data.expiresAt).getTime(), end)),
    },
  };
}

export function accountsOptions(env: Env, origin: string) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32)
    throw new Error("SESSION_SECRET must be at least 32 characters");
  const domain = cookieDomain(new URL(origin).hostname);
  return {
    database: env.ACCOUNTS,
    baseURL: originOf(origin, "auth"),
    basePath: "/auth",
    secret: `${env.SESSION_SECRET}\0accounts`,
    // Apple posts its callback from its own origin.
    trustedOrigins: [
      ...accountOrigins(origin),
      ...(appleReady(env) ? ["https://appleid.apple.com"] : []),
    ],
    user: {
      additionalFields: {
        discordId: {
          type: "string",
          required: false,
          unique: true,
          input: false,
        },
        kind: {
          type: "string",
          required: true,
          input: false,
          defaultValue: "person",
        },
        disabledAt: { type: "date", required: false, input: false },
        signedOutAt: { type: "date", required: false, input: false },
      },
    },
    session: {
      expiresIn: PERSON_SESSION_SECONDS,
      updateAge: SESSION_UPDATE_AGE_SECONDS,
      // A GET read never writes; the seam renews only a person's session, with a POST read.
      deferSessionRefresh: true,
      cookieCache: { enabled: true, maxAge: COOKIE_CACHE_SECONDS },
      additionalFields: {
        audience: { type: "string", required: false, input: false },
        method: { type: "string", required: false, input: false },
      },
    },
    // A person who signed in once but whose account row was never written is linked on the next sign-in, by the placeholder address only Discord's id can make. Apple and Google map to a placeholder no person has, and `linkingAccount` lets them link only from a link a person started; they are trusted only because the library refuses an unverified, untrusted provider's link, and a different address is allowed because they report none.
    account: {
      accountLinking: {
        enabled: true,
        trustedProviders: ["discord", "apple", "google"],
        allowDifferentEmails: true,
        requireLocalEmailVerified: false,
      },
    },
    databaseHooks: {
      account: {
        create: {
          before: linkingAccount,
          after: async (account, ctx: HookContext) => {
            // Apple and Google rows exist only through a link the person asked for, so each one is an added method.
            if (
              account.providerId !== "apple" &&
              account.providerId !== "google"
            )
              return;
            // A request's row whose origin cannot be read is never left usable: it is removed and the link fails. The server's own writes carry no request.
            const state = ctx
              ? await getOAuthState().catch(() => null)
              : undefined;
            if (ctx && !state?.link) {
              // Marked first, so a row that cannot be deleted stays unusable until the purge.
              await markUnconfirmed(env, account, "unreadable");
              await env.ACCOUNTS.prepare(`DELETE FROM "account" WHERE "id" = ?`)
                .bind(account.id)
                .run()
                .catch(() => undefined);
              throw new Error("link state unreadable");
            }
            // From an app's sheet the row waits for the app's web view, which records the added method when it confirms.
            if (typeof state?.sheet === "string")
              return markUnconfirmed(env, account, state.sheet);
            await recordEvent(env, {
              accountId: account.userId,
              actorAccountId: account.userId,
              kind: "method-added",
              guildId: null,
              method: account.providerId,
            }).run();
          },
        },
        update: { before: updatingAccount },
      },
      user: {
        create: { before: creatingUser },
        update: { before: updatingUser },
      },
      session: {
        create: {
          before: (session, ctx) => startingSession(env, session, ctx),
        },
        update: { before: renewingSession },
      },
    },
    advanced: {
      cookiePrefix: "sharpen",
      useSecureCookies: true,
      crossSubDomainCookies: { enabled: Boolean(domain), domain },
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
    },
    // Only demo accounts have passwords; the library's own email sign-in stays off and `/sign-in/username` does not consult the switch.
    emailAndPassword: {
      enabled: false,
      password: { hash: hashPassword, verify: verifyPassword },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        // A team signing in from one rink's Wi-Fi shares an IP, so Discord's start and return get room.
        "/sign-in/social": { window: 60, max: 30 },
        "/callback/discord": { window: 60, max: 30 },
        // Each Apple return makes two outbound calls, so it is limited as Discord's is.
        "/callback/apple": { window: 60, max: 30 },
        "/callback/google": { window: 60, max: 30 },
        "/sign-in/username": { window: 300, max: 5 },
      },
    },
    disabledPaths: DISABLED_PATHS,
    // `/error` is not served: a failure the library meets before it can read the state lands on the sign-in finish route.
    onAPIError: { errorURL: FINISH_PATH },
    socialProviders: socialProvidersFor(env),
    telemetry: { enabled: false },
    plugins: [
      username({
        usernameValidator: isDemoUsername,
        maxUsernameLength: 254,
      }),
      bearer({ requireSignature: true }),
      sharpenSessions(),
      accountEvents(),
      emailRequests(),
      ...(appleReady(env) ? [appleSignIn(env)] : []),
    ],
  } satisfies BetterAuthOptions;
}
