import { inTwelveMonths, MAJORS, THREE_PENALTY_GAMES } from "../../../src/copy";
import { keptOf } from "../../parts/season/log";
import type { PlayerMe } from "./api";

/** What the league and the team keep about me, as far as there is any of it. */
function kept({ stats, discipline }: PlayerMe) {
  const {
    answered = 0,
    of = 0,
    noShows = 0,
    played = 0,
    pim = 0,
  } = keptOf(stats) ?? {};
  const held = [
    [inTwelveMonths(THREE_PENALTY_GAMES), discipline?.threePenalty],
    [inTwelveMonths(MAJORS), discipline?.majors],
  ] as const;
  return {
    figures: [
      ["Answered", of ? `${answered} of ${of}` : null],
      [
        "No-shows",
        played ? `${noShows} of ${played}` : noShows ? `${noShows}` : null,
      ],
      ["Penalty min", `${pim}`],
    ] as const,
    held: held.flatMap(([name, count]) => (count ? [{ name, count }] : [])),
    any: !!(of || played || noShows || pim),
  };
}

export const hasRecord = (person: PlayerMe) => {
  const { any, held } = kept(person);
  return any || held.length > 0;
};

export function RecordFacts({ person }: { person: PlayerMe }) {
  const { figures, held } = kept(person);
  return (
    <>
      <dl className="stride-season__figures">
        {figures.map(
          ([name, value]) =>
            value !== null && (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ),
        )}
      </dl>
      {held.length > 0 && (
        <dl className="stride-season__held">
          {held.map(({ name, count }) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{count}</dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}
