import { Toolbar as Base } from "@base-ui/react/toolbar";
import type { ReactElement, ReactNode } from "react";

/** Search, filters and the main action over a list or a table. */
export function Toolbar({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <Base.Root className="ui-toolbar" aria-label={label}>
      {children}
    </Base.Root>
  );
}

/** A button in a toolbar. The items share one tab stop and arrow keys. */
export function ToolbarItem({ children }: { children: ReactElement }) {
  return <Base.Button render={children} />;
}
