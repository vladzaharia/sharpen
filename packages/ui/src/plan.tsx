import type { ReactNode } from "react";

export type PlanPart = {
  minutes: number;
  name: string;
  state?: "done" | "now" | "free";
  /** The time it starts, for ToScale. */
  time?: string;
  /** More under the name, for ToScale. */
  detail?: ReactNode;
};

const spoken = { done: ", done", now: ", now", free: "" };

/** A plan as one bar, each part as long as it takes. */
export function PlanBar({
  label,
  parts,
}: {
  label: string;
  parts: readonly PlanPart[];
}) {
  return (
    <ol className="ui-plan" aria-label={label}>
      {parts.map((part, i) => (
        <li
          // biome-ignore lint/suspicious/noArrayIndexKey: parts can share a name
          key={i}
          data-state={part.state}
          style={{ flexGrow: part.minutes }}
        >
          <span className="sr-only">
            {part.name}, {part.minutes} min
            {part.state && spoken[part.state]}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** The same down the page: rows as tall as they are long. */
export function ToScale({
  label,
  parts,
}: {
  label: string;
  parts: readonly PlanPart[];
}) {
  return (
    <ol className="ui-plan" data-scale aria-label={label}>
      {parts.map((part, i) => (
        <li
          // biome-ignore lint/suspicious/noArrayIndexKey: parts can share a name
          key={i}
          data-state={part.state}
          aria-current={part.state === "now" ? "step" : undefined}
          style={{ minBlockSize: `max(30px, ${part.minutes * 11}px)` }}
        >
          {part.time && <time>{part.time}</time>}
          <div>
            {part.name}
            {part.detail}
          </div>
          <em>
            {part.minutes}
            <span className="sr-only"> min</span>
          </em>
        </li>
      ))}
    </ol>
  );
}
