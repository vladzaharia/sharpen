export type Audience = "activity" | "review";

export const PERSON_SESSION_SECONDS = 2_592_000;
export const DEMO_SESSION_SECONDS = 43_200;
export const ACTIVITY_SESSION_SECONDS = 3_600;
export const SESSION_UPDATE_AGE_SECONDS = 86_400;
export const COOKIE_CACHE_SECONDS = 30;
export const PLACEHOLDER_EMAIL_DOMAIN = "discord.placeholder.invalid";

/** How long a session of this audience lasts, in seconds. A person has no audience. */
export function lifetimeOf(audience: Audience | null | undefined): number {
  if (audience === "review") return DEMO_SESSION_SECONDS;
  if (audience === "activity") return ACTIVITY_SESSION_SECONDS;
  return PERSON_SESSION_SECONDS;
}
