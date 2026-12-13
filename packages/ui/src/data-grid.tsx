import {
  Fragment,
  type KeyboardEvent,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Empty } from "./feedback.js";
import { GridEdit } from "./grid-edit.js";
import { GridSpace, useGridWindow } from "./grid-window.js";
import { type Cell, type Collection, TableFrame } from "./table-frame.js";

export type GridColumn<Row> = Cell<Row> & {
  editor?: (row: Row) => ReactNode;
  save?: (row: Row, data: FormData) => void | Promise<void>;
  validate?: (row: Row, data: FormData) => string | undefined;
  readOnly?: (row: Row) => boolean;
};
type Props<Row> = Collection<Row> & {
  columns: readonly GridColumn<Row>[];
  virtual?: boolean;
};
type Position = { row: string; column: string };
type Edit = Position & { original: string | number };
function cell(target: EventTarget) {
  return target instanceof Element && !target.closest("form.ui-data-editor")
    ? target.closest<HTMLTableCellElement>("[data-grid-col]")
    : null;
}
function countVisible(port: HTMLElement) {
  const bounds = port.getBoundingClientRect();
  const head =
    port.querySelector("thead")?.getBoundingClientRect().bottom ?? bounds.top;
  return Math.max(
    1,
    Array.from(port.querySelectorAll("tr[data-grid-row]")).filter((row) => {
      const rect = row.getBoundingClientRect();
      return rect.top >= head && rect.bottom <= bounds.bottom;
    }).length,
  );
}

/** Only data cells enter the roving tab order. While editing, the native
 * controls own all navigation keys and the grid keeps its row mounted. */
