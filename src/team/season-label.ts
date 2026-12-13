import { Temporal } from "@js-temporal/polyfill";
import { DEFAULT_ZONE, sourceOf } from "./league/sources";
import type { SeasonRow } from "./season";

export const seasonKey = (
  row: Pick<SeasonRow, "provider" | "league_ref" | "season_ref">,
) => `${row.provider}:${row.league_ref}:${row.season_ref}`;

export const seasonPath = (
  row: Pick<SeasonRow, "provider" | "league_ref" | "season_ref">,
) =>
  `/league/seasons/${encodeURIComponent(row.season_ref)}?season=${encodeURIComponent(seasonKey(row))}`;

/** A season's name: manager choice, then a verified source label, then the schedule. */
export function seasonName(
  row: Pick<SeasonRow, "name" | "first_game_at" | "season_ref"> & {
    provider?: string;
    source_name?: string;
  },
): string {
  if (row.name.trim()) return row.name.trim();
  if (row.source_name?.trim()) return row.source_name.trim();
  if (row.first_game_at === null) return `Season ${row.season_ref}`;
  const date = Temporal.Instant.fromEpochMilliseconds(row.first_game_at * 1000)
    .toZonedDateTimeISO(sourceOf(row.provider ?? "")?.zone ?? DEFAULT_ZONE)
    .toPlainDate();
  const month = date.month;
  // December's games belong to the winter that ends in the next year.
  if (month === 12) return `Winter ${date.year + 1}`;
  if (month <= 2) return `Winter ${date.year}`;
  if (month <= 5) return `Spring ${date.year}`;
  if (month <= 8) return `Summer ${date.year}`;
  return `Fall ${date.year}`;
}
