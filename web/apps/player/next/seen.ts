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

function write(kept: string, date: string | null) {
  try {
    if (date === null) localStorage.removeItem(kept);
    else localStorage.setItem(kept, date);
  } catch {
    // A device that keeps nothing keeps the film up.
  }
  for (const watcher of [...watchers]) watcher();
}

/** Gives back its undo, which stays with this server also when another one is open by then. */
export function markSeen(team: string, date: string) {
  const kept = key(team);
  write(kept, date);
  return () => write(kept, null);
}

export const useSeenFilm = (team: string | undefined) =>
  useSyncExternalStore(
    watch,
    () => (team ? read(team) : null),
    () => null,
  );
