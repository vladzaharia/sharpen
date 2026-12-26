import { useContext, useEffect, useRef, useState } from "react";
import {
  printColor,
  printLabel,
  printNumber,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import type { Film } from "../../../../src/team/film-types";
import { FigureTiles } from "../../../parts/season/figure-tiles";
import {
  type Figure,
  type FiguresAnswer,
  pickSix,
} from "../../../parts/season/figures";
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
  };
}

export function FilmNumbers({
  figures,
  report,
}: {
  figures: ReturnType<typeof useFilmNumbers>;
  report?: Film;
}) {
  const { shown, narrowed, select } = figures;
  if (!shown) return null;
  const { six, rest, key, stale, answer } = shown;
  // Whose they are, unless the report above already says so.
  const heading =
    answer.about === "team"
      ? "Team"
      : key !== undefined && report?.number !== printNumber(key)
        ? printLabel(key)
        : undefined;
  return (
    <div className="parts-figures" aria-busy={stale || undefined}>
      {heading && <h3>{heading}</h3>}
      <FigureTiles
        six={six}
        rest={rest}
        pressed={narrowed?.id}
        select={select}
      />
    </div>
  );
}
