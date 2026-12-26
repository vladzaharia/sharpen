import { useContext, useEffect, useRef, useState } from "react";
import { Metric } from "../../../../packages/ui/src/metrics";
import {
  printColor,
  printLabel,
  printNumber,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import type { Film } from "../../../../src/team/film-types";
import { AllFigures } from "../../../parts/season/figure-list";
import {
  type Figure,
  type FiguresAnswer,
  pickSix,
} from "../../../parts/season/figures";
import { Task } from "../../../shell/side";
import type { Narrowed } from "./clips-list";
import { ReadContext } from "./context";
import type { Desk } from "./use-desk";

/** The numbers for whoever is picked, or the team's. Nothing is kept. */
function useAnswer(id: string, key: number | undefined, active: boolean) {
  const read = useContext(ReadContext)?.figures;
  const [held, hold] = useState<{
    read: typeof read;
    id: string;
    key?: number;
    answer?: FiguresAnswer;
  }>();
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
  }, [read, id, key, active]);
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

// The dots have no room in the six, so they are in the side as well.
const inSide = (shown: FilmFigures["shown"]) =>
  shown ? [...shown.six.filter((figure) => figure.counts), ...shown.rest] : [];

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
  const metric = (
    <Metric
      label={figure.name}
      value={figure.value}
      missing={figure.text}
      formatValue={() => figure.text}
    >
      {figure.range && <small>{figure.range}</small>}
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
