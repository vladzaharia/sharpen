import { Menu } from "@base-ui/react/menu";
import { Ellipsis } from "lucide-react";
import type { ComponentProps, ReactElement, ReactNode } from "react";

/** The ellipsis menu at the end of a row: every action beyond the row's one primary. */
export function RowMenu({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <Menu.Root>
      <Menu.Trigger
        className="button button--quiet icon-button"
        aria-label={label}
        title={label}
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
  ...props
}: Omit<ComponentProps<typeof Menu.Item>, "render"> & {
  render?: ReactElement;
}) {
  return <Menu.Item className="row-menu-item" render={render} {...props} />;
}
