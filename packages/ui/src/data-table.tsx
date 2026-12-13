import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import { Fragment, type ReactNode, useId, useRef, useState } from "react";
import { Button, IconButton } from "./buttons.js";
import { Checkbox } from "./choices.js";
import { Pagination } from "./destinations.js";
import { Empty } from "./feedback.js";
import { Inline, Stack } from "./flow.js";
import { SearchField } from "./input-fields.js";
import { Popover } from "./popups.js";
import { type Cell, type Collection, TableFrame } from "./table-frame.js";

export type DataColumn<Row> = Cell<Row> & {
  sortable?: boolean;
  compare?: (left: Row, right: Row) => number;
  hideable?: boolean;
};
export type DataSort = { key: string; direction: "ascending" | "descending" };

export type DataSelection<Row> = {
  value: readonly string[];
  onValueChange: (keys: string[]) => void;
  disabled?: (row: Row) => boolean;
};
type Props<Row> = Collection<Row> & {
  columns: readonly DataColumn<Row>[];
  stickyHeader?: boolean;
  searchLabel?: string;
  matches?: (row: Row, query: string) => boolean;
  columnsLabel?: string;
  defaultHidden?: readonly string[];
  sort?: DataSort | null;
  defaultSort?: DataSort;
  onSortChange?: (sort: DataSort | null) => void;
  groupBy?: (row: Row) => string;
  pageSize?: number;
  details?: (row: Row) => ReactNode;
  selection?: DataSelection<Row>;
};

function update(
  values: readonly string[],
  keys: readonly string[],
  add: boolean,
) {
  const result = new Set(values);
  for (const key of keys) {
    if (add) result.add(key);
    else result.delete(key);
  }
  return [...result];
}
function groups<Row>(rows: readonly Row[], groupBy?: (row: Row) => string) {
  const result = new Map<string, Row[]>();
  for (const row of rows) {
    const group = groupBy?.(row) ?? "";
    const members = result.get(group) ?? [];
    members.push(row);
    result.set(group, members);
  }
  return result;
}
const order = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
function sorted<Row>(
  rows: readonly Row[],
  column: DataColumn<Row> | undefined,
  sort: DataSort | null,
) {
  if (!column?.sortable || !sort) return rows;
  const compare =
    column.compare ??
    ((a: Row, b: Row) => {
      const x = column.value(a);
      const y = column.value(b);
      return typeof x === "number" && typeof y === "number"
        ? x - y
        : order.compare(String(x), String(y));
    });
  return [...rows].sort(
    (a, b) => (sort.direction === "ascending" ? 1 : -1) * compare(a, b),
  );
}

function Check({
  name,
  checked,
  mixed,
  disabled,
  onChange,
}: {
  name: string;
  checked: boolean;
  mixed?: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="ui-data-check">
      <Checkbox
        label={<span className="sr-only">{name}</span>}
        checked={checked}
        indeterminate={mixed}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </div>
  );
}

