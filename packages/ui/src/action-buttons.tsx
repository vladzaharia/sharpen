import type { ComponentProps } from "react";
import { type ButtonLook, buttonClass } from "./buttons.js";

type LinkProps = ComponentProps<"a"> & { href: string };

export function ActionLink({
  variant = "inline",
  size,
  wide,
  className = "",
  ...props
}: LinkProps &
  Omit<ButtonLook, "variant"> & {
    variant?: "inline" | ButtonLook["variant"];
  }) {
  const classes =
    variant === "inline"
      ? `ui-action-link ${className}`
      : buttonClass({ variant, size, wide }, className);
  return <a {...props} className={classes} />;
}
