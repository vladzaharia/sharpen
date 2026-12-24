import { type ReactNode, useContext } from "react";
import { Button, Plate } from "../../../../packages/ui/src";
import { paintProps } from "../../../../packages/ui/src/paint";
import type { Metric } from "../../../../src/team/coaching/topics";
import { PaneContext } from "../../../shell/frame";
import { Touches } from "../../../shell/side";
import { DrillStill } from "../film/drills";
import { FilmStyles } from "../film/styles";
import { iceStyle } from "../lesson/ice";
import { drillFor } from "../training-choice";
import type { Head, Paint } from "./band";
import css from "./bench.css?url";
import type { Surface } from "./model";

/** Everybody who is in a drill, by number. */
export type Unit = {
  drill: NonNullable<ReturnType<typeof drillFor>>;
  who: { id: string; name: string; number?: string }[];
};

/** The drills a page without film has beside it. */
const FIRST: Metric[] = ["onTime", "touch", "press1"];
export const firstDrills = (): Unit[] =>
  FIRST.flatMap((key) => {
    const drill = drillFor(key);
    return drill ? [{ drill, who: [] }] : [];
  });

/** Drills under one another, each with its ice and who it is for. */
export function Units({
  title,
  units,
  practice,
  children,
}: {
  title: string;
  units: Unit[];
  practice: Surface["practice"];
  children?: ReactNode;
}) {
  return (
    <section className="hone-bench__units" aria-label={title}>
      <FilmStyles href={css} />
      <h2>{title}</h2>
      {units.map(({ drill, who }) => {
        const { title: name, minutes } = drill.x;
        const words = (
          <>
            <DrillStill drill={drill.x} />
            <span className="hone-bench__units-top">
              <b>{name}</b> <small>{minutes} min</small>
            </span>
          </>
        );
        const go = () => practice(drill.i, drill.detail);
        return who.length ? (
          <div
            className="hone-bench__units-one"
            key={`${drill.i}-${drill.detail}`}
          >
            {words}
            <div className="hone-bench__units-who">
              {who.map((p) => (
                <Plate key={p.id} number={p.number} label={p.name} size={34} />
              ))}
              <Button onClick={go}>
                Open drill<span className="sr-only">, {name}</span>
              </Button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="hone-bench__units-one"
            key={`${drill.i}-${drill.detail}`}
            onClick={go}
          >
            {words}
          </button>
        );
      })}
      {children}
    </section>
  );
}

/** Beside the page, and under it where there is no room. */
export function Beside({
  of,
  paint = "plus",
  children,
}: {
  of: Head;
  paint?: Paint;
  children: ReactNode;
}) {
  const wide = !!useContext(PaneContext)?.pane;
  const side = (
    <div className="hone-frame__side" style={iceStyle}>
      {children}
    </div>
  );
  return wide ? (
    <Touches of={of.id} title={of.title} paint={paint} beside>
      {side}
    </Touches>
  ) : (
    <div className="hone-frame__below" {...paintProps("black")}>
      {side}
    </div>
  );
}
