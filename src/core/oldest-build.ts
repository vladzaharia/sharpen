import { waitUntil } from "cloudflare:workers";
import type { Env } from "../env";
import { type AppMinimum, isBuild, isDay, startOfDay } from "./app-versions";

const FRESH_MS = 60_000;
/** The longest a request waits for the setting. */
const WAIT_MS = 1000;
/** A read still unanswered after this long is given up on and made again. */
const STUCK_MS = 10_000;

let kept: { at: number; rows: AppMinimum[] } | undefined;
let pending: { at: number; read: Promise<void> } | undefined;

/** Drops what this instance holds, so the next request reads again. */
export function forgetMinimums() {
  kept = undefined;
  pending = undefined;
}

/**
 * The minimums as this instance last read them: one shared read a minute. A read that fails or is
 * slow leaves the last value, and with none everyone is let in.
 */
async function minimums(env: Env): Promise<AppMinimum[]> {
  const now = Date.now();
  if (kept && now - kept.at < FRESH_MS) return kept.rows;
  if (!pending || now - pending.at >= STUCK_MS) {
    const read = (async () => {
      try {
        const rows =
          await env.WORKSHOPS.getByName("member-directory").platformMinimums();
        kept = { at: Date.now(), rows: [...rows] };
      } catch {
        kept = { at: Date.now(), rows: kept?.rows ?? [] };
        console.error(JSON.stringify({ event: "app_minimums_unread" }));
      }
      pending = undefined;
    })();
    pending = { at: now, read };
    waitUntil(read);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = await Promise.race([
    pending.read.then(() => false),
    new Promise<boolean>((done) => {
      timer = setTimeout(() => done(true), WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
  // Later requests go on with the last value instead of each waiting in turn.
  if (late) kept = { at: Date.now(), rows: kept?.rows ?? [] };
  return kept?.rows ?? [];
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
  if (!row || (row.day && Date.now() < startOfDay(row.day))) return null;
  return row.build;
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
