import { Temporal } from "@js-temporal/polyfill";
import { useEffect, useState } from "react";
import { defaultZone } from "./date-values.js";

/** Use a caller's sampled clock when supplied. The fallback reads wall time
 * again on wake instead of assuming an interval advanced by one tick. */
function useSeconds(now?: number, stop?: number) {
  const [local, setLocal] = useState<number | null>(null);
  useEffect(() => {
    if (now !== undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      clearTimeout(timer);
      const current = Date.now();
      const seconds = Math.floor(current / 1000);
      setLocal(seconds);
      if (!document.hidden && (stop === undefined || seconds < stop))
        timer = setTimeout(update, 1000 - (current % 1000));
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [now, stop]);
  return now ?? local;
}

type ClockProps = { now?: number; locale?: string };

export function RelativeTime({
  at,
  now,
  locale = "en-US",
  timeZone = defaultZone,
}: ClockProps & {
  at: number;
  timeZone?: string;
}) {
  const current = useSeconds(now);
  const absolute = new Date(at * 1000);
  const description = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(absolute);
  let text = description;
  if (current !== null) {
    const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
    const delta = at - current;
    const length = Math.abs(delta);
    const localDay = (seconds: number) =>
      Temporal.Instant.fromEpochMilliseconds(Math.floor(seconds * 1000))
        .toZonedDateTimeISO(timeZone)
        .toPlainDate();
    if (length < 60) text = format.format(Math.trunc(delta), "second");
    else if (length < 3600)
      text = format.format(Math.trunc(delta / 60), "minute");
    else if (length < 12 * 3600)
      text = format.format(Math.trunc(delta / 3600), "hour");
    else {
      const days = localDay(at).since(localDay(current)).days;
      text = days
        ? format.format(days, "day")
        : format.format(Math.trunc(delta / 3600), "hour");
    }
  }
  return (
    <time dateTime={absolute.toISOString()} title={description}>
      {text}
    </time>
  );
}

export function Timer(
  props: ClockProps & { label: string } & (
      | { until: number; since?: never }
      | { since: number; until?: never }
    ),
) {
  const current = useSeconds(props.now, props.until);
  const seconds =
    current === null
      ? null
      : Math.max(
          0,
          props.until !== undefined
            ? Math.ceil(props.until - current)
            : Math.floor(current - props.since),
        );
  const number = (value: number, digits: 1 | 2) =>
    value.toLocaleString(props.locale ?? "en-US", {
      useGrouping: false,
      minimumIntegerDigits: digits,
    });
  return (
    <span role="timer" aria-label={props.label} className="ui-time-counter">
      {seconds === null ? (
        "—"
      ) : (
        <>
          {number(Math.floor(seconds / 60), 1)}:{number(seconds % 60, 2)}
        </>
      )}
    </span>
  );
}
