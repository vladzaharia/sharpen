import type { Game } from "../ops";

/** Alerts this person dismissed on this device, per server and game; the alert stays open for everyone else. Entries older than 30 days are dropped on the next dismissal. */
const DISMISSED = "sharpen-gameday-dismissed:";
const DISMISSED_DAYS = 30;
const keyOf = (game: Game) =>
  `${DISMISSED}${game.guildId}:${game.viewer.discordId}:${game.id}`;
const read = (key: string) =>
  JSON.parse(localStorage.getItem(key) ?? "null") as {
    ids?: string[];
    at?: number;
  } | null;

export function readDismissed(game: Game) {
  try {
    return new Set<string>(read(keyOf(game))?.ids ?? []);
  } catch {
    return new Set<string>();
  }
}
export function writeDismissed(game: Game, ids: Set<string>) {
  const now = Date.now();
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(DISMISSED)) continue;
    try {
      const at = read(key)?.at;
      if (typeof at !== "number" || now - at > DISMISSED_DAYS * 86_400_000)
        localStorage.removeItem(key);
    } catch {
      localStorage.removeItem(key);
    }
  }
  localStorage.setItem(keyOf(game), JSON.stringify({ ids: [...ids], at: now }));
}
