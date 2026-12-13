import { Temporal } from "@js-temporal/polyfill";
import { ICE_DATE_RANGE } from "../copy";
import { InputError } from "../errors";

const dateOf = (epoch: number, zone: string) =>
  Temporal.Instant.fromEpochMilliseconds(epoch * 1000)
    .toZonedDateTimeISO(zone)
    .toPlainDate();

const instantOf = (date: Temporal.PlainDate, zone: string) =>
  Math.floor(date.toZonedDateTime(zone).epochMilliseconds / 1000);

const plain = (value: string) => {
  try {
    return Temporal.PlainDate.from(value, { overflow: "reject" });
  } catch {
    throw new InputError(ICE_DATE_RANGE);
  }
};

/** A bounded run of club dates, including short and long civil days. */
export function scheduleRange(
  ctx: { now: number; zone: string },
  params: { from?: string; to?: string },
) {
  for (const day of [params.from, params.to])
    if (
      day !== undefined &&
      (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day))
    )
      throw new InputError(ICE_DATE_RANGE);
  const today = dateOf(ctx.now, ctx.zone);
  const from = params.from ? plain(params.from) : today;
  const to = params.to ? plain(params.to) : from.add({ days: 13 });
  if (
    Temporal.PlainDate.compare(from, to) > 0 ||
    from.until(to, { largestUnit: "days" }).days >= 8 * 7
  )
    throw new InputError(ICE_DATE_RANGE);
  return {
    from: from.toString(),
    to: to.toString(),
    start: instantOf(from, ctx.zone),
    end: instantOf(to.add({ days: 1 }), ctx.zone),
  };
}
