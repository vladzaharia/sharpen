import { DEFAULT_TIMEZONE } from "../../src/zones";

export type AppId = "player" | "sharpening" | "gameday" | "dashboard";

function runDay(timeZone = DEFAULT_TIMEZONE) {
  return new Intl.DateTimeFormat("en-US", { timeZone }).format(Date.now());
}

/** One run per app, person and server, valid for the local day it was chosen. */
export const runKey = (app: AppId, person: string, guild: string) =>
  `sharpen-run:${app}:${person}:${guild}`;

export function rememberRun<T>(key: string, target?: T, timeZone?: string) {
  try {
    if (target)
      localStorage.setItem(
        key,
        JSON.stringify({ day: runDay(timeZone), target }),
      );
    else localStorage.removeItem(key);
  } catch {
    /* A run also works without browser storage. */
  }
}

/** The saved target of today's run, kept only when the app still accepts it. */
export function storedRun<T>(
  key: string,
  accept: (target: unknown) => T | undefined,
  timeZone?: string,
): T | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    if (saved?.day === runDay(timeZone)) return accept(saved.target);
  } catch {
    /* An absent or expired run returns to setup. */
  }
}
