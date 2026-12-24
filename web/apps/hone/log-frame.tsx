import type { CSSProperties, ReactNode } from "react";
import { DayBlock } from "../../../packages/ui/src";
import { DEFAULT_TIMEZONE } from "../../../src/zones";

/* The one log, on the ice and off it: bars, then rows under a day block. */

const part = (at: number, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", {
    ...options,
    timeZone: DEFAULT_TIMEZONE,
  }).format(new Date(at * 1000));

/** How long something took, as every list says it. */
export const lengthWords = (seconds: number) =>
  `${Math.max(1, Math.round(seconds / 60))} min`;

export const LogDay = ({ at }: { at: number }) => (
  <DayBlock
    weekday={part(at, { weekday: "short" })}
    date={part(at, { day: "numeric" })}
  />
);

export type Run = {
  id: string;
  at: number;
  label: string;
  figure: number;
  unit: string;
  /** Blocks of each drill or exercise done. */
  stacks: number[];
  open: () => void;
};

/** The last few, oldest first, each as tall as what was done in it. */
export function LogRuns({ runs }: { runs: Run[] }) {
  return (
    <ol
      className="hone-log__runs"
      style={{ "--n": Math.max(4, runs.length) } as CSSProperties}
    >
      {runs.map((run) => (
        <li key={run.id}>
          <button type="button" aria-label={run.label} onClick={run.open}>
            <em>
              {run.figure}
              <small>{run.unit}</small>
            </em>
            <span>
              {run.stacks.map((n, line) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a line is its place
                <span key={line}>
                  {Array.from({ length: n }, (_, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: a block is its place
                    <i key={i} />
                  ))}
                </span>
              ))}
            </span>
            <b>{part(run.at, { day: "numeric" })}</b>
            <small>{part(run.at, { month: "short" })}</small>
          </button>
        </li>
      ))}
    </ol>
  );
}

/** The rows, with a month over each part once they reach past one month. */
export function LogMonths<T>({
  label,
  entries,
  at,
  row,
}: {
  /** What the list is called. */
  label: string;
  entries: readonly T[];
  at: (entry: T) => number;
  /** A list item. */
  row: (entry: T) => ReactNode;
}) {
  const months = new Map<string, T[]>();
  for (const entry of entries) {
    const month = part(at(entry), { month: "long", year: "numeric" });
    months.set(month, [...(months.get(month) ?? []), entry]);
  }
  return [...months].map(([month, list]) => (
    <section className="hone-log__month" key={month}>
      {months.size > 1 && <h2>{month.split(" ")[0]}</h2>}
      <ul className="hone-log__rows" aria-label={label}>
        {list.map(row)}
      </ul>
    </section>
  ));
}

/** What one row says, inside whatever opens it. */
export function LogLine({
  at,
  name,
  meta,
  length,
}: {
  at: number;
  name: ReactNode;
  meta: ReactNode;
  length?: string;
}) {
  const [figure, unit] = length?.split(" ") ?? [];
  return (
    <>
      <LogDay at={at} />
      <span className="hone-log__name">
        <b>{name}</b>
        <small>{meta}</small>
      </span>
      {figure && (
        <em>
          {figure} <small>{unit}</small>
        </em>
      )}
    </>
  );
}
