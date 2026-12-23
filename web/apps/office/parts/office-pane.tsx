import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Plate } from "../../../../packages/ui/src";
import { Task, type TaskProps } from "../../../shell/side";
import { Styles } from "../../../shell/styles";
import css from "./pane.css?url";

/** What stopped a press, said over the buttons that can answer it. */
export function Refusal({ children }: { children: ReactNode }) {
  return (
    <p className="office-pane__refusal" role="alert">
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
  /** A sign in place of a number. */
  sign?: ReactNode;
  /** Makes the row a button; without `end` it is a plain row. */
  onPress?: () => void;
  /** The row can be chosen but not now; it says why under the name. */
  blocked?: boolean;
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
    <ul className="office-pane__rows" aria-label={label}>
      {rows.map((row) => {
        const body = (
          <>
            {row.sign}
            {row.number !== undefined && (
              <Plate number={row.number} size={36} />
            )}
            <span className="office-pane__who">
              <b>{row.name}</b>
              {row.under?.filter(Boolean).map((line) => (
                <small key={line}>{line}</small>
              ))}
            </span>
            {row.end && <span className="office-pane__end">{row.end}</span>}
          </>
        );
        return (
          <li key={row.key} data-blocked={row.blocked || undefined}>
            {row.onPress || row.blocked ? (
              <button
                type="button"
                className="office-pane__press"
                disabled={row.blocked}
                onClick={row.onPress}
              >
                {body}
              </button>
            ) : (
              body
            )}
          </li>
        );
      })}
    </ul>
  );
}
