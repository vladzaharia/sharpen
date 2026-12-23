import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Plate } from "../../../../packages/ui/src";
import { Task, type TaskProps } from "../../../shell/side";
import { Styles } from "../../../shell/styles";
import css from "./office-parts.css?url";

/** What stopped a press, said over the buttons that can answer it. */
export function Refusal({ children }: { children: ReactNode }) {
  return (
    <p className="office-refusal" role="alert">
      <CircleAlert aria-hidden size={20} />
      <span>{children}</span>
    </p>
  );
}

/** The pane beside a list of the Front Office. One stands at a time. */
export function OfficePane({
  refusal,
  footer,
  className = "",
  ...task
}: TaskProps & { refusal?: ReactNode }) {
  return (
    <Task
      {...task}
      className={`office-pane ${className}`}
      footer={
        (refusal || footer) && (
          <>
            {refusal && <Refusal>{refusal}</Refusal>}
            {footer}
          </>
        )
      }
    >
      <Styles href={css} />
      {task.children}
    </Task>
  );
}

export type PaneRow = {
  key: string;
  number?: string;
  name: string;
  /** One line each, under the name. */
  under?: readonly string[];
  end?: ReactNode;
};

/** Names in a pane, each with a line and what stands at its end. */
export function PaneRows({
  label,
  rows,
}: {
  label: string;
  rows: readonly PaneRow[];
}) {
  return (
    <ul className="office-pane-rows" aria-label={label}>
      {rows.map((row) => (
        <li key={row.key}>
          {row.number !== undefined && <Plate number={row.number} size={36} />}
          <span className="office-pane-rows__who">
            <b>{row.name}</b>
            {row.under?.filter(Boolean).map((line) => (
              <small key={line}>{line}</small>
            ))}
          </span>
          {row.end && <span className="office-pane-rows__end">{row.end}</span>}
        </li>
      ))}
    </ul>
  );
}
