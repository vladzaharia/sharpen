import type { ReactNode } from "react";
import { Group } from "./group.js";

export function Panel({
  title,
  actions,
  children,
  className,
  ...anchor
}: {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Group
      {...anchor}
      className={className ? `panel ${className}` : "panel"}
      headClassName="panel-heading"
      name={title}
      action={title ? actions : undefined}
    >
      {children}
    </Group>
  );
}
