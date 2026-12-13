import { ChevronRight, Search } from "lucide-react";
import {
  Children,
  type CSSProperties,
  cloneElement,
  createContext,
  type ReactElement,
  type ReactNode,
  useContext,
  useId,
} from "react";
import { TOUR_COPY } from "../src/copy";
import { RowMenu, RowMenuItem } from "./row-menu";
import { Segmented } from "./team/segmented";
import { useTourHere } from "./tour/context";
import { Button, SelectField, type SelectOption, usePageMenuTour } from "./ui";

/*
 * The dashboard list standard (decision 2026-12-11): rows, filters and page
 * actions that look and behave the same on every page. Styles live in the
 * "list standard (DB20)" block at the end of styles.css.
 */

/* Rows */

/** Which cells every row of a list has. A cell the list declares is always drawn, blank when the row has no value, so rows line up. */
export type RowCells = {
  /** A selection checkbox. */
  check?: boolean;
  /** A 32 px crest or jersey plate. */
  lead?: boolean;
  /** At most one badge or short fact. */
  badge?: boolean;
  /** At most one button. */
  action?: boolean;
  /** The last cell: the row menu, else a chevron when the row opens something, else blank. Declare it on every list that has a menu or opens rows. */
  last?: boolean;
};

const Cells = createContext<RowCells>({});

/**
 * The list of a panel: `<RowList label="Players" cells={{ check: true, lead: true, badge: true, last: true }}>` holding `ListRow`s.
 * Declare the same cells on every list of one page. Below 34rem the badge and button drop under the name.
 */
export function RowList({
  label,
  cells,
  children,
}: {
  /** Names the list for assistive technology. */
  label: string;
  cells: RowCells;
  children: ReactNode;
}) {
  // Subgrid charges row padding to the outer tracks. Let each track
  // reserve its content as well, including a plate at larger text sizes.
  const columns = [
    cells.check && "minmax(44px, max-content)",
    cells.lead && "minmax(32px, max-content)",
    "minmax(0, 1fr)",
  ];
  const wide = [
    ...columns,
    cells.badge && "auto",
    cells.action && "auto",
    cells.last && "minmax(var(--control-height), max-content)",
  ].filter(Boolean);
  const narrow = [
    ...columns,
    cells.last &&
      "minmax(var(--list-end-width, var(--control-height)), max-content)",
  ].filter(Boolean);
  const textColumn = 1 + (cells.check ? 1 : 0) + (cells.lead ? 1 : 0);
  return (
    <div className="list-rows">
      <ul
        // biome-ignore lint/a11y/noRedundantRoles: list-style none drops list semantics in Safari
        role="list"
        aria-label={label}
        style={
          {
            "--list-cols": wide.join(" "),
            "--list-cols-narrow": narrow.join(" "),
            "--list-text-col": textColumn,
          } as CSSProperties
        }
      >
        <Cells.Provider value={cells}>{children}</Cells.Provider>
      </ul>
    </div>
  );
}

/**
 * One row of a `RowList`: leading cells, the name with at most one dim line, then badge, button and last cell.
 * `open` is the element that opens the row (a router `<Link>` or a `<button onClick>`); it wraps the name and its hit area covers the whole row, while the checkbox, button and menu stay separately focusable.
 * `menu` is a `RowMenu` (disabled when the row has no actions); without one, an opening row ends in a chevron.
 * A filled button is only for a row that waits on the reader; use `variant="secondary"` for one calm action and the menu for the rest.
 */
