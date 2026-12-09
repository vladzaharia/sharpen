import { Temporal } from "@js-temporal/polyfill";
import { InputError } from "./errors";
import { DEFAULT_TIMEZONE } from "./zones";

export function parseLocalTime(
  input: string,
  timezone = DEFAULT_TIMEZONE,
): number {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(input)) {
    throw new InputError(
      "Use YYYY-MM-DD for the date and HH:mm (24-hour time) for the time.",
    );
  }
  try {
    const time = Temporal.ZonedDateTime.from(
      `${input.replace(" ", "T")}[${timezone}]`,
      {
        disambiguation: "reject",
        overflow: "reject",
      },
    );
    return Math.floor(time.epochMilliseconds / 1000);
  } catch {
    throw new InputError(
      "That date or time is invalid or ambiguous during the daylight-saving change. Choose another time.",
    );
  }
}
