import { ACCESS_ERRORS } from "../src/copy";

/**
 * The refusals that take access away, by the code the server gives them. A
 * refusal with any other code is one that may pass: Teams switched off, a
 * time-out or screening in Discord, or a code this page does not know yet. It
 * hides what was read, deletes nothing and holds what waits.
 */
const LOST = new Set([
  "not-member",
  "not-captain",
  "rally-seat",
  "unknown-game",
]);

type Refusal = { status?: number; code?: string; message?: string };

/** A page whose token is out of date says nothing about access. */
export const isStale = ({ code, message }: Refusal) =>
  code === "stale-page" || message === ACCESS_ERRORS.stale;

/** A 403 or 404 that may pass by itself. */
export const mayPass = (refusal: Refusal) =>
  (refusal.status === 403 || refusal.status === 404) &&
  !isStale(refusal) &&
  refusal.code !== undefined &&
  !LOST.has(refusal.code);
