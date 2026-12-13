import { ChevronDown } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { Button, IconButton } from "./buttons.js";
import { Menu } from "./popups.js";

export function ButtonGroup({
  label,
  orientation = "horizontal",
  className = "",
  ...props
}: ComponentProps<"fieldset"> & {
  label: string;
  orientation?: "horizontal" | "vertical";
}) {
  return (
    <fieldset
      {...props}
      aria-label={label}
      className={`ui-joined ${className}`}
      data-orientation={orientation}
    />
  );
}

export function SplitButton({
  menuLabel,
  menu,
  disabled,
  variant = "primary",
  ...props
}: ComponentProps<typeof Button> & {
  menuLabel: string;
  menu: ReactNode;
}) {
  return (
    <div className="ui-joined ui-split">
      <Button {...props} variant={variant} disabled={disabled} />
      <Menu
        label={menuLabel}
        disabled={disabled}
        trigger={
          <IconButton label={menuLabel} variant={variant} disabled={disabled}>
            <ChevronDown size={19} aria-hidden />
          </IconButton>
        }
      >
        {menu}
      </Menu>
    </div>
  );
}

type LinkProps = ComponentProps<"a"> & { href: string };

export function ActionLink({
  variant = "inline",
  className = "",
  ...props
}: LinkProps & {
  variant?: "inline" | ComponentProps<typeof Button>["variant"];
}) {
  const classes =
    variant === "inline" ? "ui-action-link" : `button button--${variant}`;
  return <a {...props} className={`${classes} ${className}`} />;
}

/** The stretched hit area is part of the anchor. Secondary controls remain
 * its siblings, so a menu click can never follow the row's destination. */
export function LinkRow({
  action,
  className = "",
  ...link
}: LinkProps & { action?: ReactNode }) {
  return (
    <div className="ui-link-row">
      <a {...link} className={`ui-row-link ${className}`} />
      {action != null && <div className="ui-link-actions">{action}</div>}
    </div>
  );
}
