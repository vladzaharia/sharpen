import { ChevronRight } from "lucide-react";
import type { Plan } from "../../../src/mobile/model";
import { useSessionClock } from "../../session-clock";
import { usePageDetail } from "../../use-page-search";
import { useWorkspace } from "../../workspace";
import styles from "./device.css?url";
import { PreferenceSheet } from "./phone";
import { type Phone, usePhone } from "./phone-state";
import { type CalendarTarget, calendarPlan } from "./plans";

export function CalendarTrip(target: CalendarTarget) {
  const phone = usePhone();
  const { guild } = useWorkspace();
  const plan = phone && calendarPlan(phone, guild, target);
  if (!plan || !phone?.snapshot) return null;
  return <TripRow phone={phone} plan={plan} expires={phone.snapshot.expires} />;
}

function TripRow({
  phone,
  plan,
  expires,
}: {
  phone: Phone;
  plan: Plan;
  expires: number;
}) {
  const { serverClock } = useWorkspace();
  const detail = usePageDetail("preference", ["trip"]);
  const until = Math.min(expires, plan.start) / 1000;
  const now = useSessionClock([{ startsAt: until }], plan.zone, serverClock);
  if (now >= until) return null;

  const steps: [string, number | undefined][] = [
    ["Leave", plan.leave],
    ["Arrive", plan.arrive],
    ["Dressed", plan.dress !== plan.start ? plan.dress : undefined],
    ["Ice", plan.start],
  ];
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: plan.zone,
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  });
  const times = steps.flatMap(([label, at]) => {
    if (at === undefined) return [];
    const { weekday, hour, minute, dayPeriod } = Object.fromEntries(
      format.formatToParts(at).map(({ type, value }) => [type, value]),
    );
    return [{ label, at, weekday, dayPeriod, time: `${hour}:${minute}` }];
  });
  // Only the day or period that changes needs repeating in the row.
  const midnight = new Set(times.map((t) => t.weekday)).size > 1;
  const period = midnight || new Set(times.map((t) => t.dayPeriod)).size > 1;
  return (
    <>
      <link rel="stylesheet" href={styles} precedence="trip" />
      <button
        type="button"
        className="calendar-trip"
        aria-haspopup="dialog"
        aria-label={`Trip, ${times.map(({ label, at }) => `${label} ${format.format(at)}`).join(", ")}`}
        onClick={() => detail.open("trips", { trip: plan.id })}
      >
        <span className="calendar-trip-times">
          {times.map(({ label, at, time, weekday, dayPeriod }) => (
            <span key={label}>
              <span>{label}</span>
              <time dateTime={new Date(at).toISOString()}>
                {time}
                {period && (
                  <small>
                    {midnight && `${weekday} `}
                    {dayPeriod}
                  </small>
                )}
              </time>
            </span>
          ))}
        </span>
        <ChevronRight size={16} aria-hidden />
      </button>
      {detail.value?.split(".")[0] === "trips" && (
        <PreferenceSheet
          phone={phone}
          page="trips"
          chosen={plan.id}
          close={detail.close}
        />
      )}
    </>
  );
}
