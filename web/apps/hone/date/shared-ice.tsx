import { type CSSProperties, useState } from "react";
import { Button, Sweater } from "../../../../packages/ui/src";
import type { SweaterColors } from "../../../../packages/ui/src/ice";
import type { filmFacts } from "../../../../src/team/film-facts";
import { plural } from "../../../team/format";
import { FilmStyles } from "../film/styles";
import css from "./scrimmage.css?url";

/** Who was out at the same time as one jersey, the longest bar first. */
export function SharedIce({
  overlaps,
  you,
  colors,
  busy,
  choose,
}: {
  overlaps: ReturnType<typeof filmFacts>["overlaps"];
  you?: number;
  colors?: SweaterColors;
  busy?: boolean;
  /** Opens a jersey, for each that has something to open. */
  choose?: (number: number) => (() => void) | undefined;
}) {
  const [all, showAll] = useState(false);
  if (!overlaps.length) return null;
  const most = Math.max(...overlaps.map(({ percent }) => percent));
  const shown = all ? overlaps : overlaps.slice(0, 6);
  return (
    <section>
      <FilmStyles href={css} />
      <h2 className="hone-date__h">Shared ice</h2>
      <ul className="hone-scrimmage__shared">
        {shown.map(({ number, time, percent }) => {
          const label = `#${number}${number === you ? ", you" : ""}, ${time}`;
          const go = choose?.(number);
          const mate = (
            <>
              <Sweater number={String(number)} colors={colors} />
              <i style={{ "--share": percent / most } as CSSProperties} />
              <span>{time}</span>
            </>
          );
          return (
            <li key={number}>
              {go ? (
                <button
                  type="button"
                  disabled={busy}
                  aria-label={label}
                  onClick={go}
                >
                  {mate}
                </button>
              ) : (
                <div role="img" aria-label={label}>
                  {mate}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {overlaps.length > shown.length && (
        <Button variant="quiet" onClick={() => showAll(true)}>
          {plural(overlaps.length - shown.length, "more jersey")}
        </Button>
      )}
    </section>
  );
}
