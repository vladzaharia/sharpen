import {
  type CSSProperties,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { ICE } from "../../../../packages/ui/src/ice";
import { Metric } from "../../../../packages/ui/src/metrics";
import { Plate } from "../../../../packages/ui/src/plate";
import { ListRow, RowList } from "../../../../packages/ui/src/rows";
import { sweaterNameAmong } from "../../../../packages/ui/src/sweater-name";
import {
  printColor,
  printLabel,
  printNumber,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import type { Film } from "../../../../src/team/film-types";
import { Task } from "../../../shell/side";
import { FilmStyles } from "../film/styles";
import type { Narrowed } from "./clips-list";
import { ReadContext } from "./context";
import { type Figure, type FiguresAnswer, pickSix } from "./figures";
import { Ice } from "./ice-map";
import rink from "./rink.css?url";
import type { Desk } from "./use-desk";

/** The numbers for whoever is picked, or the team's. Nothing is kept. */
function useAnswer(
  id: string,
  key: number | undefined,
  active: boolean,
  revision: number,
) {
  const read = useContext(ReadContext)?.figures;
  const [held, hold] = useState<{
    read: typeof read;
    id: string;
    key?: number;
    answer?: FiguresAnswer;
  }>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `revision` asks again
  useEffect(() => {
    if (!read || !active) return;
    const stop = new AbortController();
    const jersey =
      key !== undefined && validColor(printColor(key))
        ? { number: printNumber(key), color: printColor(key) }
        : undefined;
    const done = (answer?: FiguresAnswer) => {
      if (!stop.signal.aborted)
        hold({
          read,
          id,
          key,
          answer: answer?.figures?.length ? answer : undefined,
        });
    };
    read(id, jersey, stop.signal)
      .then(async (response) =>
        done(
          response.ok ? ((await response.json()) as FiguresAnswer) : undefined,
        ),
      )
      .catch(() => done());
    return () => stop.abort();
  }, [read, id, key, active, revision]);
  // The last answer stays up while the next is read, so nothing jumps.
  if (!active || !held || held.id !== id || held.read !== read) return;
  return (
    held.answer && { ...held, answer: held.answer, stale: held.key !== key }
  );
}

export function useFilmNumbers(desk: Desk, way: string, studying: unknown) {
  const key = desk.shirt ?? desk.picked?.number;
  const held = useAnswer(
    desk.id,
    key,
    !studying && (way === "film" || way === "line" || way === "heat"),
    desk.revision,
  );
  const [chosen, choose] = useState<{
    owner: string;
    key?: number;
    figure: string;
  }>();
  // A change of player closes the narrowed clips, and going back does not open them again.
  if (chosen && chosen.key !== key) choose(undefined);
  const wants = useRef(false);
  const [open, setOpen] = useState(false);
  const owner = `${desk.id}:${held?.key}`;
  const shown = held && { ...held, ...pickSix(held.answer) };
  const figure =
    chosen?.owner === owner
      ? [...(shown?.six ?? []), ...(shown?.rest ?? [])].find(
          (f) => f.id === chosen.figure,
        )
      : undefined;
  const narrowed: Narrowed | undefined = figure?.moments && {
    id: figure.id,
    name: figure.name,
    moments: figure.moments,
    wanted: () => wants.current,
    taken: () => {
      wants.current = false;
    },
    back: () => {
      choose(undefined);
      setTimeout(() =>
        document
          .querySelector<HTMLElement>(`[data-figure="${figure.id}"]`)
          ?.focus(),
      );
    },
  };
  return {
    shown: shown?.six.length || shown?.rest.length ? shown : undefined,
    narrowed,
    select: (id: string) => {
      wants.current = true;
      choose({ owner, key, figure: id });
    },
    all: { open, set: setOpen },
  };
}
type FilmFigures = ReturnType<typeof useFilmNumbers>;

const single = (figure: Figure) =>
  !figure.counts && !figure.mates && !figure.bands;
/** What the six leave out, the single figures first. The dots have no room in the six, so they are here as well. */
export function inSide(shown: FilmFigures["shown"]) {
  if (!shown) return [];
  const { six, rest } = shown;
  return [
    ...rest.filter(single),
    ...six.filter((figure) => figure.counts),
    ...rest.filter((figure) => !single(figure)),
  ];
}

export function FilmNumbers({
  figures,
  report,
}: {
  figures: FilmFigures;
  report?: Film;
}) {
  const { shown, narrowed, select, all } = figures;
  if (!shown) return null;
  const { six, key, stale, answer } = shown;
  // Whose they are, unless the report above already says so.
  const heading =
    answer.about === "team"
      ? "Team"
      : key !== undefined && report?.number !== printNumber(key)
        ? printLabel(key)
        : undefined;
  return (
    <div className="hone-figures" aria-busy={stale || undefined}>
      {heading && <h3>{heading}</h3>}
      <ul className="hone-figures__six">
        {six.map((figure) => (
          <li key={figure.id}>
            <Tile
              figure={figure}
              pressed={narrowed?.id === figure.id}
              select={select}
            />
          </li>
        ))}
      </ul>
      {inSide(shown).length > 0 && (
        <button
          type="button"
          className="hone-figures__all"
          aria-haspopup="dialog"
          onClick={() => all.set(true)}
        >
          All figures
        </button>
      )}
    </div>
  );
}

/** Stands beside the ways to watch, not in one: what loads under the figures must not close it. */
export function AllFiguresSide({ figures }: { figures: FilmFigures }) {
  const { shown, select, all } = figures;
  const some = inSide(shown);
  if (!all.open || !some.length) return null;
  return (
    <Task
      title="All figures"
      paint="plus"
      onClose={() => {
        all.set(false);
        // The button that opened it can have been drawn anew meanwhile.
        setTimeout(() => {
          if (document.activeElement === document.body)
            document
              .querySelector<HTMLElement>(".hone-figures__all")
              ?.focus({ preventScroll: true });
        });
      }}
    >
      <AllFigures
        figures={some}
        select={(id) => {
          all.set(false);
          select(id);
        }}
      />
    </Task>
  );
}

function Tile({
  figure,
  pressed,
  select,
}: {
  figure: Figure;
  pressed: boolean;
  select: (id: string) => void;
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
  if (!figure.moments)
    return <div className="hone-figures__cell">{metric}</div>;
  return (
    <button
      type="button"
      className="hone-figures__cell"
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
  select: (id: string) => void;
}) {
  return (
    <ul className="hone-figures__list">
      {figures.some((figure) => figure.counts) && <FilmStyles href={rink} />}
      {figures.map((figure) => {
        const row = (
          <>
            <span>{figure.name}</span>
            <span data-missing={figure.value === null || undefined}>
              {(figure.parts ?? [figure.text]).map((part) => (
                <b key={part}>{part}</b>
              ))}
              {figure.range && <small>{figure.range}</small>}
            </span>
          </>
        );
        return (
          <li key={figure.id}>
            {figure.bands || figure.mates ? (
              <h3 className="hone-figures__head">{figure.name}</h3>
            ) : figure.moments ? (
              <button
                type="button"
                className="hone-figures__row"
                onClick={() => select(figure.id)}
              >
                {row}
              </button>
            ) : (
              <div className="hone-figures__row">{row}</div>
            )}
            {figure.bands && (
              <dl className="hone-figures__bands">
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
      className="hone-figures__rink"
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