export function DataTable<Row>({
  label,
  rows,
  columns,
  rowKey,
  searchLabel,
  matches,
  columnsLabel,
  defaultHidden = [],
  defaultSort,
  sort,
  onSortChange,
  pageSize,
  selection,
  groupBy,
  details,
  stickyHeader,
  pin,
  empty = "No entries.",
}: Props<Row>) {
  const id = useId();
  const viewport = useRef<HTMLElement>(null);
  const [query, search] = useState("");
  const [hidden, setHidden] = useState(defaultHidden);
  const [expanded, expand] = useState<readonly string[]>([]);
  const [choice, setSort] = useState<DataSort | null>(defaultSort ?? null);
  const [requested, go] = useState(1);
  const optional = columns.filter(
    (column, i) => i > 0 && column.hideable !== false,
  );
  const visible = columns.filter(
    (column) => !optional.includes(column) || !hidden.includes(column.key),
  );
  const current = sort === undefined ? choice : sort;
  const sortColumn = visible.find((column) => column.key === current?.key);
  const text = query.trim();
  const words = text.toLocaleLowerCase().split(/\s+/);
  const filtered = !text
    ? rows
    : rows.filter((row) => {
        if (matches) return matches(row, text);
        const terms = visible
          .map((column) => column.value(row))
          .join(" ")
          .toLocaleLowerCase();
        return words.every((word) => terms.includes(word));
      });
  const ordered = sorted(filtered, sortColumn, current);
  // Keep a group together when paginating interleaved source rows.
  const records = groupBy
    ? [...groups(ordered, groupBy).values()].flat()
    : ordered;
  const size =
    pageSize && Number.isSafeInteger(pageSize) && pageSize > 0
      ? pageSize
      : Math.max(1, records.length);
  const pages = Math.max(1, Math.ceil(records.length / size));
  const page = Math.min(requested, pages);
  const shown = records.slice((page - 1) * size, page * size);
  const selected = new Set(selection?.value);
  const enabled = shown
    .filter((row) => !selection?.disabled?.(row))
    .map(rowKey);
  const count = enabled.filter((key) => selected.has(key)).length;
  function reset(page: number) {
    go(page);
    if (viewport.current) viewport.current.scrollTop = 0;
  }
  function change(next: DataSort | null) {
    if (sort === undefined) setSort(next);
    onSortChange?.(next);
    reset(1);
  }
  function heading(column: DataColumn<Row>) {
    const active = sortColumn === column ? current?.direction : undefined;
    const Arrow =
      active === "ascending"
        ? ArrowUp
        : active === "descending"
          ? ArrowDown
          : ArrowUpDown;
    return (
      <th
        key={column.key}
        scope="col"
        className={column.numeric ? "ui-data-number" : undefined}
        aria-sort={active}
      >
        {column.sortable ? (
          <Button
            variant="quiet"
            onClick={() =>
              change(
                active === "descending"
                  ? null
                  : {
                      key: column.key,
                      direction: active ? "descending" : "ascending",
                    },
              )
            }
          >
            <span>{column.label}</span>
            <Arrow size={15} aria-hidden />
          </Button>
        ) : (
          column.label
        )}
      </th>
    );
  }
  const span = visible.length + Number(!!selection);
  function line(row: Row, index: number) {
    const key = rowKey(row);
    const name = String(visible[0]?.value(row) ?? "");
    const open = details && expanded.includes(key);
    const detailId = `${id}-detail-${index}`;
    const Arrow = open ? ChevronDown : ChevronRight;
    return (
      <Fragment key={key}>
        <tr data-selected={selected.has(key) || undefined}>
          {selection && (
            <td className="ui-data-select">
              <Check
                name={`Select ${name}`}
                checked={selected.has(key)}
                disabled={selection.disabled?.(row)}
                onChange={(mark) =>
                  selection.onValueChange(update(selection.value, [key], mark))
                }
              />
            </td>
          )}
          {visible.map((column, i) => {
            const value = column.render
              ? column.render(row)
              : column.value(row);
            const className = column.numeric ? "ui-data-number" : undefined;
            if (i)
              return (
                <td key={column.key} className={className}>
                  {value}
                </td>
              );
            return (
              <th key={column.key} scope="row" className={className}>
                {details ? (
                  <div className="ui-data-detail">
                    <IconButton
                      variant="quiet"
                      label={`${open ? "Hide" : "Show"} ${name} details`}
                      aria-expanded={!!open}
                      aria-controls={open ? detailId : undefined}
                      onClick={() => expand(update(expanded, [key], !open))}
                    >
                      <Arrow size={16} aria-hidden />
                    </IconButton>
                    <span>{value}</span>
                  </div>
                ) : (
                  value
                )}
              </th>
            );
          })}
        </tr>
        {open && (
          <tr>
            <td colSpan={span} id={detailId} className="ui-data-extra">
              {details?.(row)}
            </td>
          </tr>
        )}
      </Fragment>
    );
  }
  const chooser = columnsLabel && optional.length > 0;
  let index = 0;
  return (
    <Stack gap="sm" className="ui-data">
      {(searchLabel || chooser) && (
        <Inline className="ui-data-tools" align="end">
          {searchLabel && (
            <SearchField
              label={searchLabel}
              value={query}
              onChange={(event) => {
                search(event.currentTarget.value);
                reset(1);
              }}
            />
          )}
          {chooser && (
            <Popover
              label={columnsLabel}
              trigger={<Button>{columnsLabel}</Button>}
            >
              <Stack gap="xs">
                {optional.map((column) => (
                  <Checkbox
                    key={column.key}
                    label={column.label}
                    checked={!hidden.includes(column.key)}
                    onCheckedChange={(show) => {
                      setHidden(update(hidden, [column.key], !show));
                      if (!show && sortColumn === column) change(null);
                      else reset(1);
                    }}
                  />
                ))}
              </Stack>
            </Popover>
          )}
        </Inline>
      )}
      {!shown.length || !visible.length ? (
        <div role="status">
          <Empty>{text ? "No matches." : empty}</Empty>
        </div>
      ) : (
        <TableFrame
          viewport={viewport}
          label={label}
          stickyHeader={stickyHeader}
          pin={pin}
        >
          <table aria-label={label}>
            <thead>
              <tr>
                {selection && (
                  <th scope="col" className="ui-data-select">
                    <Check
                      name={pages > 1 ? "Select this page" : "Select all rows"}
                      disabled={!enabled.length}
                      checked={!!enabled.length && count === enabled.length}
                      mixed={count > 0 && count < enabled.length}
                      onChange={(mark) =>
                        selection.onValueChange(
                          update(selection.value, enabled, mark),
                        )
                      }
                    />
                  </th>
                )}
                {visible.map(heading)}
              </tr>
            </thead>
            {Array.from(groups(shown, groupBy), ([group, members]) => (
              <tbody key={group}>
                {group && (
                  <tr>
                    <th colSpan={span} scope="rowgroup">
                      {group}
                    </th>
                  </tr>
                )}
                {members.map((row) => line(row, index++))}
              </tbody>
            ))}
          </table>
        </TableFrame>
      )}
      {pages > 1 && (
        <Pagination
          label={`${label} pages`}
          page={page}
          pageCount={pages}
          onPageChange={reset}
        />
      )}
    </Stack>
  );
}
