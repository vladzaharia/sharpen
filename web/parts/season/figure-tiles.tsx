import { type CSSProperties, useState } from "react";
import { ICE } from "../../../packages/ui/src/ice";
import { Metric } from "../../../packages/ui/src/metrics";
import { Plate } from "../../../packages/ui/src/plate";
import { ListRow, RowList } from "../../../packages/ui/src/rows";
import { sweaterNameAmong } from "../../../packages/ui/src/sweater-name";
import { FilmStyles } from "../../apps/hone/film/styles";
import { Ice } from "../../apps/hone/replay/ice-map";
import rink from "../../apps/hone/replay/rink.css?url";
import { Task } from "../../shell/side";
import type { Figure } from "./figures";

/**
 * The six numbers from film, and the way to the rest. With `select` a number that has moments opens them;
 * without it every number is plain text.
 */
export function FigureTiles({
  six,
  rest,
  pressed,
  select,
}: {
  six: Figure[];
  rest: Figure[];
  /** The number whose moments are shown. */
  pressed?: string;
  select?: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  // The dots have no room in the six, so they are in the side as well.
  const more = [...six.filter((figure) => figure.counts), ...rest];
  return (
    <>
      <ul className="parts-figures__six">
        {six.map((figure) => (
          <li key={figure.id}>
            <Tile
              figure={figure}
              pressed={pressed === figure.id}
              select={select}
            />
          </li>
        ))}
      </ul>
      {more.length > 0 && (
        <button
          type="button"
          className="parts-figures__all"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          All figures
        </button>
      )}
      {open && more.length > 0 && (
        <Task title="All figures" paint="plus" onClose={() => setOpen(false)}>
          <AllFigures
            figures={more}
            select={
              select &&
              ((id) => {
                setOpen(false);
                select(id);
              })
            }
          />
        </Task>
      )}
    </>
  );
}

function Tile({
  figure,
  pressed,
  select,
}: {
  figure: Figure;
  pressed: boolean;
  select?: (id: string) => void;
}) {
  // Several values do not fit a tile: the first leads, the rest follow.
  const [lead = figure.text, ...others] = figure.parts ?? [];
  const metric = (
    <Metric
      label={figure.name}
      value={figure.value}
      missing={figure.text}
      formatValue={() => lead}
    >
      {(figure.range || others.length > 0) && (
        <small>{figure.range ?? others.join(", ")}</small>
      )}
    </Metric>
  );
  if (!figure.moments || !select)
    return <div className="parts-figures__cell">{metric}</div>;
  return (
    <button
      type="button"
      className="parts-figures__cell"
      data-figure={figure.id}
      aria-pressed={pressed}
      onClick={() => select(figure.id)}
    >
      {metric}
    </button>
  );
}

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
              {!figure.bands &&
                !figure.mates &&
                (figure.parts ?? [figure.text]).map((part) => (
                  <b key={part}>{part}</b>
                ))}
              {figure.range && <small>{figure.range}</small>}
            </span>
          </>
        );
        return (
          <li key={figure.id}>
            {figure.moments && select ? (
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
