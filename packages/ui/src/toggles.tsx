import { Toggle as BaseToggle } from "@base-ui/react/toggle";
import { ToggleGroup as BaseGroup } from "@base-ui/react/toggle-group";
import { type ComponentProps, useId } from "react";
import { Button } from "./buttons.js";
import type { ChoiceOption } from "./choices.js";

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

/** Independent filters use pressed buttons. For a single form choice, use
 * native radios, presented as RadioGroup or Segmented. */
export function ToggleGroup({
  options,
  label,
  hideLabel,
  className = "",
  ...props
}: {
  options: readonly ChoiceOption[];
  label: string;
  hideLabel?: boolean;
  disabled?: boolean;
  className?: string;
  ref?: ComponentProps<"div">["ref"];
  value?: readonly string[];
  defaultValue?: readonly string[];
  onValueChange?: (value: string[]) => void;
}) {
  const title = useId();
  return (
    <div className="field">
      <span id={title} className={hideLabel ? "sr-only" : "field-label"}>
        {label}
      </span>
      <BaseGroup
        {...props}
        multiple
        aria-labelledby={title}
        className={`actions ui-toggles ${className}`}
      >
        {options.map((option) => (
          <Toggle
            key={option.value}
            value={option.value}
            aria-label={option.content != null ? option.label : undefined}
            disabled={option.disabled}
          >
            {option.content ?? option.label}
          </Toggle>
        ))}
      </BaseGroup>
    </div>
  );
}
