import type { ComponentProps } from "react";
import { Fieldset } from "./choices.js";
import { ColorArea } from "./color-area.js";
import { ColorInput } from "./color-input.js";
import { ColorSlider } from "./color-slider.js";
import { type ColorControl, formatColor } from "./color-value.js";

export function ColorPicker({
  value,
  onValueChange,
  disabled,
  label,
  hideLabel,
  name,
  alpha = false,
  className = "",
  ...props
}: ColorControl &
  Omit<ComponentProps<"fieldset">, "children"> & {
    label: string;
    hideLabel?: boolean;
    alpha?: boolean;
  }) {
  const control = {
    value: alpha ? value : { ...value, alpha: 100 },
    onValueChange,
    disabled,
  };
  return (
    <Fieldset
      {...props}
      label={label}
      hideLabel={hideLabel}
      disabled={disabled}
      className={`ui-color-picker ${className}`}
    >
      {name && (
        <input
          type="hidden"
          name={name}
          value={formatColor(control.value, alpha)}
          form={props.form}
        />
      )}
      <div className="ui-color-picker__controls">
        <ColorArea {...control} hideLabel />
        <div className="stack">
          <ColorSlider {...control} channel="hue" />
          {alpha && <ColorSlider {...control} channel="alpha" />}
          <ColorInput {...control} label="Hex" alpha={alpha} />
        </div>
      </div>
    </Fieldset>
  );
}
