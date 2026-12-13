import type { ReactNode } from "react";
import { Empty } from "./feedback.js";

export function Panel({
  title,
  actions,
  children,
  className = "",
  ...anchor
}: {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`} {...anchor}>
      {title && (
        <header className="panel-heading">
          <h2>{title}</h2>
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

/* Tables: scroll when wide, stack in narrow containers. */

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
  if (!rows.length) return <Empty>{empty}</Empty>;
  const align = (index: number) =>
    numeric.includes(index) ? "num" : undefined;
  return (
    <section
      className={`table-scroll ${wide ? "table-scroll--wide" : ""} ${
        widths ? "table-scroll--fixed table-scroll--roomy" : ""
      }`}
      aria-label={label}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the scroll region is keyboard scrollable.
      tabIndex={0}
    >
      <table>
        {widths && (
          <colgroup>
            {widths.map((width, index) => (
              <col key={headers[index]} style={{ inlineSize: width }} />
            ))}
          </colgroup>
        )}
        <thead>
          <tr>
            {headers.map((header, index) => (
              <th key={header} scope="col" className={align(index)}>
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, cells, className }) => (
            <tr key={key} className={className}>
              {cells.map((cell, index) =>
                index === 0 ? (
                  <th key={headers[index]} scope="row">
                    {cell}
                  </th>
                ) : (
                  <td
                    key={headers[index]}
                    className={align(index)}
                    data-label={
                      headers[index] === "Actions" ? "" : headers[index]
                    }
                  >
                    {cell}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
