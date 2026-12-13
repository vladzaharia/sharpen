import { useRef } from "react";
import { useColorDraft } from "./color-draft.js";
import { type ColorChannel, type ColorControl, limit } from "./color-value.js";
import { Field } from "./forms.js";

export const channelLabel: Record<ColorChannel, string> = {
  hue: "Hue",
  saturation: "Saturation",
  brightness: "Brightness",
  alpha: "Opacity",
};

export function reading(channel: ColorChannel, n: number) {
  const max = channel === "hue" ? 360 : 100;
  const amount = Math.round(limit(n, max));
  const unit = channel === "hue" ? "°" : "%";
  return { amount, unit, max, text: `${amount}${unit}` };
}

/** Native range semantics and keyboard support are shared by all three axes. */
export function axis(
  { value, onValueChange, disabled }: ColorControl,
  channel: ColorChannel,
) {
  const { max, amount, text } = reading(channel, value[channel]);
  return {
    disabled,
    min: 0,
    max,
    value: amount,
    "aria-valuetext": text,
    onChange(event: React.ChangeEvent<HTMLInputElement>) {
      onValueChange({ ...value, [channel]: event.currentTarget.valueAsNumber });
    },
  };
}

export function ChannelNumber({
  channel,
  label = channelLabel[channel],
  value,
  onValueChange,
  disabled,
  hideLabel,
}: ColorControl & {
  channel: ColorChannel;
  label?: string;
  hideLabel?: boolean;
}) {
  const { amount, max, unit } = reading(channel, value[channel]);
  const control = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useColorDraft(control, value[channel]);
  return (
    <Field
      label={label}
      className={
        hideLabel ? "ui-label-hidden ui-color-number" : "ui-color-number"
      }
      suffix={unit}
    >
      <input
        ref={control}
        type="number"
        inputMode="numeric"
        min={0}
        max={max}
        required
        disabled={disabled}
        value={draft ?? amount}
        onBlur={(event) => {
          if (event.currentTarget.checkValidity()) setDraft(undefined);
        }}
        onChange={(event) => {
          const input = event.currentTarget;
          const valid = input.validity.valid;
          const next = valid ? input.valueAsNumber : value[channel];
          setDraft({ source: next, text: input.value });
          if (valid) onValueChange({ ...value, [channel]: next });
        }}
      />
    </Field>
  );
}
