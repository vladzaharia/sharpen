import type { CSSProperties } from "react";
import { ICE } from "../../../packages/ui/src/ice";
import { Plate } from "../../../packages/ui/src/plate";
import { ListRow, RowList } from "../../../packages/ui/src/rows";
import { sweaterNameAmong } from "../../../packages/ui/src/sweater-name";
import { FilmStyles } from "../../apps/hone/film/styles";
import { Ice } from "../../apps/hone/replay/ice-map";
import rink from "../../apps/hone/replay/rink.css?url";
import type { Figure } from "./figures";

/** Every number with what it is made of. With `select` a number that has moments opens them. */
export function AllFigures({
  figures,
  select,
}: {
  figures: Figure[];
  select?: (id: string) => void;
}) {
  return (
    <ul className="parts-figures__list">
      {figures.some((figure) => figure.counts) && <FilmStyles href={rink} />}
      {figures.map((figure) => {
        const row = (
          <>
            <span>{figure.name}</span>
            <span data-missing={figure.value === null || undefined}>
              <b>{figure.text}</b>
              {figure.range && <small>{figure.range}</small>}
            </span>
          </>
        );
        return (
          <li key={figure.id}>
            {figure.bands || figure.mates ? (
              <h3 className="parts-figures__head">{figure.name}</h3>
            ) : figure.moments && select ? (
              <button
                type="button"
                className="parts-figures__row"
                onClick={() => select(figure.id)}
              >
                {row}
              </button>
            ) : (
              <div className="parts-figures__row">{row}</div>
            )}
            {figure.bands && (
              <dl className="parts-figures__bands">
                {figure.bands.map(([band, share]) => (
                  <div key={band} style={{ "--share": share } as CSSProperties}>
                    <dt>{band}</dt>
                    <dd>{share}</dd>
                  </div>
                ))}
              </dl>
            )}
            {figure.mates && <Mates name={figure.name} mates={figure.mates} />}
            {figure.counts && <Dots counts={figure.counts} />}
          </li>
        );
      })}
    </ul>
  );
}

function Mates({
  name,
  mates,
}: {
  name: string;
  mates: NonNullable<Figure["mates"]>;
}) {
  const names = mates.flatMap((mate) => mate.name ?? []);
  return (
    <RowList label={name} cells={{ lead: true, fact: true }}>
      {mates.map((mate) => (
        <ListRow
          key={mate.number}
          item={mate.number}
          lead={
            <Plate
              number={mate.number}
              size={32}
              label={mate.name ? undefined : `Number ${mate.number}`}
            />
          }
          name={mate.name ? sweaterNameAmong(mate.name, names) : ""}
          fact={mate.time}
        />
      ))}
    </RowList>
  );
}

// The nine dots in the record's order, on a 200 by 85 foot sheet whose y the
// record counts from the near boards.
const DOTS = [31, 31, 80, 80, 100, 120, 120, 169, 169].map((x, i) => ({
  x,
  y: i === 4 ? 42.5 : (i < 4 ? i % 2 === 0 : i % 2 === 1) ? 64.5 : 20.5,
}));

// The ice is the same colours in every theme.
const sheet = {
  "--film-ice": ICE.sheet,
  "--film-red": ICE.red,
  "--film-blue": ICE.blue,
  "--sheet-crease": ICE.crease,
  "--sheet-board": ICE.boards,
  "--sheet-ink": ICE.ink,
} as CSSProperties;

function Dots({ counts }: { counts: number[] }) {
  return (
    <svg
      style={sheet}
      className="parts-figures__rink"
      viewBox="0 0 200 85"
      role="img"
      aria-label={`Faceoffs by dot: ${counts.join(", ")}`}
    >
      <Ice />
      {DOTS.map((dot, i) => (
        <g key={`${dot.x}-${dot.y}`}>
          <circle cx={dot.x} cy={dot.y} r="11" />
          <text x={dot.x} y={dot.y}>
            {counts[i] ?? 0}
          </text>
        </g>
      ))}
    </svg>
  );
}
