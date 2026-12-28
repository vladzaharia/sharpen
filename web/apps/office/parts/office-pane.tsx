import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useRef,
} from "react";
import { Plate, Refusal } from "../../../../packages/ui/src";
import { type Leaving, Task, type TaskProps } from "../../../shell/side";
import { Styles } from "../../../shell/styles";
import css from "./pane.css?url";

const PaneLeaving = createContext<RefObject<Leaving | null> | undefined>(
  undefined,
);

/** For a list whose rows take each other's place beside it: `swap` asks about typed words
 * before the next pane, whichever form stands in this one. */
export function useSwap() {
  const leaving = useRef<Leaving>(null);
  return {
    swap: (next: () => void) =>
      leaving.current ? leaving.current(next) : next(),
    Held: useRef(({ children }: { children: ReactNode }) => (
      <PaneLeaving.Provider value={leaving}>{children}</PaneLeaving.Provider>
    )).current,
  };
}

export { Refusal };

/** The pane beside a list of the Front Office. One stands at a time. */
export function OfficePane({
  refusal,
  error,
  footer,
  className = "",
  ...task
}: TaskProps & { refusal?: ReactNode; error?: Error | null }) {
  // A step that takes the pressed row away leaves the focus nowhere: its title takes it.
  // Without words of the form's own, an error stands at its field or in its question: only a
  // session that ran out is said here too, for its way back in.
  const said = refusal || undefined;
  const out = (error as { status?: number } | null | undefined)?.status === 401;
  const mark = useRef<HTMLSpanElement>(null);
  const held = useContext(PaneLeaving);
  const shown = useRef(task.title);
  useEffect(() => {
    if (shown.current === task.title) return;
    shown.current = task.title;
    if (document.activeElement !== document.body) return;
    mark.current
      ?.closest(".shell-side")
      ?.querySelector("h2")
      ?.focus({ preventScroll: true });
  });
  return (
    <Task
      links
      {...task}
      leaving={task.leaving ?? held}
      className={`office-pane ${className}`}
      footer={
        (said || out || footer) && (
          <>
            {(said || out) && <Refusal error={error}>{said}</Refusal>}
            {footer}
          </>
        )
      }
    >
      <Styles href={css} />
      <span hidden ref={mark} />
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
  /** A line of its own under the row, as wide as the pane. */
  below?: ReactNode;
  /** A sign in place of a number. */
  sign?: ReactNode;
  /** Makes the row a button; without `end` it is a plain row. */
  onPress?: () => void;
  /** The row can be chosen but not now; it says why under the name. */
  blocked?: boolean;
  /** Makes the row a link to another site. */
  href?: string;
  /** The row takes something away. */
  danger?: boolean;
};

/** Names in a pane, each with a line and what stands at its end. */
export function PaneRows({
  label,
  rows,
  dense,
}: {
  label: string;
  rows: readonly PaneRow[];
  /** One-line facts, nothing to press. */
  dense?: boolean;
}) {
  return (
    <ul
      className="office-pane__rows"
      data-dense={dense || undefined}
      aria-label={label}
    >
      {rows.map((row) => {
        const body = (
          <>
            {row.sign}
            {row.number !== undefined && (
              <Plate
                number={row.number}
                name={typeof row.name === "string" ? row.name : undefined}
                size={36}
              />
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
          <li
            key={row.key}
            data-blocked={row.blocked || undefined}
            data-danger={row.danger || undefined}
          >
            {row.href ? (
              <a
                className="office-pane__press"
                href={row.href}
                target="_blank"
                rel="noreferrer"
              >
                {body}
              </a>
            ) : row.onPress || row.blocked ? (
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
            {row.below && <div className="office-pane__below">{row.below}</div>}
          </li>
        );
      })}
    </ul>
  );
}
