import type { CSSProperties } from "react";
import { type Metric, topics } from "../../../src/team/coaching/topics";
import { FilmStyles } from "./film/styles";
import { endOf, ways } from "./prep-ways";
import type { Read } from "./prep-words";
import { Ice } from "./replay/ice-map";
import rink from "./replay/rink.css?url";

/** The habit's own line on a rink of a stamp's size: its sign on every page. */
export function HabitSign({ of }: { of: Metric }) {
  const { d, pass } = ways[of];
  const [x, y] = endOf(d);
  return (
    <svg className="hone-prep__sign" viewBox="0 0 200 85" aria-hidden="true">
      <rect x={1.5} y={1.5} width={197} height={82} rx={27} />
      <path d="M75 2V83M100 2V83M125 2V83" />
      <path className="hone-prep__way" data-pass={pass} d={d} />
      <circle cx={x} cy={y} r={7} />
    </svg>
  );
}

/** The whole rink with every habit of the club on it. The open one is lit. */
export function HabitMap({
  items,
  read,
  choose,
}: {
  items: Read[];
  read: Read;
  choose(key: Metric): void;
}) {
  const open = read.finding.key;
  // The open line is drawn last, over the others.
  const keys = [...new Set(items.map((item) => item.finding.key))]
    .filter((key) => topics[key].kind === topics[open].kind)
    .sort((a, b) => Number(a === open) - Number(b === open));
  return (
    // biome-ignore lint/a11y/useSemanticElements: these are not form fields
    <div className="hone-prep__map" role="group" aria-label="On the rink">
      <FilmStyles href={rink} />
      <svg viewBox="0 0 200 85" aria-hidden="true">
        <Ice />
        {keys.map((key) => {
          const { d, pass } = ways[key];
          const [cx, cy] = endOf(d);
          return (
            // biome-ignore lint/a11y/noStaticElementInteractions: its name is the button
            <g
              key={key}
              className="hone-prep__habit-line"
              data-on={key === open || undefined}
              data-pass={pass}
              onClick={key === open ? undefined : () => choose(key)}
            >
              <path data-hit="" d={d} />
              <path d={d} pathLength={pass ? undefined : 1} />
              {key === open && <circle cx={cx} cy={cy} r={1.9} />}
            </g>
          );
        })}
      </svg>
      {keys.map((key) => {
        const [x, y] = ways[key].at;
        return (
          <button
            key={key}
            type="button"
            aria-pressed={key === open}
            style={
              {
                "--x": `${x / 2}%`,
                "--y": `${(y / 85) * 100}%`,
              } as CSSProperties
            }
            onClick={() => choose(key)}
          >
            <b>{topics[key].name}</b>
          </button>
        );
      })}
    </div>
  );
}
