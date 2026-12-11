import { Temporal } from "@js-temporal/polyfill";

/** A region-named IANA zone (or UTC) that Temporal knows, in its canonical spelling; null for anything else, offsets and abbreviations included. */
export function ianaZone(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    value.length > 64 ||
    !(
      value === "UTC" ||
      /^[A-Za-z][A-Za-z0-9_+.-]*(\/[A-Za-z0-9_+.-]+)+$/.test(value)
    )
  )
    return null;
  try {
    return Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(value)
      .timeZoneId;
  } catch {
    return null;
  }
}
