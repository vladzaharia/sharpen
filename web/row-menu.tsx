import { Ellipsis } from "lucide-react";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { Button, Menu, MenuItem, MenuLink } from "../packages/ui/src";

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
    <Menu
      label={label}
      disabled={disabled}
      trigger={
        <Button
          variant="quiet"
          className="icon-button"
          aria-label={label}
          onFocus={({ currentTarget }) => {
            // A moving row may have ended up behind a pinned bar.
            if (currentTarget.matches(":focus-visible"))
              currentTarget.scrollIntoView({
                block: "nearest",
                inline: "nearest",
              });
          }}
        >
          <Ellipsis size={18} aria-hidden />
        </Button>
      }
    >
      {children}
    </Menu>
  );
}

export function RowMenuItem(
  props:
    | ComponentProps<typeof MenuItem>
    | { render: ReactElement | undefined; children?: ReactNode },
) {
  if ("render" in props)
    return props.render ? <MenuLink {...props} render={props.render} /> : null;
  return <MenuItem {...props} />;
}
