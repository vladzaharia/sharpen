import type { ReactNode } from "react";
import { DataTable } from "./data-table.js";

export function Table({
  label,
  headers,
  rows,
  empty = "None yet.",
  numeric = [],
  wide = false,
  widths,
}: {
  wide?: boolean;
  /** Fixed column widths, one per header, so tables stacked on a page line up; also keeps the columns down to tablet width. */
  widths?: string[];
  label: string;
  headers: string[];
  rows: { key: string | number; cells: ReactNode[]; className?: string }[];
  empty?: ReactNode;
  numeric?: number[];
}) {
  return (
    <DataTable
      label={label}
      none={empty}
      stackEarly={wide || !!widths}
      columns={headers.map((header, index) => ({
        key: header,
        label: header,
        num: numeric.includes(index),
        width: widths?.[index],
      }))}
      rows={rows.map(({ key, cells, className }) => ({
        id: key,
        cells,
        className,
      }))}
    />
  );
}
