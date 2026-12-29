import type { ReactNode } from "react";
import { FilmStyles } from "../film/styles";
import css from "../one/numbers.css?url";

/** Facts that are not of one jersey's film, set like its numbers. */
export function Figures({
  items,
}: {
  items: readonly { label: string; value: ReactNode }[];
}) {
  return (
    <div className="hone-numbers">
      <FilmStyles href={css} />
      <dl className="hone-numbers__list">
        {items.map(({ label, value }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