export function DataGrid<Row>({
  label,
  rows,
  columns,
  rowKey,
  virtual = false,
  pin,
  empty = "No entries.",
}: Props<Row>) {
  const viewport = useRef<HTMLElement>(null);
  const restore = useRef(false);
  const [cursor, move] = useState<Position>();
  const [draft, edit] = useState<Edit>();
  const keys = rows.map(rowKey);
  const activeRow = Math.max(0, cursor ? keys.indexOf(cursor.row) : 0);
  const activeCol = Math.max(
    0,
    columns.findIndex((col) => col.key === cursor?.column),
  );
  const editing =
    draft &&
    keys[activeRow] === draft.row &&
    columns[activeCol]?.key === draft.column
      ? draft
      : undefined;
  const { lines, after } = useGridWindow(viewport, keys, activeRow, virtual);

  useLayoutEffect(() => {
    if (draft && !editing) edit(undefined);
    if (!restore.current || editing) return;
    restore.current = false;
    const target = viewport.current?.querySelector<HTMLElement>(
      '[data-grid-col][tabindex="0"]',
    );
    target?.focus({ preventScroll: true });
    // A click inside a form can have focused this cell already.
    target?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: "instant",
    });
  });
  function select(index: number, col: number, begin = false) {
    const row = rows[index];
    const column = columns[col];
    const key = keys[index];
    if (row === undefined || !column || key === undefined) return;
    const point = { row: key, column: column.key };
    move(point);
    if (begin && column.editor && column.save && !column.readOnly?.(row)) {
      edit({ ...point, original: column.value(row) });
    } else restore.current = true;
  }
  function navigate(event: KeyboardEvent<HTMLTableElement>) {
    if (
      event.nativeEvent.isComposing ||
      event.defaultPrevented ||
      editing ||
      event.altKey ||
      !cell(event.target)
    )
      return;
    const all = event.ctrlKey || event.metaKey;
    let row = activeRow;
    let col = activeCol;
    const step =
      getComputedStyle(event.currentTarget).direction === "rtl" ? -1 : 1;
    switch (event.key) {
      case "ArrowUp":
        row--;
        break;
      case "ArrowDown":
        row++;
        break;
      case "ArrowRight":
        col += step;
        break;
      case "ArrowLeft":
        col -= step;
        break;
      case "Home":
        if (all) row = 0;
        col = 0;
        break;
      case "End":
        if (all) row = rows.length - 1;
        col = columns.length - 1;
        break;
      case "PageDown":
      case "PageUp": {
        const size = viewport.current ? countVisible(viewport.current) : 1;
        row += event.key === "PageDown" ? size : -size;
        break;
      }
      case "Enter":
      case "F2":
        event.preventDefault();
        if (!event.repeat) select(row, col, true);
        return;
      default:
        return;
    }
    event.preventDefault();
    select(
      Math.max(0, Math.min(rows.length - 1, row)),
      Math.max(0, Math.min(columns.length - 1, col)),
    );
  }
  function close() {
    restore.current = true;
    edit(undefined);
  }
  function line(index: number) {
    const row = rows[index];
    if (row === undefined) return null;
    return (
      <tr aria-rowindex={index + 2} data-grid-row={index}>
        {columns.map((column, col) => {
          const active = index === activeRow && col === activeCol;
          const canEdit =
            !!column.editor && !!column.save && !column.readOnly?.(row);
          const current = active && editing;
          const Tag = col === 0 ? "th" : "td";
          return (
            <Tag
              scope={col === 0 ? "row" : undefined}
              key={column.key}
              data-grid-col={col}
              aria-readonly={!canEdit}
              className={
                column.numeric && !current ? "ui-data-number" : undefined
              }
              tabIndex={active && !editing ? 0 : -1}
            >
              {current && column.editor && column.save ? (
                <GridEdit
                  label={`${columns[0]?.value(row)} ${column.label}`}
                  stale={current.original !== column.value(row) || !canEdit}
                  close={close}
                  validate={(data) => column.validate?.(row, data)}
                  commit={(data) => column.save?.(row, data)}
                >
                  {column.editor(row)}
                </GridEdit>
              ) : column.render ? (
                column.render(row)
              ) : (
                column.value(row)
              )}
            </Tag>
          );
        })}
      </tr>
    );
  }
  if (!rows.length || !columns.length) return <Empty>{empty}</Empty>;
  return (
    <TableFrame viewport={viewport} grid label={label} stickyHeader pin={pin}>
      <table
        className="ui-data-grid"
        // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: APG data grids retain native table rows, headers and cells.
        role="grid"
        aria-label={label}
        aria-rowcount={rows.length + 1}
        aria-colcount={columns.length}
        style={{
          minInlineSize: `calc(var(--ui-key-width) + ${columns.length - 1} * var(--ui-cell-width))`,
        }}
        onKeyDown={navigate}
        onFocus={(event) => {
          // A screen reader can focus any cell directly, bypassing the
          // arrow handlers and the tab stop left by the previous visit.
          const target = cell(event.target);
          if (!target || editing || target.tabIndex === 0) return;
          const row = keys[Number(target.parentElement?.dataset.gridRow)];
          const column = columns[Number(target.dataset.gridCol)];
          if (row !== undefined && column) move({ row, column: column.key });
        }}
        onClick={(event) => {
          const target = cell(event.target);
          if (!target) return;
          if (editing) {
            viewport.current
              ?.querySelector<HTMLElement>(
                "form.ui-data-editor :enabled:is(input,button,textarea,select)",
              )
              ?.focus({ preventScroll: true });
            return;
          }
          select(
            Number(target.parentElement?.dataset.gridRow),
            Number(target.dataset.gridCol),
            true,
          );
        }}
      >
        <thead>
          <tr aria-rowindex={1}>
            {columns.map((column) => (
              <th
                scope="col"
                key={column.key}
                className={column.numeric ? "ui-data-number" : undefined}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map(({ index, before }) => (
            <Fragment key={keys[index]}>
              <GridSpace height={before} columns={columns.length} />
              {line(index)}
            </Fragment>
          ))}
          <GridSpace height={after} columns={columns.length} />
        </tbody>
      </table>
    </TableFrame>
  );
}
