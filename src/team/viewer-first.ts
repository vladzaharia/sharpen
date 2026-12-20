/** Reorder choices for display only. Keep ties (including matching jerseys)
 * in their original order and never change the source or the selected item. */
export function viewerFirst<T>(
  rows: readonly T[],
  isViewer: (row: T) => boolean,
) {
  const mine: T[] = [];
  const rest: T[] = [];
  for (const row of rows) (isViewer(row) ? mine : rest).push(row);
  return mine.concat(rest);
}
