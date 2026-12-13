import { Children, type ReactNode } from "react";
import type { BranchOption } from "./choose-items.js";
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

function branch({ value, label, children, content }: BranchOption) {
  return (
    <li key={value}>
      <div>{content ?? label}</div>
      {children?.length ? <ul>{children.map(branch)}</ul> : null}
    </li>
  );
}

export function OrgChart({
  label,
  items,
}: {
  label: string;
  items: readonly BranchOption[];
}) {
  return items.length ? (
    <ul className="ui-org" aria-label={label}>
      {items.map(branch)}
    </ul>
  ) : (
    <Empty>No people.</Empty>
  );
}

export function Masonry({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const cards = Children.map(children, (child) =>
    child != null && typeof child !== "boolean" ? <li>{child}</li> : null,
  );
  return cards?.length ? (
    <ul className="ui-masonry" aria-label={label}>
      {cards}
    </ul>
  ) : (
    <Empty>No items.</Empty>
  );
}
