import { InputError } from "../errors";
import { NEWS, type NewsApp, newsId } from "./news";
import {
  KNOWN_TOURS,
  mergeProgress,
  TOUR_STATUSES,
  type TourDescriptor,
  type TourProgress,
  type TourStatus,
  tourById,
} from "./tours";

type Sql = Pick<SqlStorage, "exec">;

/** "Got it" on What's new is kept as a tour record: the app's news number, done. Not a tour, so
 * it stays out of `KNOWN_TOURS` and of every list of tours. */
export const NEWS_RECORDS: readonly TourDescriptor[] = Object.entries(NEWS).map(
  ([app, { version }]) =>
    ({
      id: newsId(app as NewsApp),
      version,
      steps: [{}],
    }) as unknown as TourDescriptor,
);

/** Retain original IDs for unscoped progress. A team or player belongs to the
 * authenticated Workshop, never to a client-supplied row identifier. */
const storedId = (id: string, scope?: string) =>
  scope ? JSON.stringify([id, scope]) : id;

/** One person's stored progress, by tour id. */
export function readTourProgress(
  sql: Sql,
  discordId: string,
  available: readonly TourDescriptor[] = KNOWN_TOURS,
  scope?: string | ((tour: TourDescriptor) => string | undefined),
): Record<string, TourProgress> {
  const ids = new Map(
    available.map((tour) => [
      storedId(tour.id, typeof scope === "function" ? scope(tour) : scope),
      tour.id,
    ]),
  );
  return Object.fromEntries(
    sql
      .exec<{
        tour_id: string;
        status: TourStatus;
        step: number;
        version: number;
        updated_at: number;
      }>(
        "SELECT tour_id, status, step, version, updated_at FROM tour_progress WHERE discord_id = ?",
        discordId,
      )
      .toArray()
      .filter((row) => ids.has(row.tour_id))
      .map((row) => [
        ids.get(row.tour_id) as string,
        {
          status: row.status,
          step: row.step,
          version: row.version,
          updatedAt: row.updated_at,
        },
      ]),
  );
}

const whole = (value: unknown, max: number) =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= 0 &&
  value <= max;

/**
 * Records the caller's progress on one tour, inside the caller's transaction. The row is
 * always the caller's own; a lower status or an earlier version never replaces what is stored,
 * and a version above the tour's own is refused, so it can never block a later bump.
 */
export function writeTourProgress(
  sql: Sql,
  discordId: string,
  payload: Record<string, unknown>,
  now: number,
  tours: readonly TourDescriptor[] = KNOWN_TOURS,
  scope?: string,
): { tour: string; progress: TourProgress } {
  const tour = tourById(payload.tour, tours);
  if (!tour) throw new InputError("That tour isn’t available.");
  if (!TOUR_STATUSES.includes(payload.status as TourStatus))
    throw new InputError("Couldn’t save that. Try again.");
  if (!whole(payload.version, tour.version) || payload.version === 0)
    throw new InputError("This page is out of date.");
  // An older tab's step belongs to its own version's steps: keep it in range of this one's.
  if (!whole(payload.step, Number.MAX_SAFE_INTEGER))
    throw new InputError("Couldn’t save that. Try again.");
  if (
    payload.version === tour.version &&
    (payload.step as number) >= tour.steps.length
  )
    throw new InputError("Couldn’t save that. Try again.");
  const stored = readTourProgress(sql, discordId, [tour], scope)[tour.id];
  const progress = mergeProgress(stored, {
    status: payload.status as TourStatus,
    step: Math.min(payload.step as number, tour.steps.length - 1),
    version: payload.version as number,
    updatedAt: now,
  });
  if (progress !== stored)
    sql.exec(
      `INSERT INTO tour_progress (discord_id, tour_id, status, step, version, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (discord_id, tour_id) DO UPDATE SET status = excluded.status, step = excluded.step, version = excluded.version, updated_at = excluded.updated_at`,
      discordId,
      storedId(tour.id, scope),
      progress.status,
      progress.step,
      progress.version,
      progress.updatedAt,
    );
  return { tour: tour.id, progress };
}
