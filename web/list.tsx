import { Search } from "lucide-react";
import { Children, type ReactNode } from "react";
import { RowMenu } from "./row-menu";
import { Segmented } from "./team/segmented";
import { Button, SelectField, type SelectOption } from "./ui";
import "./list.css";

export { ListRow, type RowCells, RowList } from "../packages/ui/src";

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
  const hasMenu = Children.toArray(children).length > 0;
  return (
    <>
      {primary}
      {hasMenu && <RowMenu label={menuLabel}>{children}</RowMenu>}
    </>
  );
}
