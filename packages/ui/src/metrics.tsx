import type { ComponentProps } from "react";
import { amount, type Format } from "./chart-data.js";
import { Roll } from "./roll.js";

export function Metric({
  label,
  value,
  formatValue,
  missing,
  className = "",
  children,
  ...props
}: ComponentProps<"span"> & {
  label: string;
  value: number | null;
  formatValue?: Format;
  /** Stands in place of a number that is not there. */
  missing?: string;
}) {
  const none = value === null && missing !== undefined;
  const text = none ? missing : amount(value, formatValue);
  return (
    <span {...props} className={`ui-metric ${className}`}>
      <strong data-missing={none || undefined}>
        <Roll value={text} />
      </strong>
      <span>{label}</span>
      {children}
    </span>
  );
}
