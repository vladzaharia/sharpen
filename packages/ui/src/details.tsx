import type { ComponentProps, ReactNode } from "react";

export function DescriptionList({
  stacked = false,
  className = "",
  ...props
}: ComponentProps<"dl"> & { stacked?: boolean }) {
  return (
    <dl
      {...props}
      className={`ui-descriptions ${className}`}
      data-stacked={stacked || undefined}
    />
  );
}

export function KeyValue({
  label,
  children,
  className = "",
  ...props
}: ComponentProps<"div"> & { label: ReactNode }) {
  return (
    <div {...props} className={`ui-pair ${className}`}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
