import { Temporal } from "@js-temporal/polyfill";

export const REPORT_PERIODS = ["month", "season"] as const;
export type ReportPeriod = (typeof REPORT_PERIODS)[number];
export const reportPeriod = (value: unknown) =>
  REPORT_PERIODS.find((period) => period === value);

/** A hockey season runs from September to the end of August. */
const SEASON_STARTS = 9;

/** The calendar month or season that holds `at`, in the server's zone: from, and up to but not `to`. */
export function periodRange(period: ReportPeriod, at: number, zone: string) {
  const day = Temporal.Instant.fromEpochMilliseconds(at)
    .toZonedDateTimeISO(zone)
    .toPlainDate();
  const first =
    period === "month"
      ? day.with({ day: 1 })
      : Temporal.PlainDate.from({
          year: day.month >= SEASON_STARTS ? day.year : day.year - 1,
          month: SEASON_STARTS,
          day: 1,
        });
  const next = first.add(period === "month" ? { months: 1 } : { years: 1 });
  return {
    from: first.toZonedDateTime(zone).epochMilliseconds,
    to: next.toZonedDateTime(zone).epochMilliseconds,
  };
}
