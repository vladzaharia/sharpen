import { type ComponentProps, useId } from "react";
import { type ColorValue, formatColor, parseColor } from "./color-value.js";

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
