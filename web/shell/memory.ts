import { useCallback, useSyncExternalStore } from "react";

const kept = new Map<string, unknown>();
const watchers = new Set<() => void>();
const forgetters = new Set<() => void>();
let owner: string | undefined;

const changed = () => {
  for (const watcher of [...watchers]) watcher();
};
const watch = (watcher: () => void) => {
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
  };
};

/** Another person or server starts with nothing. Call it before their first page is drawn; that
 * page is mounted anew, so nobody has to be told. */
export function rememberFor(next: string) {
  if (next === owner) return;
  owner = next;
  kept.clear();
  for (const forget of [...forgetters]) forget();
}

/** For words and answers a page keeps in a store of its own: they go when
 * another person or server starts. */
export function onNewPerson(forget: () => void) {
  forgetters.add(forget);
  return () => {
    forgetters.delete(forget);
  };
}

/** The server and person whose state this is. */
export const rememberedFor = () => owner;

/** State that is still there when the person comes back to a place: the open job, the week, a
 * filter. It lasts until the app is loaded again and is never written to the device. */
export function useRemembered<Value>(
  key: string,
  initial: Value,
): [Value, (next: Value | ((before: Value) => Value)) => void] {
  // Each key is read and written with one type, by the place that owns it.
  const read = () => (kept.has(key) ? (kept.get(key) as Value) : initial);
  const value = useSyncExternalStore(watch, read, () => initial);
  const set = useCallback(
    (next: Value | ((before: Value) => Value)) => {
      const before = kept.has(key) ? (kept.get(key) as Value) : initial;
      const after =
        typeof next === "function"
          ? (next as (before: Value) => Value)(before)
          : next;
      if (kept.has(key) && Object.is(after, before)) return;
      kept.set(key, after);
      changed();
    },
    [key, initial],
  );
  return [value, set];
}
