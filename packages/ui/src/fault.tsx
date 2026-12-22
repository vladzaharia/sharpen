import type { ReactElement, ReactNode } from "react";
import type { Tone } from "./badge.js";

export type FaultProps = {
  /** What is wrong. */
  name: ReactNode;
  since?: ReactNode;
  /** Decorative: the words beside it speak. */
  sign?: ReactElement;
  /** The fix. */
  action?: ReactNode;
  tone?: Extract<Tone, "warning" | "error">;
  /** What to say once it is fixed. The row stays, without its action. */
  resolved?: ReactNode;
};

/** A row of what needs fixing. Stands in a list. */
export function Fault({
  name,
  since,
  sign,
  action,
  tone = "warning",
  resolved,
}: FaultProps) {
  return (
    <li className="ui-fault" data-tone={resolved ? "success" : tone}>
      {sign && (
        <span className="ui-fault__sign" aria-hidden="true">
          {sign}
        </span>
      )}
      <div className="ui-fault__what">
        <strong>{name}</strong>
        <span className="ui-fault__since" role="status">
          {resolved || since}
        </span>
      </div>
      {!resolved && action && <div className="ui-fault__do">{action}</div>}
    </li>
  );
}
