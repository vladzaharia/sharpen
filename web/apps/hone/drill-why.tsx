import { createContext, useContext } from "react";
import { gameDateTime, monthOf, weekdayOf } from "../../../src/core/game-clock";
import type { PracticeLog } from "../../../src/team/coaching/practice-api";
import { count } from "../../../src/team/coaching/reads";
import type { HoneData } from "../../../src/team/coaching/view";
import { elapsedSeconds } from "../../../src/training/timing";
import { Styles } from "../../shell/styles";
import css from "./drill-why.css?url";
import { moments, Still } from "./focus/moments";
import { lengthWords } from "./log-frame";
import { PlusMark } from "./mark";

/** The film behind coaching, where the person has Hone+. */
export type WhyFilm = { data: HoneData; open: (card: string) => void };

export const DrillWhys = createContext<{
  film?: WhyFilm;
  staff: boolean;
  log: PracticeLog[];
  openLog: () => void;
} | null>(null);

/** What stands behind one drill: a clip of the person's own or the team's
 * habit, or else when it was last run. Nothing where there is neither. */
export function DrillWhy({ i }: { i: number }) {
  const why = useContext(DrillWhys);
  if (!why) return null;
  const { film, staff, log, openLog } = why;
  const source = staff ? "team" : "personal";
  for (const card of film?.data.learning?.cards ?? []) {
    if (card.source !== source || card.lesson.ice.i !== i) continue;
    const moment = film && moments(film.data, card)[0];
    if (!film || !moment) continue;
    const [sample] = card.samples;
    return (
      <section className="hone-why">
        <Styles href={css} />
        <h2>
          <PlusMark label="Hone+" /> {card.title}{" "}
          {sample?.count && <em>{count(sample.count)}</em>}
        </h2>
        <button
          type="button"
          className="hone-why__clip"
          onClick={() => film.open(card.id)}
        >
          <Still card={card} moment={moment} />
          <b>{sample?.title ?? card.title}</b>
        </button>
      </section>
    );
  }
  const last = log.find((session) => session.drills.includes(i));
  if (!last) return null;
  const date = gameDateTime(last.at);
  return (
    <section className="hone-why">
      <Styles href={css} />
      <button type="button" className="hone-why__last" onClick={openLog}>
        <span>
          <b>Last run</b>
          <small>
            {weekdayOf(date)}, {monthOf(date)} {date.day}
          </small>
        </span>
        <em>
          {lengthWords(elapsedSeconds(last, last.at) ?? last.minutes * 60)}
        </em>
      </button>
    </section>
  );
}
