import type { ComponentProps } from "react";
import { useColorDraft } from "./color-draft.js";
import { ColorSwatch } from "./color-swatch.js";
import { type ColorControl, formatColor, parseColor } from "./color-value.js";
import { InputGroup } from "./input-fields.js";
import { useControlRef } from "./input-state.js";

export function ColorInput({
  label,
  value,
  onValueChange,
  alpha = false,
  onChange,
  onBlur,
  error,
  ref,
  ...props
}: ColorControl &
  Omit<
    ComponentProps<"input">,
    "type" | "value" | "defaultValue" | "pattern" | "children" | "required"
  > & {
    label: string;
    alpha?: boolean;
    error?: string;
  }) {
  const control = useControlRef<HTMLInputElement>(ref);
  const canonical = formatColor(value, alpha);
  const [draft, setDraft] = useColorDraft(control, canonical);
  const pattern = alpha
    ? "#?(?:[a-fA-F0-9]{3,4}|[a-fA-F0-9]{6}|[a-fA-F0-9]{8})"
    : "#?(?:[a-fA-F0-9]{3}|[a-fA-F0-9]{6})";
  return (
    <InputGroup
      label={label}
      error={error}
      start={<ColorSwatch value={canonical} aria-hidden />}
    >
      <input
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        dir="ltr"
        {...props}
        ref={control}
        type="text"
        value={draft ?? canonical}
        pattern={pattern}
        required
        data-invalid={
          alpha
            ? "Enter a hex color, like #169b88cc."
            : "Enter a hex color, like #169b88."
        }
        onChange={(event) => {
          const input = event.currentTarget;
          const text = input.value;
          onChange?.(event);
          if (!input.validity.valid) {
            setDraft({ text, source: canonical });
            return;
          }
          const next = parseColor(text.startsWith("#") ? text : `#${text}`);
          // A gray sample has no hue. Preserve the chosen angle for the
          // next saturation edit instead of jumping back to red.
          if (!next.saturation) next.hue = value.hue;
          setDraft({ text, source: formatColor(next, alpha) });
          onValueChange(next);
        }}
        onBlur={(event) => {
          if (event.currentTarget.checkValidity()) setDraft(undefined);
          onBlur?.(event);
        }}
      />
    </InputGroup>
  );
}
