import { X } from "lucide-react";
import {
  Fragment,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button, IconButton } from "./buttons.js";
import {
  nextSort,
  pageRange,
  type RowId,
  rowAfter,
  type Sort,
  selectRows,
  stretch,
  tickable,
} from "./data-table-state.js";
import { Empty } from "./states.js";
import { wearOf } from "./wear.js";

export type DataColumn = {
  key: string;
  label: string;
  /** Figures, set to the end. */
  num?: boolean;
  /** The heading sorts. The caller puts the rows in order. */
  sort?: boolean;
  /** Left out on a narrow screen. */
  extra?: boolean;
  /** Running text that may wrap on a wide screen. */
  long?: boolean;
  width?: string;
};

export type DataRow = {
  id: RowId;
  /** Names the row's checkbox. */
  name?: string;
  /** One per column. The first heads the row. */
  cells: readonly ReactNode[];
  current?: boolean;
  className?: string;
  /** Cannot be ticked: it has no box. */
  fixed?: boolean;
  /** What a stretch of rows shares, such as a month. A heading says it once,
   * over the first of them. */
  group?: string;
};

function Tick({
  label,
  checked,
  mixed = false,
  tabbed,
  disabled,
  onClick,
}: {
  label: string;
  checked: boolean;
  mixed?: boolean;
  tabbed: boolean;
  disabled?: boolean;
  onClick(event: MouseEvent<HTMLInputElement>): void;
}) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (box.current) box.current.indeterminate = mixed;
  }, [mixed]);
  return (
    <label className="ui-data-table__tick">
      <input
        ref={box}
        type="checkbox"
        aria-label={label}
        checked={checked}
        tabIndex={tabbed ? undefined : -1}
        disabled={disabled}
        onChange={() => {}}
        onClick={onClick}
      />
    </label>
  );
}

/** Columns that may be left out give way whole, the last first, until the rest fit. */
function dropColumns(root: HTMLElement, table: HTMLTableElement) {
  const heads = [...(table.tHead?.rows[0]?.cells ?? [])];
  const extra = (head?: Element) =>
    head?.classList.contains("ui-data-table__extra");
  if (!heads.some(extra)) return;
  const cols = [...table.querySelectorAll("col")];
  // The checkbox column has no <col>.
  const ticks = heads.length - cols.length;
  table.removeAttribute("data-gone");
  for (const col of cols) col.removeAttribute("data-gone");
  const gone: number[] = [];
  for (let i = heads.length - 1; i >= 0; i--) {
    if (table.offsetWidth <= root.clientWidth) return;
    if (!extra(heads[i])) continue;
    gone.push(i + 1);
    table.setAttribute("data-gone", gone.join(" "));
    cols[i - ticks]?.setAttribute("data-gone", "");
  }
}

/** Rows that sort, tick and open. The rows are one tab stop: arrows walk,
 * Enter opens, Space ticks, Shift ticks a stretch and Escape lets go. */
