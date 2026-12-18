import { PLACEHOLDER_EMAIL_DOMAIN } from "./lifetimes.ts";

/** Demo usernames are email-shaped. The operator script loads this file under Node, so imports carry their extension. */
const USERNAME_PATTERN = /^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const PLACEHOLDER_SUFFIX = `@${PLACEHOLDER_EMAIL_DOMAIN}`;

/** A username that is never a person's placeholder address: the sign-in must not reach a person's row. */
export const isDemoUsername = (value: string): boolean =>
  value.length <= 254 &&
  USERNAME_PATTERN.test(value) &&
  !value.toLowerCase().endsWith(PLACEHOLDER_SUFFIX);
