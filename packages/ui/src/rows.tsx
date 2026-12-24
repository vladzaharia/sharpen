import { ChevronRight } from "lucide-react";
import {
  type ComponentProps,
  type CSSProperties,
  cloneElement,
  createContext,
  type ReactElement,
  type ReactNode,
  useContext,
  useId,
} from "react";
import type { Tone } from "./badge.js";
import { wearOf } from "./wear.js";

/** Keep a declared cell in the grid even when a particular row has no value. */
export type RowCells = {
  /** A selection checkbox. */
  check?: boolean;
  /** A leading image or icon. */
  lead?: boolean;
  /** One short current value. The values of a list stand in one column. */
  fact?: boolean;
  /** At most one badge. */
  badge?: boolean;
  /** At most one button. */
  action?: boolean;
  /** Reserve the end for a menu or a chevron on a row that opens. */
  last?: boolean;
};

const Cells = createContext<RowCells>({});

type ListProps = {
  label: string;
  cells?: RowCells;
  children: ReactNode;
} & (
  | (ComponentProps<"ul"> & { ordered?: false })
  | (Omit<ComponentProps<"ol">, "start" | "reversed" | "type"> & {
      ordered: true;
    })
);

export function RowList({
  label,
  cells = {},
  children,
  style,
  ...list
}: ListProps) {
  // Subgrid charges row padding to the outer tracks. Let each track
  // reserve its content as well, including a plate at larger text sizes.
  const columns = [
    cells.check && "max-content",
    cells.lead && "minmax(32px, max-content)",
    "minmax(0, 1fr)",
  ];
  if (cells.fact) columns.push("fit-content(45%)");
  const wide = [
    ...columns,
    cells.badge && "auto",
    cells.action && "auto",
    cells.last && "minmax(var(--control-height), max-content)",
  ].filter(Boolean);
  // Alone at the end, an action keeps its place beside the name on a phone.
  const beside = cells.action && !cells.badge && !cells.fact;
  const narrow = [
    ...columns,
    beside && "fit-content(50%)",
    cells.last &&
      "minmax(var(--list-end-width, var(--control-height)), max-content)",
  ].filter(Boolean);
  const textColumn = 1 + (cells.check ? 1 : 0) + (cells.lead ? 1 : 0);
  const shared = {
    // Safari drops list semantics when markers are hidden.
    role: "list",
    "aria-label": label,
    style: {
      "--list-cols": wide.join(" "),
      "--list-cols-narrow": narrow.join(" "),
      "--list-text-col": textColumn,
      ...style,
    } as CSSProperties,
  } as const;
  const { ordered, ...attrs } = list;
  return (
    <div className="list-rows" data-beside={beside ? "" : undefined}>
      <Cells.Provider value={cells}>
        {ordered ? (
          <ol {...(attrs as ComponentProps<"ol">)} {...shared}>
            {children}
          </ol>
        ) : (
          <ul {...(attrs as ComponentProps<"ul">)} {...shared}>
            {children}
          </ul>
        )}
      </Cells.Provider>
    </div>
  );
}

/** The opener spans the row. The checkbox, action and menu remain independent targets. */
export function ListRow({
  name,
  meta,
  open,
  check,
  lead,
  fact,
  tone,
  badge,
  action,
  menu,
  tour,
  item = typeof name === "string" ? name : undefined,
  className = "",
  ...props
}: Omit<ComponentProps<"li">, "children"> & {
  name: ReactNode;
  /** The one dim line under the name. */
  meta?: ReactNode;
  open?: ReactElement<{
    className?: string;
    type?: string;
    children?: ReactNode;
    "aria-describedby"?: string;
  }>;
  check?: ReactElement<{
    id?: string;
    "aria-label"?: string;
    "aria-labelledby"?: string;
  }>;
  /** A sign: an icon, a crest, a plate or a day. */
  lead?: ReactNode;
  /** Shown large. With a tone it is small and takes the tone color. */
  fact?: ReactNode;
  tone?: Tone;
  badge?: ReactNode;
  action?: ReactNode;
  menu?: ReactNode;
  /** A tour step's anchor. */
  tour?: string;
  /** The id of what the row stands for: a game, a person, a pair. A special theme
   * chooses its decoration by it. Without one the name is taken. */
  item?: string | number;
}) {
  const cells = useContext(Cells);
  const metaId = useId();
  const checkId = check?.props.id ?? `${metaId}-check`;
  const nameId = `${metaId}-name`;
  const hasMeta = meta != null && meta !== false && meta !== "";
  const title = (
    <span id={nameId} className="list-row__name">
      {name}
    </span>
  );
  return (
    <li
      {...props}
      // biome-ignore lint/a11y/noRedundantRoles: Safari drops list semantics without markers.
      role="listitem"
      className={`list-row ${className}`}
      data-tour={tour}
      data-wear={item === undefined ? undefined : wearOf(item)}
    >
      {cells.check &&
        (check ? (
          <label className="list-row__check" htmlFor={checkId}>
            {cloneElement(check, {
              id: checkId,
              ...(!check.props["aria-label"] && !check.props["aria-labelledby"]
                ? { "aria-labelledby": nameId }
                : {}),
            })}
          </label>
        ) : (
          <span className="list-row__check" />
        ))}
      {cells.lead && <span className="list-row__lead">{lead}</span>}
      <span className="list-row__text">
        {open
          ? cloneElement(
              open,
              {
                ...(open.type === "button" && !open.props.type
                  ? { type: "button" }
                  : {}),
                className: ["list-row__open", open.props.className]
                  .filter(Boolean)
                  .join(" "),
                "aria-describedby":
                  [open.props["aria-describedby"], hasMeta && metaId]
                    .filter(Boolean)
                    .join(" ") || undefined,
              },
              title,
            )
          : title}
        {hasMeta ? (
          <span className="list-row__meta" id={metaId}>
            {meta}
          </span>
        ) : null}
      </span>
      {cells.fact && (
        <span className="list-row__fact" data-status-tone={tone}>
          {fact}
        </span>
      )}
      {(cells.badge || cells.action) && (
        <span className="list-row__end">
          {cells.badge && <span className="list-row__badge">{badge}</span>}
          {cells.action && <span className="list-row__action">{action}</span>}
        </span>
      )}
      {cells.last && (
        <span className="list-row__last">
          {menu ??
            (open ? (
              <ChevronRight
                size={18}
                aria-hidden
                className="list-row__chevron"
              />
            ) : null)}
        </span>
      )}
    </li>
  );
}
