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

/** Without a scope, everyone's. */
export function forgetTripNames(
  storage: Pick<Storage, "length" | "key" | "removeItem">,
  scope?: string,
) {
  for (let i = storage.length - 1; i >= 0; i--) {
    const key = storage.key(i);
    if (scope ? key === TRIP_NAMES + scope : key?.startsWith(TRIP_NAMES))
      storage.removeItem(key as string);
  }
}

/** Where Next keeps the team it asks for first, one key for each person. */
export const STRIDE_TEAM = "sharpen-stride-team:";

export function forgetStrideTeams(
  storage: Pick<Storage, "length" | "key" | "removeItem">,
) {
  for (let i = storage.length - 1; i >= 0; i--) {
    const key = storage.key(i);
    if (key?.startsWith(STRIDE_TEAM)) storage.removeItem(key);
  }
}

/** Where My apps keeps the colors of its reader's sweater. `public/asset-guard.js` reads it too. */
export const HOME_CLOTH = "sharpen-cloth";
