import type { ReactNode } from "react";

/** Surface for grouped lineup and season data. */
export function IceSheet({
  children,
  className,
}: {
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section className={className ? `nr-ice ${className}` : "nr-ice"}>
      {children}
    </section>
  );
}
