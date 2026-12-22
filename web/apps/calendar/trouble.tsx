import { TriangleAlert } from "lucide-react";
import type { ReactElement, ReactNode } from "react";

/** Something is missing from what stands below: what, and the way to it. */
export function Trouble({
  sign = <TriangleAlert aria-hidden />,
  failed = false,
  children,
  action,
}: {
  sign?: ReactElement;
  failed?: boolean;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      className="calendar-schedule__trouble"
      data-failed={failed || undefined}
    >
      {sign}
      <span role={failed ? "alert" : "status"}>{children}</span>
      {action}
    </div>
  );
}
