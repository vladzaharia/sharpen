import type { AppId } from "../../src/core/app-names";
import { gameDateTime } from "../../src/core/game-clock";
import { DEFAULT_TIMEZONE } from "../../src/zones";
import { type ServerClock, serverNowMs } from "../server-clock";

function runDay(timeZone = DEFAULT_TIMEZONE, sample?: ServerClock) {
  return gameDateTime(serverNowMs(sample) / 1000, timeZone)
    .toPlainDate()
    .toString();
}

/** One run per app, person and server, valid for the local day it was chosen. */
export const runKey = (app: AppId, person: string, guild: string) =>
  `sharpen-run:${app}:${person}:${guild}`;

export function rememberRun<T>(
  key: string,
  target?: T,
  timeZone?: string,
  sample?: ServerClock,
) {
  try {
    if (target)
      localStorage.setItem(
        key,
        JSON.stringify({ day: runDay(timeZone, sample), target }),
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
  sample?: ServerClock,
): T | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    if (saved?.day === runDay(timeZone, sample)) return accept(saved.target);
  } catch {
    /* An absent or expired run returns to setup. */
  }
}
