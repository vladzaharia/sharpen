import { Climb, ListRow, RowList, Sweater } from "../../../../packages/ui/src";
import type {
  Scrimmage,
  ScrimmageSkater,
} from "../../../../src/team/coaching/scrimmage-types";
import { filmClock, filmFacts } from "../../../../src/team/film-facts";
import { Task } from "../../../shell/side";
import { plural } from "../../../team/format";
import { clubDay } from "../club-zone";
import { clothFor } from "./cloth";
import { goalsOf, lengthOf } from "./hour-model";
import { Figures } from "./person";
import { scoring } from "./score";
import { Lead, Track } from "./track";

const chosen = (on: boolean) => (on ? "hone-scrim__chosen" : "");

/** Every evening on film, with how it went. */
export function Dates({
  sessions,
  current,
  busy,
  choose,
  onClose,
}: {
  sessions: readonly Scrimmage[];
  current?: string;
  busy: boolean;
  choose(date: string): void;
  onClose(): void;
}) {
  return (
    <Task title="Scrimmages" paint="plus" onClose={onClose}>
      <RowList label="Scrimmages" cells={{ lead: true, last: true }}>
        {sessions.map((session) => (
          <ListRow
            key={session.date}
            item={session.date}
            name={
              <span className={chosen(session.date === current)}>
                {clubDay(session.startsAt)}
              </span>
            }
            meta={`vs ${session.opponent}`}
            lead={<Lead goals={goalsOf(session)} length={lengthOf(session)} />}
            menu={
              <strong
                className={`hone-scrim__sum ${chosen(session.date === current)}`}
              >
                {scoring(session).score}
              </strong>
            }
            open={
              <button
                type="button"
                aria-current={session.date === current ? "date" : undefined}
                disabled={busy}
                onClick={() => choose(session.date)}
              />
            }
          />
        ))}
      </RowList>
    </Task>
  );
}

/** One jersey, evening by evening. */
export function ByDate({
  rows,
  number,
  mine,
  current,
  busy,
  choose,
  onClose,
}: {
  rows: readonly { session: Scrimmage; skater: ScrimmageSkater }[];
  number: number;
  mine: boolean;
  current: string;
  busy: boolean;
  choose(date: string, number: number): void;
  onClose(): void;
}) {
  const now = rows.find(({ session }) => session.date === current);
  const sum = (read: (skater: ScrimmageSkater) => number) =>
    rows.reduce((total, { skater }) => total + read(skater), 0);
  const average = Math.round(sum((s) => s.seconds) / rows.length);
  return (
    <Task
      title={mine ? "You, by date" : `#${number} by date`}
      paint="plus"
      onClose={onClose}
    >
      <div className="hone-scrim__both">
        <Figures
          items={[
            { label: "On the ice, average", value: filmClock(average) },
            {
              label: "Goals while on",
              value: `${sum((s) => s.goalsFor)}–${sum((s) => s.goalsAgainst)}`,
            },
          ]}
        />
        <Sweater
          number={String(number)}
          colors={now && clothFor(now.session, number)}
        />
      </div>
      <ul className="hone-scrim__nights" aria-label="Dates">
        {rows.map(({ session, skater }) => (
          <li
            key={session.date}
            data-on={session.date === current ? "" : undefined}
          >
            <div>
              <button
                type="button"
                aria-current={session.date === current ? "date" : undefined}
                disabled={busy}
                onClick={() => choose(session.date, skater.number)}
              >
                {clubDay(session.startsAt)}
              </button>{" "}
              <small>
                {scoring(session).score} vs {session.opponent}
              </small>
              <Track session={session} skater={skater} />
            </div>
            <Climb as="div">
              <b>{filmFacts(skater).ice}</b>
              <small>{plural(skater.shifts, "shift")}</small>
            </Climb>
          </li>
        ))}
      </ul>
    </Task>
  );
}
