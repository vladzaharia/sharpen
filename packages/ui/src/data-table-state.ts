export type RowId = string | number;
export type Sort = { column: string; direction: "ascending" | "descending" };

/** The other way round on the sorted column; upwards on a new one. */
export function nextSort(sort: Sort | undefined, column: string): Sort {
  const up = sort?.column !== column || sort.direction !== "ascending";
  return { column, direction: up ? "ascending" : "descending" };
}

/** Where a key moves from row `at`, or null when the key does not move. */
export function rowAfter(key: string, at: number, count: number) {
  const to = {
    ArrowUp: at - 1,
    ArrowDown: at + 1,
    Home: 0,
    End: count - 1,
  }[key];
  return to === undefined ? null : Math.max(0, Math.min(count - 1, to));
}

/** `ids` switched on or off in `selected`. */
export function selectRows(
  selected: readonly RowId[],
  ids: readonly RowId[],
  on: boolean,
): RowId[] {
  const set = new Set(selected);
  for (const id of ids)
    if (on) set.add(id);
    else set.delete(id);
  return [...set];
}

/** The ids from one row to another, in the order shown. */
export function stretch(ids: readonly RowId[], from: RowId, to: RowId) {
  const a = ids.indexOf(from);
  const b = ids.indexOf(to);
  if (a < 0 || b < 0) return [to];
  return ids.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** The first row and the end of the page that holds `first`. */
export function pageRange(total: number, size: number, first: number) {
  const last = Math.max(0, Math.ceil(total / size) - 1) * size;
  const from = Math.max(0, Math.min(first, last));
  return { from, to: Math.min(total, from + size) };
}

/** The rows that can be ticked. */
export const tickable = (rows: readonly { id: RowId; fixed?: boolean }[]) =>
  rows.filter((row) => !row.fixed).map((row) => row.id);