export function DataTable({
  label,
  columns,
  rows,
  sort,
  onSort,
  selected = [],
  onSelect,
  onOpen,
  bulk,
  none = "None yet.",
  size = 100,
  stackEarly = false,
  fold = false,
  found = "",
}: {
  label: string;
  columns: readonly DataColumn[];
  rows: readonly DataRow[];
  sort?: Sort;
  onSort?(sort: Sort): void;
  selected?: readonly RowId[];
  onSelect?(ids: RowId[]): void;
  onOpen?(id: RowId): void;
  /** Actions on the ticked rows. */
  bulk?: ReactNode;
  none?: ReactNode;
  /** Rows on one page. */
  size?: number;
  /** Stack below tablet width, for tables with many columns and none left out. */
  stackEarly?: boolean;
  /** With large text on a phone a row is what it says, without a head and
   * without the names of its columns. For rows that need none to be read. */
  fold?: boolean;
  /** What the rows were searched by. Another search starts at the first page. */
  found?: string;
}) {
  const [first, setFirst] = useState(0);
  const [at, setAt] = useState<RowId>();
  const anchor = useRef<RowId>(undefined);
  const body = useRef<HTMLTableSectionElement>(null);
  const order = JSON.stringify([sort?.column, sort?.direction, found]);
  const [ordered, setOrdered] = useState(order);
  if (ordered !== order) {
    setOrdered(order);
    setFirst(0);
  }
  const frame = useRef<HTMLElement>(null);
  // Each render, as new cells arrive unmarked. The first notice comes before paint.
  useLayoutEffect(() => {
    const root = frame.current;
    const table = root?.querySelector("table");
    if (!root || !table) return;
    const watch = new ResizeObserver(() => dropColumns(root, table));
    watch.observe(root);
    watch.observe(table);
    return () => watch.disconnect();
  });
  if (!rows.length) return <Empty>{none}</Empty>;

  const { from, to } = pageRange(rows.length, size, first);
  const page = rows.slice(from, to);
  const ids = page.map((row) => row.id);
  const ticked = new Set(selected);
  const free = tickable(page);
  const onPage = free.filter((id) => ticked.has(id)).length;
  const stop = at !== undefined && ids.includes(at) ? at : ids[0];
  const walks = !!(onOpen || onSelect);
  const width = columns.length + (onSelect ? 1 : 0);

  function tick(id: RowId, on: boolean, extend: boolean) {
    if (!free.includes(id)) return;
    const some =
      extend && anchor.current !== undefined
        ? stretch(ids, anchor.current, id).filter((one) => free.includes(one))
        : [id];
    if (!extend) anchor.current = id;
    onSelect?.(selectRows(selected, some, on));
  }

  function keys(event: KeyboardEvent<HTMLTableRowElement>, index: number) {
    if (event.target !== event.currentTarget) return;
    const id = ids[index] as RowId;
    const next = rowAfter(event.key, index, ids.length);
    if (next !== null) {
      event.preventDefault();
      const other = ids[next] as RowId;
      if (event.shiftKey && onSelect)
        onSelect(
          selectRows(
            selected,
            [id, other].filter((one) => free.includes(one)),
            true,
          ),
        );
      setAt(other);
      body.current
        ?.querySelectorAll<HTMLElement>(":scope > tr[data-row]")
        [next]?.focus();
    } else if (event.key === "Enter" && onOpen) {
      event.preventDefault();
      onOpen(id);
    } else if (event.key === " " && onSelect) {
      event.preventDefault();
      tick(id, !ticked.has(id), event.shiftKey);
    } else if (event.key === "Escape" && ticked.size && onSelect) {
      event.stopPropagation();
      onSelect([]);
    }
  }

  const align = (column: DataColumn) =>
    [
      column.num && "num",
      column.extra && "ui-data-table__extra",
      column.long && "ui-data-table__long",
    ]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <section
      ref={frame}
      aria-label={label}
      className="ui-data-table"
      // A table whose rows do nothing is one stop, so keys can scroll to it.
      tabIndex={walks ? undefined : 0}
      data-early={stackEarly || undefined}
      data-fold={fold || undefined}
      data-walks={walks || undefined}
    >
      <table aria-label={label}>
        {columns.some((column) => column.width) && (
          <colgroup>
            {columns.map((column) => (
              <col
                key={column.key}
                className={align(column)}
                style={{ inlineSize: column.width }}
              />
            ))}
          </colgroup>
        )}
        <thead>
          <tr>
            {onSelect && (
              <th className="ui-data-table__ticks">
                <Tick
                  label="Select all"
                  checked={onPage > 0 && onPage === free.length}
                  mixed={onPage > 0 && onPage < free.length}
                  tabbed
                  disabled={!free.length}
                  onClick={() =>
                    onSelect(selectRows(selected, free, onPage !== free.length))
                  }
                />
              </th>
            )}
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={align(column)}
                aria-sort={
                  sort?.column === column.key ? sort.direction : undefined
                }
              >
                {column.sort && onSort ? (
                  <button
                    type="button"
                    onClick={() => onSort(nextSort(sort, column.key))}
                  >
                    {column.label}
                  </button>
                ) : (
                  column.label
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody ref={body}>
          {page.map((row, index) => (
            <Fragment key={row.id}>
              {row.group && row.group !== page[index - 1]?.group && (
                <tr className="ui-data-table__group">
                  <th scope="colgroup" colSpan={width}>
                    {row.group}
                  </th>
                </tr>
              )}
              <tr
                data-row=""
                className={row.className}
                tabIndex={walks ? (row.id === stop ? 0 : -1) : undefined}
                data-ticked={ticked.has(row.id) || undefined}
                data-wear={wearOf(row.id)}
                aria-current={row.current || undefined}
                onFocus={walks ? () => setAt(row.id) : undefined}
                onKeyDown={walks ? (event) => keys(event, index) : undefined}
                onClick={
                  onOpen
                    ? (event) => {
                        const target = event.target as Element;
                        // A row's menu stands outside it and still sends its presses here.
                        if (
                          event.currentTarget.contains(target) &&
                          !target.closest("a, button, input, label, select")
                        )
                          onOpen(row.id);
                      }
                    : undefined
                }
              >
                {onSelect && (
                  <td className="ui-data-table__ticks">
                    {!row.fixed && (
                      <Tick
                        label={`Select ${row.name ?? row.id}`}
                        checked={ticked.has(row.id)}
                        tabbed={false}
                        onClick={(event) =>
                          tick(row.id, !ticked.has(row.id), event.shiftKey)
                        }
                      />
                    )}
                  </td>
                )}
                {columns.map((column, i) =>
                  i === 0 ? (
                    <th key={column.key} scope="row" className={align(column)}>
                      {row.cells[i]}
                    </th>
                  ) : (
                    <td
                      key={column.key}
                      className={align(column)}
                      data-label={
                        column.label === "Actions" ? "" : column.label
                      }
                    >
                      {row.cells[i]}
                    </td>
                  ),
                )}
              </tr>
            </Fragment>
          ))}
        </tbody>
      </table>
      {rows.length > size && (
        <nav className="ui-data-table__pages" aria-label={`${label} pages`}>
          <span role="status">
            {from + 1}–{to} of {rows.length}
          </span>
          {/* Never `disabled`: at an end the keys stay on the button. */}
          <Button
            aria-disabled={from === 0 || undefined}
            onClick={() => from > 0 && setFirst(from - size)}
          >
            Previous
          </Button>
          <Button
            aria-disabled={to === rows.length || undefined}
            onClick={() => to < rows.length && setFirst(from + size)}
          >
            Next
          </Button>
        </nav>
      )}
      {onSelect && ticked.size > 0 && (
        <div className="ui-data-table__bulk">
          <div>
            <b role="status">{ticked.size} selected</b>
            {bulk}
            <IconButton label="Clear selection" onClick={() => onSelect([])}>
              <X aria-hidden size={20} />
            </IconButton>
          </div>
        </div>
      )}
    </section>
  );
}
