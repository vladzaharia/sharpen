import { Toggle as BaseToggle } from "@base-ui/react/toggle";
import type { ComponentProps } from "react";
import { Button } from "./buttons.js";

export function Toggle({
  children,
  className = "",
  ...props
}: Omit<ComponentProps<"button">, "type" | "aria-pressed" | "value"> & {
  pressed?: boolean;
  defaultPressed?: boolean;
  onPressedChange?: (pressed: boolean) => void;
  value?: string;
}) {
  return (
    <BaseToggle
      {...props}
      className={`ui-toggle ${className}`}
      render={<Button />}
    >
      {children}
    </BaseToggle>
  );
}