export function ListRow({
  name,
  meta,
  open,
  check,
  lead,
  badge,
  action,
  menu,
  tour,
  className = "",
}: {
  name: ReactNode;
  /** The one dim line under the name. */
  meta?: ReactNode;
  open?: ReactElement<{
    className?: string;
    children?: ReactNode;
    "aria-describedby"?: string;
  }>;
  check?: ReactElement<{ id?: string }>;
  lead?: ReactNode;
  badge?: ReactNode;
  action?: ReactNode;
  menu?: ReactNode;
  /** A tour step's anchor. */
  tour?: string;
  className?: string;
}) {
  const cells = useContext(Cells);
  const metaId = useId();
  const checkId = check?.props.id ?? `${metaId}-check`;
  const title = <span className="list-row__name">{name}</span>;
  return (
    // biome-ignore lint/a11y/noRedundantRoles: list-style none drops list semantics in Safari
    <li role="listitem" className={`list-row ${className}`} data-tour={tour}>
      {cells.check &&
        (check ? (
          <label className="list-row__check" htmlFor={checkId}>
            {cloneElement(check, { id: checkId })}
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
                className: ["list-row__open", open.props.className]
                  .filter(Boolean)
                  .join(" "),
                "aria-describedby":
                  [open.props["aria-describedby"], meta && metaId]
                    .filter(Boolean)
                    .join(" ") || undefined,
              },
              title,
            )
          : title}
        {meta ? (
          <span className="list-row__meta" id={metaId}>
            {meta}
          </span>
        ) : null}
      </span>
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

/** A row menu that is present but has nothing to offer on this row. */
export function EmptyRowMenu({ label }: { label: string }) {
  return (
    <RowMenu label={label} disabled>
      {null}
    </RowMenu>
  );
}

/* Filters */

export type FilterSelect = {
  /** Shown inside the control, before the value: "Season". */
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  /** The words for the unfiltered value: "All seasons". */
  empty: string;
  /** Draws the current value when it needs more than its text (a team logo). The label is added in front. */
  renderValue?: (value: string) => ReactNode;
};

export type FilterSegment = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
};

/**
 * The one bar above a panel: live search first, then selects with their label inside the control, then a segmented control.
 * Wraps to full-width search and two selects a row at phone width. Never put filters inside the panel.
 */
export function FilterBar({
  search,
  selects = [],
  segment,
  tour,
}: {
  search?: {
    value: string;
    onChange: (value: string) => void;
    /** Also the accessible name. */
    placeholder: string;
  };
  selects?: FilterSelect[];
  segment?: FilterSegment;
  /** A tour step's anchor. */
  tour?: string;
}) {
  return (
    <div className="filter-bar" data-tour={tour}>
      {search && (
        <label className="filter-bar__search">
          <Search size={16} aria-hidden />
          <input
            type="search"
            aria-label={search.placeholder}
            placeholder={search.placeholder}
            value={search.value}
            onChange={(event) => search.onChange(event.target.value)}
          />
        </label>
      )}
      {selects.map((select) => (
        <SelectField
          key={select.label}
          className="filter-bar__select"
          hideLabel
          label={select.label}
          value={select.value}
          onValueChange={select.onChange}
          empty={select.empty}
          options={select.options}
          renderValue={(value) => (
            <span className="filter-bar__value">
              <span className="filter-bar__label">{select.label}</span>
              {select.renderValue ? (
                select.renderValue(value)
              ) : (
                <span>
                  {select.options.find((option) => option.value === value)
                    ?.label ?? select.empty}
                </span>
              )}
            </span>
          )}
        />
      ))}
      {segment && (
        <Segmented label={segment.label} hideLabel>
          {segment.options.map((option) => (
            <Button
              key={option.value}
              aria-pressed={segment.value === option.value}
              onClick={() => segment.onChange(option.value)}
            >
              {option.label}
            </Button>
          ))}
        </Segmented>
      )}
    </div>
  );
}

/* Page header */

/**
 * The page's buttons: the one filled primary, then every other page action in one menu.
 * Put it inside `PageHeading`. `primary` is a `<Button variant="primary">`; the children are `RowMenuItem`s. Without children there is no menu.
 */
export function PageActions({
  primary,
  menuLabel = "More actions",
  children,
}: {
  primary?: ReactNode;
  menuLabel?: string;
  children?: ReactNode;
}) {
  const tour = useTourHere();
  const hasMenu = Children.toArray(children).length > 0;
  usePageMenuTour(Boolean(tour) && hasMenu);
  return (
    <>
      {primary}
      {hasMenu && (
        <RowMenu label={menuLabel}>
          {children}
          {tour && (
            <RowMenuItem disabled={tour.running} onClick={tour.start}>
              {TOUR_COPY.button}
            </RowMenuItem>
          )}
        </RowMenu>
      )}
    </>
  );
}
