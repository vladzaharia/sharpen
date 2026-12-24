import { waitUntil } from "cloudflare:workers";
import type { Env } from "../env";
import { type AppMinimum, isBuild, isDay, startOfDay } from "./app-versions";

const FRESH_MS = 60_000;
/** The longest a request waits for the setting. */
const WAIT_MS = 1000;
/** With no good read for this long, the last value is dropped and everyone is let in. */
const TRUSTED_MS = 3_600_000;
/** A read still unanswered after this long is given up on and made again. */
const STUCK_MS = 10_000;

/** `at` is the last try, `good` the last read that answered. */
let kept: { at: number; good: number; rows: AppMinimum[] } | undefined;
let pending: { at: number; read: Promise<void> } | undefined;

const trusted = () =>
  kept && Date.now() - kept.good < TRUSTED_MS ? kept.rows : [];
const unanswered = () => ({
  at: Date.now(),
  good: kept?.good ?? 0,
  rows: kept?.rows ?? [],
});

/** Drops what this instance holds, so the next request reads again. */
export function forgetMinimums() {
  kept = undefined;
  pending = undefined;
}

/**
 * The minimums as this instance last read them: one shared read a minute. A read that fails or is
 * slow leaves the last good value for up to an hour, and with none everyone is let in.
 */
async function minimums(env: Env): Promise<AppMinimum[]> {
  const now = Date.now();
  if (kept && now - kept.at < FRESH_MS) return trusted();
  if (!pending || now - pending.at >= STUCK_MS) {
    const mine = { at: now, read: Promise.resolve() };
    pending = mine;
    mine.read = (async () => {
      let rows: AppMinimum[] | undefined;
      try {
        rows = [
          ...(await env.WORKSHOPS.getByName(
            "member-directory",
          ).platformMinimums()),
        ];
      } catch {
        console.error(JSON.stringify({ event: "app_minimums_unread" }));
      }
      // A save since it began, or a newer read, makes this one out of date.
      if (pending !== mine) return;
      pending = undefined;
      kept = rows
        ? { at: Date.now(), good: Date.now(), rows }
        : unanswered();
    })();
    waitUntil(mine.read);
  }
  const current = pending;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = await Promise.race([
    current?.read.then(() => false),
    new Promise<boolean>((done) => {
      timer = setTimeout(() => done(true), WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
  // Later requests go on with the last value instead of each waiting in turn.
  if (late && pending === current) kept = unanswered();
  return trusted();
}

async function minimum(env: Env, app: string, system: string) {
  const row = (await minimums(env)).find(
    (item) => item?.app === app && item.system === system,
  );
  // A setting that cannot be read as one stops nobody.
  return row && isBuild(row.build) && (row.day === null || isDay(row.day))
    ? row
    : undefined;
}

/** The oldest build of one app on one system that may still be used; null lets every build in. */
export async function oldestBuild(
  env: Env,
  product: string,
  platform: string,
): Promise<number | null> {
  const row = await minimum(env, product, platform);
  if (!row) return null;
  if (!row.day || Date.now() >= startOfDay(row.day)) return row.build;
  // Until the planned day, the minimum already in force stays.
  return isBuild(row.held) ? row.held : null;
}

/** The day this build stops working, while that day is still ahead. */
export async function updateBy(
  env: Env,
  product: string,
  platform: string,
  build: number | null,
): Promise<string | null> {
  const row = await minimum(env, product, platform);
  return row?.day &&
    (build ?? 0) < row.build &&
    Date.now() < startOfDay(row.day)
    ? row.day
    : null;
}
