import type { ReactNode } from "react";

/** Numbers of many people, one under the other. */
export function Figures({
  label,
  name,
  columns,
  rows,
}: {
  label: string;
  /** Over the names. */
  name: string;
  columns: [short: string, words: string][];
  rows: {
    key: string;
    lead?: ReactNode;
    name: ReactNode;
    me?: boolean;
    figures: ReactNode[];
  }[];
}) {
  return (
    <table className="stride-game-before__figures" aria-label={label}>
      <thead>
        <tr>
          <th scope="col">{name}</th>
          {columns.map(([short, words]) => (
            <th key={short} scope="col">
              <abbr title={words}>{short}</abbr>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key} data-me={row.me || undefined}>
            <th scope="row">
              <span>
                {row.lead}
                {row.name}
              </span>
            </th>
            {row.figures.map((figure, index) => (
              <td key={columns[index]?.[0]}>{figure}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
