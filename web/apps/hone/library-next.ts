import {
  dayLabel,
  gameDateTime,
  weekdayOf,
} from "../../../src/core/game-clock";
import type {
  LearningJump,
  Opportunity,
} from "../../../src/team/coaching/learning-types";
import { unitOf } from "../../../src/team/coaching/reads";
import type { SessionRow } from "./library-words";

/** When the person is on the ice next. */
export type NextIce = { startsAt: number; kind: string; timeZone?: string };

/** The session that holds most of what the person works on. The first of the
 * list wins a tie, and leads when nothing is worked on. */
export function nextSession(rows: SessionRow[], priorities: number[]) {
  const held = (row: SessionRow) =>
    row.session.drills.filter((i) => priorities.includes(i)).length;
  return rows.reduce<SessionRow | undefined>(
    (best, row) => (!best || held(row) > held(best) ? row : best),
    undefined,
  );
}

/** "For Sat Dec 19". A Captain's is the team's practice, or nothing. */
export function iceLine(next: NextIce | undefined, staff: boolean) {
  if (!next || (staff && next.kind !== "practice")) return;
  return `For ${dayLabel(next.startsAt, Date.now() / 1000, next.timeZone)}`;
}

export type FilmNote = {
  words: string;
  jump?: Extract<LearningJump, { kind: "replay" }>;
};

/** What the film showed about one of these drills, in a few words. */
export function filmNote(
  cards: Opportunity[] | undefined,
  drills: number[],
  now: number,
  timeZone?: string,
): FilmNote | undefined {
  for (const card of cards ?? []) {
    const sample = card.samples[0];
    if (!card.key || !sample?.count || !drills.includes(card.lesson.ice.i))
      continue;
    const { hits, seen } = sample.count;
    const date = gameDateTime(sample.startsAt, timeZone);
    const days = date
      .toPlainDate()
      .until(gameDateTime(now, timeZone).toPlainDate()).days;
    const day =
      days < 7
        ? weekdayOf(date, true)
        : dayLabel(sample.startsAt, now, timeZone);
    const jump = [sample.jump, sample.other].find((j) => j?.kind === "replay");
    return {
      words: `${hits} of ${seen} ${unitOf(card.key, seen)}, ${day}`,
      jump: jump?.kind === "replay" ? jump : undefined,
    };
  }
}
