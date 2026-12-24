import { InputError } from "./errors.ts";
export const DEFAULT_TIMEZONE = "America/Los_Angeles";
export function timeZoneName(value: unknown) {
  if (
    typeof value === "string" &&
    value.length <= 64 &&
    (value === "UTC" ||
      /^[A-Za-z][A-Za-z0-9_+.-]*(\/[A-Za-z0-9_+.-]+)+$/.test(value))
  ) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return value;
    } catch {
      /* Ask for a named zone. */
    }
  }
  throw new InputError("Unknown time zone.");
}

/** A zone as people say it: "Pacific time", from its generic name, or its short name when the runtime has no generic one. */
export function zoneLabel(timeZone: string, at = Date.now()): string {
  const name = (style: "longGeneric" | "short") =>
    new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: style })
      .formatToParts(at)
      .find((part) => part.type === "timeZoneName")?.value;
  const generic = name("longGeneric");
  if (generic && /^[A-Za-z]+( [A-Za-z]+)* Time$/.test(generic))
    return generic.replace(/ Time$/, " time");
  return name("short") ?? timeZone;
}

/** The zone without the word "time", for a label that already says time: "Pacific", "Eastern". */
export const zoneName = (timeZone: string, at = Date.now()): string =>
  zoneLabel(timeZone, at).replace(/ time$/, "");

/** A zone as a choice in a long list: its city, then its name. */
export function zoneChoiceName(id: string) {
  const city = id.split("/").pop()?.replaceAll("_", " ") ?? id;
  if (id === "UTC") return "UTC";
  const part = new Intl.DateTimeFormat("en-US", {
    timeZone: id,
    timeZoneName: "longGeneric",
  })
    .formatToParts(0)
    .find((item) => item.type === "timeZoneName")?.value;
  return part ? `${city} · ${part}` : city;
}
