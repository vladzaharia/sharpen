import { type ComponentProps, useId } from "react";
import { RadioGroup } from "./choices.js";
import { type ColorValue, formatColor, parseColor } from "./color-value.js";
import { isColor, palette } from "./palette.js";

export type ColorOption = {
  value: string;
  label: string;
  color: string;
  disabled?: boolean;
};

export function Transparency() {
  const id = useId();
  return (
    <>
      <defs>
        <pattern id={id} width="12" height="12" patternUnits="userSpaceOnUse">
          <rect width="12" height="12" fill="#fff" />
          <path d="M0 0h6v6H0ZM6 6h6v6H6Z" fill="#858d91" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </>
  );
}

export function ColorSwatch({
  value,
  label,
  className = "",
  ...props
}: Omit<ComponentProps<"span">, "children"> & {
  value: ColorValue | string;
  label?: string;
}) {
  const color = typeof value === "string" ? parseColor(value) : value;
  const fill = formatColor(color);
  return (
    <span
      {...props}
      className={`ui-color-swatch ${className}`}
      role="img"
      aria-label={label ?? fill}
    >
      <svg width="100%" height="100%" aria-hidden>
        {color.alpha < 100 && <Transparency />}
        <rect width="100%" height="100%" fill={fill} />
      </svg>
    </span>
  );
}

export function ColorSwatches({
  options,
  layout = "grid",
  className = "",
  ...props
}: Omit<ComponentProps<typeof RadioGroup>, "options" | "tiles"> & {
  options: readonly ColorOption[];
  layout?: "grid" | "list";
}) {
  return (
    <RadioGroup
      {...props}
      className={`ui-color-swatches ${layout === "list" ? "ui-color-list" : ""} ${className}`}
      options={options.map(({ color, ...choice }) => ({
        ...choice,
        content: (
          <span className="ui-color-option">
            <ColorSwatch
              value={color}
              aria-hidden
              style={
                layout === "list" && isColor(color)
                  ? { borderColor: palette(color)["--primary-edge"] }
                  : undefined
              }
            />
            {choice.label}
          </span>
        ),
      }))}
    />
  );
}
