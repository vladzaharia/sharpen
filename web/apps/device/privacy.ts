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
