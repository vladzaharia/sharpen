import type { ComponentProps } from "react";
import { amount, type Format } from "./chart-data.js";
import { Roll } from "./roll.js";

export function Metric({
  label,
  value,
  formatValue,
  className = "",
  children,
  ...props
}: ComponentProps<"span"> & {
  label: string;
  value: number | null;
  formatValue?: Format;
}) {
  const text = amount(value, formatValue);
  return (
    <span {...props} className={`ui-metric ${className}`}>
      <strong>
        <Roll value={text} />
      </strong>
      <span>{label}</span>
      {children}
    </span>
  );
}
