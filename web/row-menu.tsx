import { Menu } from "@base-ui/react/menu";
import { Ellipsis } from "lucide-react";
import type { ComponentProps, ReactElement, ReactNode } from "react";

/** The ellipsis menu at the end of a row: every action beyond the row's one primary. */
export function RowMenu({
  label,
  busy = false,
  children,
}: {
  label: string;
  /** An action from this menu is running: the ellipsis turns, so the work shows after the menu closes. */
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <Menu.Root>
      <Menu.Trigger
        className="button button--quiet icon-button"
        aria-label={label}
        aria-busy={busy || undefined}
      >
        {busy ? (
          <span className="in-flight">
            <Ellipsis size={18} aria-hidden />
          </span>
        ) : (
          <Ellipsis size={18} aria-hidden />
        )}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner
          className="row-menu-positioner"
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={8}
        >
          <Menu.Popup className="row-menu-popup" aria-label={label}>
            {children}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function RowMenuItem({
  render,
  destructive,
  ...props
}: Omit<ComponentProps<typeof Menu.Item>, "render"> & {
  render?: ReactElement;
  /** An action that deletes or revokes: the text takes the error tone. */
  destructive?: boolean;
}) {
  return (
    <Menu.Item
      className="row-menu-item"
      data-destructive={destructive || undefined}
      render={render}
      {...props}
    />
  );
}
