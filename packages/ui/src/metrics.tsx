import type { ComponentProps } from "react";
import { amount, type Format } from "./chart-data.js";
import { useChangeMotion } from "./motion.js";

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
  const ref = useChangeMotion<HTMLElement>(text, "count");
  return (
    <span {...props} className={`ui-metric ${className}`}>
      <strong ref={ref}>{text}</strong>
      <span>{label}</span>
      {children}
    </span>
  );
}
