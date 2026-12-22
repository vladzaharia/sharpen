import type { ReactNode } from "react";

/** Numbered steps. The current one is lit. */
export function Steps({
  label,
  items,
  current,
  onPick,
}: {
  label: string;
  items: readonly ReactNode[];
  /** Index of the lit step. */
  current: number;
  onPick?(index: number): void;
}) {
  return (
    <ol className="ui-steps" aria-label={label}>
      {items.map((item, index) => (
        <li
          // biome-ignore lint/suspicious/noArrayIndexKey: a step is its place
          key={index}
          aria-current={index === current ? "step" : undefined}
        >
          <span className="ui-steps__number" aria-hidden>
            {index + 1}
          </span>
          {onPick ? (
            <button type="button" onClick={() => onPick(index)}>
              {item}
            </button>
          ) : (
            <span>{item}</span>
          )}
        </li>
      ))}
    </ol>
  );
}
