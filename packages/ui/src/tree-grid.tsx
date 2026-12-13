import { ChevronDown, ChevronRight } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { type Expansion, useBranches } from "./branch-list.js";
import { Empty } from "./feedback.js";

export type BranchColumn<T> = {
  key: string;
  label: string;
  cell: (item: T) => ReactNode;
  numeric?: boolean;
};
type Props<T> = Expansion & {
  label: string;
  rows: readonly T[];
  rowKey: (item: T) => string;
  childrenOf: (item: T) => readonly T[] | undefined;
  columns: readonly BranchColumn<T>[];
};

/** Cell-only focus keeps a single tab stop. A branch's first cell owns
 * expansion, while the row exposes its level and position among siblings. */
export function TreeGrid<T>(props: Props<T>) {
  const { label, columns, rows: items, rowKey, childrenOf } = props;
  const { rows, toggle } = useBranches(props, items, rowKey, childrenOf);
  const table = useRef<HTMLTableElement>(null);
  const restore = useRef(false);
  const [cursor, move] = useState<{ row: string; column: string }>();
  const i = Math.max(
    0,
    rows.findIndex((row) => row.value === cursor?.row),
  );
  const j = Math.max(
    0,
    columns.findIndex((column) => column.key === cursor?.column),
  );
  function visit(index: number, col: number, open = false) {
    const row = rows[index];
    const column = columns[col];
    if (!row || !column) return;
    move({ row: row.value, column: column.key });
    if (open && col === 0) toggle(row);
    restore.current = true;
  }
  useLayoutEffect(() => {
    if (!restore.current) return;
    restore.current = false;
    const cell = table.current?.querySelector<HTMLElement>('[tabindex="0"]');
    cell?.focus({ preventScroll: true });
    cell?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: "instant",
    });
  });
  if (!rows.length || !columns.length) return <Empty>No entries.</Empty>;
  return (
    <div className="ui-branch-scroll">
      <table
        ref={table}
        className="ui-branch-grid"
        // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: The treegrid uses native rows and cell headers for hierarchy.
        role="treegrid"
        aria-label={label}
        aria-readonly
        onClick={(event) => {
          if (!(event.target instanceof Element)) return;
          const cell =
            event.target.closest<HTMLTableCellElement>("[data-branch-col]");
          if (cell)
            visit(
              Number(cell.parentElement?.dataset.line),
              Number(cell.dataset.branchCol),
              true,
            );
        }}
        onKeyDown={(event) => {
          if (
            event.nativeEvent.isComposing ||
            event.defaultPrevented ||
            event.altKey
          )
            return;
          const cell =
            event.target instanceof Element &&
            event.target.closest<HTMLTableCellElement>("[data-branch-col]");
          if (!cell) return;
          const pos = Number(cell.parentElement?.dataset.line);
          const col = Number(cell.dataset.branchCol);
          const row = rows[pos];
          if (!row) return;
          const all = event.ctrlKey || event.metaKey;
          switch (event.key) {
            case "ArrowUp":
              visit(pos - 1, col);
              break;
            case "ArrowDown":
              visit(pos + 1, col);
              break;
            case "ArrowRight":
              if (!col && row.open === false) visit(pos, col, true);
              else visit(pos, col + 1);
              break;
            case "ArrowLeft":
              if (col) visit(pos, col - 1);
              else if (row.open) visit(pos, col, true);
              else
                visit(
                  rows.findIndex((item) => item.value === row.parent),
                  0,
                );
              break;
            case "Home":
              visit(all ? 0 : pos, 0);
              break;
            case "End":
              visit(all ? rows.length - 1 : pos, columns.length - 1);
              break;
            case "Enter":
            case " ":
              if (!event.repeat) visit(pos, col, true);
              break;
            default:
              return;
          }
          event.preventDefault();
        }}
      >
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                className={column.numeric ? "num" : undefined}
                scope="col"
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const Icon = row.open ? ChevronDown : ChevronRight;
            return (
              <tr
                key={row.value}
                data-line={row.index}
                aria-level={row.level}
                aria-posinset={row.position}
                aria-setsize={row.setSize}
              >
                {columns.map((column, col) => {
                  const Tag = col === 0 ? "th" : "td";
                  return (
                    <Tag
                      key={column.key}
                      scope={col === 0 ? "row" : undefined}
                      className={column.numeric ? "num" : undefined}
                      data-branch-col={col}
                      tabIndex={i === row.index && col === j ? 0 : -1}
                      aria-expanded={col === 0 ? row.open : undefined}
                    >
                      {col === 0 ? (
                        <span
                          className="ui-branch-cell"
                          style={{
                            paddingInlineStart: `${Math.min(row.level - 1, 5) * 12}px`,
                          }}
                        >
                          {row.open !== undefined && (
                            <Icon size={16} aria-hidden />
                          )}
                          <span>{column.cell(row.item)}</span>
                        </span>
                      ) : (
                        column.cell(row.item)
                      )}
                    </Tag>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
