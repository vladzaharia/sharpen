import type { ReactNode } from "react";
import "./css/data.css";

/** The lit Bench stage with a Clock top line. Dark inside apps: never a bright Ice surface. */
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
