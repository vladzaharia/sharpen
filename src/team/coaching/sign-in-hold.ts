/** LiveBarn has one account for the whole installation. Once it refuses that
 * sign-in, nobody tries again until the next morning, so that it is not locked. */
import { Temporal } from "@js-temporal/polyfill";
import type { Env } from "../../env";

const zone = "America/Los_Angeles";

/** This many passwords sent without a yes or no in one day, and it is over until the next. */
export const unansweredLimit = 3;

export const signInDay = (at: number) =>
  Temporal.Instant.fromEpochMilliseconds(at)
    .toZonedDateTimeISO(zone)
    .toPlainDate()
    .toString();

/** 6:00 AM of the day after `at`, both in milliseconds. */
export const nextSignIn = (at: number) => {
  const today = Temporal.Instant.fromEpochMilliseconds(at)
    .toZonedDateTimeISO(zone)
    .toPlainDate();
  return today
    .add({ days: 1 })
    .toZonedDateTime({ timeZone: zone, plainTime: "06:00" }).epochMilliseconds;
};

/** The last hold, so that a wait for film does not run out while it lasts. */
export const signInHold = (env: Pick<Env, "HONE_COORDINATOR">) =>
  env.HONE_COORDINATOR.getByName("installation").signInHold();

/** May we sign in to LiveBarn now? Ask before anything that would. */
export const maySignIn = (env: Pick<Env, "HONE_COORDINATOR">) =>
  env.HONE_COORDINATOR.getByName("installation").maySignIn();
