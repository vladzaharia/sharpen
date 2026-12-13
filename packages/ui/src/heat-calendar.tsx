import type { CSSProperties } from "react";
import {
  amount,
  extent,
  type Format,
  fraction,
  percent,
  recorded,
  type Samples,
} from "./chart-data.js";
import { plainDate } from "./date-values.js";

export function HeatCalendar({
  label,
  start,
  values,
  firstDayOfWeek = 1,
  locale = "en-US",
  formatValue,
  empty = "No data.",
}: {
  label: string;
  /** Inclusive first local day. */
  start: string;
  values: Samples;
  /** Sunday or Monday. */
  firstDayOfWeek?: 0 | 1;
  locale?: string;
  formatValue?: Format;
  empty?: string;
}) {
  const first = plainDate(start);
  if (!first || !values.length) return <p>{empty}</p>;
  const bounds = extent(values);
  const pad = (first.dayOfWeek - firstDayOfWeek + 7) % 7;
  const startOfWeek = first.subtract({ days: pad });
  const nWeeks = Math.ceil((pad + values.length) / 7);
  const dateText = (day: typeof startOfWeek) =>
    day.toLocaleString(locale, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  const end = first.add({ days: values.length - 1 });
  const days = Array.from({ length: 7 }, (_, i) =>
    startOfWeek.add({ days: i }),
  );
  return (
    <figure aria-label={label} className="ui-heat">
      <figcaption>
        {dateText(first)} – {dateText(end)}
      </figcaption>
      <table aria-label={label}>
        <thead>
          <tr>
            {days.map((day) => (
              <th key={day.dayOfWeek} scope="col">
                <span className="sr-only">
                  {day.toLocaleString(locale, { weekday: "long" })}
                </span>
                <span aria-hidden>
                  {day.toLocaleString(locale, { weekday: "narrow" })}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: nWeeks }, (_, i) => {
            const week = startOfWeek.add({ weeks: i });
            return (
              <tr key={week.toString()}>
                {days.map((d, j) => {
                  const offset = i * 7 + j - pad;
                  if (offset < 0 || offset >= values.length)
                    return <td key={d.dayOfWeek} />;
                  const value = values[offset];
                  const day = week.add({ days: j });
                  const heat = recorded(value)
                    ? fraction(value, bounds.min, bounds.max)
                    : 0;
                  return (
                    <td
                      key={d.dayOfWeek}
                      style={
                        { "--ui-heat": percent(heat * 100) } as CSSProperties
                      }
                    >
                      <time dateTime={day.toString()}>
                        <span aria-hidden>{day.day}</span>
                        <span className="sr-only">{dateText(day)}</span>
                      </time>
                      {recorded(value) ? (
                        <strong>{amount(value, formatValue)}</strong>
                      ) : (
                        <span>
                          <span aria-hidden>—</span>
                          <span className="sr-only">No data</span>
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </figure>
  );
}
