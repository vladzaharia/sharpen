import { useSyncExternalStore } from "react";
import { rememberedFor } from "../../../shell/memory";
import { STRIDE_SEEN } from "../../device/privacy";

/* The latest film this person marked seen, by the date of its session. Kept on this device only:
 * one for each person, server and team. */

const watchers = new Set<() => void>();
const key = (team: string) => `${STRIDE_SEEN}${rememberedFor()}:${team}`;
const watch = (watcher: () => void) => {
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
  };
};

function read(team: string) {
  try {
    return localStorage.getItem(key(team));
  } catch {
    return null;
  }
}

export function markSeen(team: string, date: string | null) {
  try {
    if (date === null) localStorage.removeItem(key(team));
    else localStorage.setItem(key(team), date);
  } catch {
    // A device that keeps nothing keeps the film up.
  }
  for (const watcher of [...watchers]) watcher();
}

export const useSeenFilm = (team: string | undefined) =>
  useSyncExternalStore(
    watch,
    () => (team ? read(team) : null),
    () => null,
  );
