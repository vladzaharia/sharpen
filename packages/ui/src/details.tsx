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

/** A compact identity or summary. Keep the trailing control outside the name. */
export function Item({
  lead,
  name,
  action,
  className = "",
  children,
  ...props
}: ComponentProps<"div"> & {
  lead?: ReactNode;
  name: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div {...props} className={`ui-item ${className}`}>
      <div className="ui-item__body">
        {lead}
        <div className="ui-item__text">
          <strong>{name}</strong>
          {children}
        </div>
      </div>
      {action}
    </div>
  );
}
