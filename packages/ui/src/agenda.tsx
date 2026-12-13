import type { ReactNode } from "react";
import { defaultZone } from "./date-values.js";
import { Empty } from "./feedback.js";

export type AgendaEntry = {
  id: string;
  start: number;
  end?: number;
  content: ReactNode;
};

function instant(seconds: number) {
  return new Date(seconds * 1000).toISOString();
}

/** Sort by the instant. Include the ending date when an entry crosses midnight. */
export function Agenda({
  label,
  items,
  locale = "en-US",
  timeZone = defaultZone,
  empty = "No events.",
}: {
  label: string;
  items: readonly AgendaEntry[];
  locale?: string;
  timeZone?: string;
  empty?: ReactNode;
}) {
  const date = new Intl.DateTimeFormat(locale, {
    timeZone,
    dateStyle: "medium",
  });
  const time = new Intl.DateTimeFormat(locale, {
    timeZone,
    timeStyle: "short",
  });
  const days = new Map<string, AgendaEntry[]>();
  for (const item of [...items].sort((a, b) => a.start - b.start)) {
    const day = date.format(item.start * 1000);
    const list = days.get(day) ?? [];
    list.push(item);
    days.set(day, list);
  }
  if (!items.length) return <Empty>{empty}</Empty>;
  return (
    <section className="ui-agenda" aria-label={label}>
      {Array.from(days, ([day, entries]) => (
        <div key={day}>
          <strong>{day}</strong>
          <ol aria-label={day}>
            {entries.map(({ id, start, end, content }) => (
              <li key={id}>
                <span>
                  <time dateTime={instant(start)}>
                    {time.format(start * 1000)}
                  </time>
                  {end !== undefined && (
                    <>
                      {" – "}
                      <time dateTime={instant(end)}>
                        {date.format(end * 1000) !== day &&
                          `${date.format(end * 1000)} `}
                        {time.format(end * 1000)}
                      </time>
                    </>
                  )}
                </span>
                <div>{content}</div>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </section>
  );
}
