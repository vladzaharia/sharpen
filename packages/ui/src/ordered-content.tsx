import type { ReactNode } from "react";
import { Empty } from "./feedback.js";

export type TimelineItem = {
  id: string;
  label: string;
  when?: ReactNode;
  current?: boolean;
  content?: ReactNode;
};

export function Timeline({
  label,
  items,
}: {
  label: string;
  items: readonly TimelineItem[];
}) {
  if (!items.length) return <Empty>No events.</Empty>;
  return (
    <ol className="ui-timeline" aria-label={label}>
      {items.map((item) => (
        <li key={item.id} aria-current={item.current ? "step" : undefined}>
          <div>
            <strong>{item.label}</strong>
            {item.when != null && <span>{item.when}</span>}
          </div>
          {item.content}
        </li>
      ))}
    </ol>
  );
}
