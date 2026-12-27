import { preferenceKey, readPreferences } from "../../../src/mobile/planner";

type Store = Pick<Storage, "length" | "key" | "getItem" | "setItem">;

// The OS permission belongs to the app. Never infer the current player's
// consent to compare private appointments from an earlier person's sign-in.
export function forgetCalendarChecks(storage: Store, scope?: string) {
  const prefix = preferenceKey("player", "");
  const keys = scope
    ? [preferenceKey("player", scope)]
    : Array.from({ length: storage.length }, (_, i) => storage.key(i));
  for (const key of keys) {
    if (
      !key?.startsWith(prefix) ||
      !/^[a-f0-9]{32}$/.test(key.slice(prefix.length))
    )
      continue;
    const value = readPreferences(storage.getItem(key), "player");
    if (value.check || value.protect)
      storage.setItem(
        key,
        JSON.stringify({ ...value, check: false, protect: false }),
      );
  }
}

/** What each account's trips were called, so one that is gone can still be named. */
export const TRIP_NAMES = "sharpen-trip-names:";
/** What the phone did for each account, to offer again after a sign-in. */
export const WAS_ON = "sharpen-was-on:";

type Kept = Pick<Storage, "length" | "key" | "removeItem">;

/** Without a scope, everyone's. */
function forget(storage: Kept, prefix: string, scope?: string) {
  for (let i = storage.length - 1; i >= 0; i--) {
    const key = storage.key(i);
    if (scope ? key === prefix + scope : key?.startsWith(prefix))
      storage.removeItem(key as string);
  }
}
export const forgetTripNames = (storage: Kept, scope?: string) =>
  forget(storage, TRIP_NAMES, scope);
export const forgetWasOn = (storage: Kept, scope?: string) =>
  forget(storage, WAS_ON, scope);

/** The app is about to turn everything off: what was on is now only remembered. */
export function markTurnedOff(storage: Store) {
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(WAS_ON)) continue;
    try {
      const was = JSON.parse(storage.getItem(key) ?? "");
      storage.setItem(key, JSON.stringify({ ...was, off: true }));
    } catch {
      // A record that doesn't read offers nothing.
    }
  }
}

/** Deleting the account takes what the phone remembers of it. */
export function forgetForDeletion() {
  try {
    forgetWasOn(localStorage);
    forgetTripNames(localStorage);
  } catch {
    // Unavailable web storage holds nothing to forget.
  }
}

/** Where Next keeps the team it asks for first, one key for each person. */
export const STRIDE_TEAM = "sharpen-stride-team:";

/** Where Next keeps the film a person marked seen. Forgotten with the teams. */
export const STRIDE_SEEN = "sharpen-stride-seen:";

export function forgetStrideTeams(
  storage: Pick<Storage, "length" | "key" | "removeItem">,
) {
  for (let i = storage.length - 1; i >= 0; i--) {
    const key = storage.key(i);
    if (key?.startsWith(STRIDE_TEAM) || key?.startsWith(STRIDE_SEEN))
      storage.removeItem(key);
  }
}

/** Where My apps keeps the colors of its reader's sweater. `public/asset-guard.js` reads it too. */
export const HOME_CLOTH = "sharpen-cloth";

/** Which training place the bar showed last. `public/asset-guard.js` reads it too. */
export const BAR_TRAINING = "sharpen-training";
