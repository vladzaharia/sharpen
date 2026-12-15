/** Demo usernames are email-shaped. No imports: the operator script loads this file under Node. */
const USERNAME_PATTERN = /^[a-z0-9._%+@-]{3,254}$/i;

export const isDemoUsername = (value: string): boolean =>
  USERNAME_PATTERN.test(value);
