import type { ComponentProps } from "react";
import type { Button } from "./buttons.js";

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
