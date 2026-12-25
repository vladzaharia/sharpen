export type Audience = "activity" | "review" | "link";

export const PERSON_SESSION_SECONDS = 2_592_000;
export const DEMO_SESSION_SECONDS = 43_200;
export const ACTIVITY_SESSION_SECONDS = 3_600;
export const SESSION_UPDATE_AGE_SECONDS = 86_400;
export const COOKIE_CACHE_SECONDS = 30;
export const PLACEHOLDER_EMAIL_DOMAIN = "discord.placeholder.invalid";
export const EMAIL_REQUEST_SECONDS = 600;
/** The one wait every refused sign-in shows, whatever refused it: a wait worked out from the requests would tell a stranger when an address was last used. */
export const SIGN_IN_WAIT_SECONDS = 900;
export const LINK_SESSION_SECONDS = 600;
/** How long an identity linked from an app's sheet waits for that app's web view to confirm it. */
export const UNCONFIRMED_LINK_SECONDS = 600;
/** How long a link ticket can be spent after the web view asked for it. */
export const LINK_TICKET_SECONDS = 60;
/** Every placeholder domain ends so; such an address is never mailed. */
export const OAUTH_PLACEHOLDER_SUFFIX = ".placeholder.invalid";

/** How a session started. */
export type SignInMethodUsed =
  "discord" | "apple" | "google" | "email" | "password";

/** How long a session of this audience lasts, in seconds. A person has no audience. */
export function lifetimeOf(audience: Audience | null | undefined): number {
  if (audience === "review") return DEMO_SESSION_SECONDS;
  if (audience === "activity") return ACTIVITY_SESSION_SECONDS;
  if (audience === "link") return LINK_SESSION_SECONDS;
  return PERSON_SESSION_SECONDS;
}
