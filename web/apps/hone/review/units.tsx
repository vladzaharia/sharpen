import { type ReactNode, useContext } from "react";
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

/** The drills a page without film has beside it. */
const FIRST: Metric[] = ["onTime", "touch", "press1"];

/** The first drills under one another, each with its ice. */
export function Units({ practice }: { practice: Surface["practice"] }) {
  return (
    <section className="hone-bench__units" aria-label="Drills">
      <FilmStyles href={css} />
      <h2>Drills</h2>
      {FIRST.map((key) => {
        const drill = drillFor(key);
        return (
          drill && (
            <button
              type="button"
              className="hone-bench__units-one"
              key={key}
              onClick={() => practice(drill.i, drill.detail)}
            >
              <DrillStill drill={drill.x} />
              <span className="hone-bench__units-top">
                <b>{drill.x.title}</b> <small>{drill.x.minutes} min</small>
              </span>
            </button>
          )
        );
      })}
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
    <div className="hone-frame__below">{side}</div>
  );
}
