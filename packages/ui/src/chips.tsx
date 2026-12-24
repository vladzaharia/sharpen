import { Toggle as BaseToggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { type ComponentProps, type ReactElement, useId } from "react";
import { type Blockable, sayBlocked } from "./blocked.js";

// The toggle below makes up a value of its own for an empty one.
const held = (value: string) => value || "\0";

/** Filters: any number of them, or with `single` one at most. */
export function Chips<V extends string>({
  label,
  options,
  value,
  onChange,
  single = false,
  blocked,
}: {
  label: string;
  options: readonly {
    value: V;
    label: string;
    sign?: ReactElement;
    /** How many it would show: dimmed beside the words. */
    count?: number;
  }[];
  value: readonly V[];
  onChange: (value: V[]) => void;
  single?: boolean;
} & Blockable) {
  const note = useId();
  return (
    <ToggleGroup
      className="ui-chips"
      aria-label={label}
      aria-disabled={blocked ? true : undefined}
      aria-describedby={blocked && note}
      multiple={!single}
      value={value.map(held)}
      onValueChange={(next) => {
        if (blocked) sayBlocked(blocked);
        // In the order of the options, so two equal filters are equal.
        else
          onChange(
            options
              .map((option) => option.value)
              .filter((option) => next.includes(held(option))),
          );
      }}
    >
      {options.map((option) => (
        <BaseToggle
          key={option.value}
          value={held(option.value)}
          className="ui-chips__chip"
          aria-disabled={blocked ? true : undefined}
        >
          {option.sign}
          {option.count === undefined ? (
            option.label
          ) : (
            // One line of text: as two boxes the words break to make room.
            <span>
              {option.label}{" "}
              <span className="ui-chips__count">{option.count}</span>
            </span>
          )}
        </BaseToggle>
      ))}
      {blocked && (
        <span hidden id={note}>
          {blocked}
        </span>
      )}
    </ToggleGroup>
  );
}

/** One chip by itself. */
export function Toggle({
  className = "",
  ...props
}: Omit<ComponentProps<"button">, "type" | "aria-pressed" | "value"> & {
  pressed?: boolean;
  defaultPressed?: boolean;
  onPressedChange?: (pressed: boolean) => void;
  value?: string;
}) {
  return <BaseToggle {...props} className={`ui-chips__chip ${className}`} />;
}
