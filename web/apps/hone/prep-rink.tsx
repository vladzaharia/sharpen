import type { CSSProperties, ReactNode } from "react";
import { Block, Poster } from "../../../packages/ui/src";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { count } from "../../../src/team/coaching/reads";
import { type Metric, topics } from "../../../src/team/coaching/topics";
import { useTop } from "../../shell/stage";
import { FilmStyles } from "./film/styles";
import { PlusMark } from "./mark";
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
  counts = false,
}: {
  items: Read[];
  read: Read;
  /** "3 of 5" on each line, where the names stand beside the rink. */
  counts?: boolean;
  choose(key: Metric): void;
}) {
  const open = read.finding.key;
  // The names keep their order, so Tab does; the chosen one is raised in CSS.
  const keys = [...new Set(items.map((item) => item.finding.key))].filter(
    (key) => topics[key].kind === topics[open].kind,
  );
  // The open line is drawn last, over the others.
  const lines = keys.toSorted(
    (a, b) => Number(a === open) - Number(b === open),
  );
  return (
    // biome-ignore lint/a11y/useSemanticElements: these are not form fields
    <div
      className="hone-prep__map"
      role="group"
      aria-label="On the rink"
      data-counts={counts || undefined}
    >
      <FilmStyles href={rink} />
      <svg viewBox="0 0 200 85" aria-hidden="true">
        <Ice />
        {lines.map((key) => {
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
              <path d={d} />
              {key === open && <circle cx={cx} cy={cy} r={1.9} />}
            </g>
          );
        })}
      </svg>
      {keys.map((key) => {
        const [x, y] = ways[key].at;
        const { name } = topics[key];
        const seen = items.find((item) => item.finding.key === key);
        const often = counts && seen && count(seen.finding);
        return (
          <button
            key={key}
            type="button"
            aria-pressed={key === open}
            aria-label={often ? `${name}, ${often}` : undefined}
            style={
              {
                "--x": `${x / 2}%`,
                "--y": `${(y / 85) * 100}%`,
              } as CSSProperties
            }
            onClick={() => choose(key)}
          >
            <b>{often || name}</b>
          </button>
        );
      })}
    </div>
  );
}

/** Nothing to draw yet: the ice is empty and the words say what is missing. */
export function BareIce({
  lines,
  children,
}: {
  lines: string[];
  children?: ReactNode;
}) {
  return (
    <div className="hone-prep__habit">
      <div
        {...paintProps("black")}
        className="hone-prep__picture hone-prep__picture--map"
      >
        <div className="hone-prep__map">
          <FilmStyles href={rink} />
          <svg viewBox="0 0 200 85" aria-hidden="true">
            <Ice />
          </svg>
        </div>
      </div>
      <div className="hone-prep__words" tabIndex={-1}>
        <Poster as="h2" lines={lines} />
        {children}
      </div>
    </div>
  );
}

/** A page that has nothing to show says so on empty ice, with the way on. */
export function Nothing({
  name = "Scouting",
  lines,
  children,
}: {
  name?: string;
  lines: string[];
  children?: ReactNode;
}) {
  const paint: Paint = "steel";
  useTop(paint);
  return (
    <div className="hone-prep__board hone-prep__board--nothing">
      <Block
        id="nothing"
        paint={paint}
        shut={{ sign: <PlusMark label="Hone+" />, name }}
      >
        <BareIce lines={lines}>{children}</BareIce>
      </Block>
    </div>
  );
}
