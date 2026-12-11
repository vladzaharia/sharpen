import {
  DISCIPLINE_HEADING,
  disciplineCountsLine,
  nextThreePenaltyLine,
} from "../../../src/copy";
import type { Person } from "./ops";

/** A player's three-penalty games and majors in the window, with what their next three-penalty game costs; nothing without a record. */
export function DisciplineLine({
  discipline,
}: {
  discipline: Person["discipline"];
}) {
  if (!discipline) return null;
  return (
    <section className="gd-discipline" aria-label={DISCIPLINE_HEADING}>
      <p className="game-line">
        {disciplineCountsLine(
          discipline.threePenalty,
          discipline.majors,
          discipline.months,
        )}
      </p>
      {discipline.next && (
        <p className="game-line">
          {nextThreePenaltyLine(
            discipline.next.minimum ?? 0,
            discipline.next.openEnded,
          )}
        </p>
      )}
    </section>
  );
}
