import { InputError } from "../errors";
import {
  mergeProgress,
  TOUR_STATUSES,
  type TourProgress,
  type TourStatus,
  tourById,
} from "./tours";

type Sql = Pick<SqlStorage, "exec">;

/** One person's stored progress, by tour id. */
export function readTourProgress(
  sql: Sql,
  discordId: string,
): Record<string, TourProgress> {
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
      .map((row) => [
        row.tour_id,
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
 * always the caller's own; a lower status or an earlier version never replaces what is stored.
 */
export function writeTourProgress(
  sql: Sql,
  discordId: string,
  payload: Record<string, unknown>,
  now: number,
): { tour: string; progress: TourProgress } {
  const tour = tourById(payload.tour);
  if (!tour) throw new InputError("That tour isn’t available.");
  if (!TOUR_STATUSES.includes(payload.status as TourStatus))
    throw new InputError("Couldn’t save that. Try again.");
  if (
    !whole(payload.step, tour.steps.length - 1) ||
    !whole(payload.version, 1_000_000) ||
    payload.version === 0
  )
    throw new InputError("Couldn’t save that. Try again.");
  const stored = readTourProgress(sql, discordId)[tour.id];
  const progress = mergeProgress(stored, {
    status: payload.status as TourStatus,
    step: payload.step as number,
    version: payload.version as number,
    updatedAt: now,
  });
  if (progress !== stored)
    sql.exec(
      `INSERT INTO tour_progress (discord_id, tour_id, status, step, version, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (discord_id, tour_id) DO UPDATE SET status = excluded.status, step = excluded.step, version = excluded.version, updated_at = excluded.updated_at`,
      discordId,
      tour.id,
      progress.status,
      progress.step,
      progress.version,
      progress.updatedAt,
    );
  return { tour: tour.id, progress };
}
