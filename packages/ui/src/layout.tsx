import type { ReactNode } from "react";

export function Panel({
  title,
  actions,
  children,
  className = "",
  ...anchor
}: {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`} {...anchor}>
      {title && (
        <header className="panel-heading">
          <h2>{title}</h2>
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}
