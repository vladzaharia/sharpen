import type { CSSProperties, ReactElement, ReactNode } from "react";
import {
  Button,
  DayBlock,
  ListRow,
  Poster,
  RowList,
} from "../../../packages/ui/src";
import {
  gameDateTime,
  monthAndYear,
  monthOf,
  today,
  weekdayOf,
} from "../../../src/core/game-clock";

/* The one log, on the ice and off it: bars, then rows under a day block. */

/** How long something took, as every list says it. */
export const lengthWords = (seconds: number) =>
  `${Math.max(1, Math.round(seconds / 60))} min`;

export const LogDay = ({ at }: { at: number }) => {
  const date = gameDateTime(at);
  return (
    <>
      <DayBlock weekday={weekdayOf(date)} date={date.day} />
      <span className="sr-only">
        {monthOf(date)} {date.year}
      </span>
    </>
  );
};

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

/** Nothing kept yet: the words, the way to the first one, then the place. */
export function LogEmpty({
  action,
  pick,
  disabled,
  picture,
}: {
  action: string;
  pick: () => void;
  disabled?: boolean;
  /** The rink on the ice, the bodies off it. */
  picture: ReactNode;
}) {
  return (
    <div className="hone-log__empty">
      <Poster as="p" lines={["Nothing", "logged yet"]} cap={0.2} />
      <Button
        variant="primary"
        size="big"
        wide
        disabled={disabled}
        onClick={pick}
      >
        {action}
      </Button>
      <div className="hone-log__picture">{picture}</div>
    </div>
  );
}

/** What is kept, added up: the total, what it is made of, the last few. */
export function LogTotal({
  total,
  facts,
  runs,
}: {
  total: string;
  facts: string[];
  runs: Run[];
}) {
  return (
    <div className="hone-log__total">
      <Poster as="p" lines={[total]} cap={0.2} />
      <ul className="hone-log__facts" aria-live="polite">
        {facts.map((fact) => (
          <li key={fact}>{fact}</li>
        ))}
      </ul>
      <LogRuns runs={runs} />
    </div>
  );
}

/** Short ones to begin with, under an empty log. */
export function QuickOnes({
  items,
}: {
  items: {
    id: string;
    picture: ReactElement;
    name: string;
    meta: string;
    minutes: number;
    open: () => void;
  }[];
}) {
  return (
    <section className="hone-log__quick">
      <h2>Quick ones</h2>
      <RowList label="Quick ones" cells={{ lead: true, fact: true }}>
        {items.map((item) => (
          <ListRow
            key={item.id}
            item={item.id}
            open={<button type="button" onClick={item.open} />}
            lead={<span className="hone-log__cut">{item.picture}</span>}
            name={item.name}
            meta={item.meta}
            fact={`${item.minutes} min`}
          />
        ))}
      </RowList>
    </section>
  );
}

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
            <b>{gameDateTime(run.at).day}</b>
            <small>{monthOf(gameDateTime(run.at))}</small>
          </button>
        </li>
      ))}
    </ol>
  );
}

/** The rows, each month under its name; this month alone needs none. */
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
  const now = monthAndYear(today());
  const year = now.split(" ")[1];
  const months = new Map<string, T[]>();
  for (const entry of entries) {
    const month = monthAndYear(gameDateTime(at(entry)));
    months.set(month, [...(months.get(month) ?? []), entry]);
  }
  return [...months].map(([month, list]) => (
    <section className="hone-log__month" key={month}>
      {(months.size > 1 || month !== now) && (
        <h2>{month.replace(` ${year}`, "")}</h2>
      )}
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
