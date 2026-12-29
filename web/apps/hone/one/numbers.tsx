import type { ReactNode } from "react";
import { filmFacts } from "../../../../src/team/film-facts";
import type { Film } from "../../../../src/team/film-types";
import type { GameLine } from "../../../../src/team/stats";
import { FilmStyles } from "../film/styles";
import type { ControlFigure } from "./control";
import css from "./numbers.css?url";

const ZONE = {
  Defensive: "Own zone",
  Neutral: "Neutral",
  Offensive: "Their zone",
} as const;
const ORDER = ["Defensive", "Neutral", "Offensive"] as const;

/** What a date says in numbers, always in one order. What was not measured is
 * left out, and the rest closes up. */
export function Numbers({
  film,
  line,
  distance,
  control,
  waiting,
  dispute,
}: {
  /** A `Recap`, or a skater of a scrimmage. */
  film?: Film;
  /** The league's line of the game. */
  line?: GameLine | null;
  /** Metres a minute. */
  distance?: number | null;
  /** `controlOf` this player on this date. */
  control?: ControlFigure[];
  /** Holds the room of the first six while they are read. */
  waiting?: boolean;
  /** Stands in place of the numbers: whose they are is in question. */
  dispute?: ReactNode;
}) {
  if (dispute) return dispute;
  const facts = film && filmFacts(film);
  const goalie = line ? line.goalie : film?.role === "goalie";
  const skater = film?.role === "skater" ? film : undefined;
  const numbers: [string, string | undefined | false | null][] = [
    ["Ice time", facts?.ice],
    ["Shifts", skater && String(skater.shifts)],
    ["Goals–assists", line && !goalie && `${line.goals}–${line.assists}`],
    ["Shift length", facts?.average],
    ["Longest shift", facts?.longest],
    [
      "Distance a minute",
      distance != null && distance > 0 && `${Math.round(distance)} m`,
    ],
    goalie
      ? ["Saves", line?.goalie && String(line.saves)]
      : [
          "Goals while on",
          skater && `${skater.goalsFor}–${skater.goalsAgainst}`,
        ],
    goalie
      ? ["Goals against", line?.goalie && String(line.goalsAgainst)]
      : ["Points", line && String(line.points)],
    ["Penalty minutes", line && !(goalie && !line.pim) && String(line.pim)],
    ...(control ?? []).map(({ label, value }): [string, string] => [
      label,
      value,
    ]),
  ];
  const shown = waiting ? numbers.slice(0, 6) : numbers.filter(([, v]) => v);
  const zones = ORDER.flatMap(
    (label) => facts?.zones.filter((zone) => zone.label === label) ?? [],
  );
  if (!shown.length && !zones.length) return null;
  return (
    <div className="hone-numbers" aria-busy={waiting || undefined}>
      <FilmStyles href={css} />
      <dl className="hone-numbers__list">
        {shown.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{waiting ? <span className="hone-numbers__wait" /> : value}</dd>
          </div>
        ))}
      </dl>
      {zones.length === ORDER.length && (
        <dl className="hone-numbers__zones" aria-label="Time in each zone">
          {zones.map(({ label, percent }) => (
            <div key={label}>
              <dt>{ZONE[label as keyof typeof ZONE]}</dt>
              <dd>{Math.round(percent)}%</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
