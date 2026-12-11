import { Menu } from "@base-ui/react/menu";
import { Ellipsis } from "lucide-react";
import type { ComponentProps, ReactElement, ReactNode } from "react";

/** The ellipsis menu at the end of a row: every action beyond the row's one primary. */
export function RowMenu({
  label,
  children,
  disabled,
}: {
  label: string;
  children: ReactNode;
  /** The row has nothing to offer: the trigger stays, so every row of a list ends the same way. */
  disabled?: boolean;
}) {
  return (
    <Menu.Root>
      <Menu.Trigger
        className="button button--quiet icon-button"
        aria-label={label}
        disabled={disabled}
      >
        <Ellipsis size={18} aria-hidden />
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
