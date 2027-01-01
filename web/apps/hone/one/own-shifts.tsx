import { Play } from "lucide-react";
import { useState } from "react";
import { Button, Poster } from "../../../../packages/ui/src";
import { SCRIMMAGES } from "../../../../src/copy";
import { filmClock } from "../../../../src/team/film-facts";
import { plural } from "../../../team/format";
import { clubDay } from "../club-zone";
import type { Visit } from "../data";
import { lengthOf } from "../date/hour-model";
import { Lane } from "../date/strip";
import { FilmStyles } from "../film/styles";
import { replayClock } from "../replay/clock";
import { scoring } from "../scrimmages/score";
import type { OwnFilm } from "./own-film";
import css from "./own-shifts.css?url";
import { Row, Rows } from "./row";

/** So many stand open; the rest is one press away. */
const FEW = 4;

/** "4 shifts, 3:38": one date, or all of them. */
export const shiftWords = ({
  shifts,
  seconds,
}: Pick<OwnFilm, "shifts" | "seconds">) =>
  `${plural(shifts.length, "shift")}, ${filmClock(Math.round(seconds))}`;

/** The shifts over every scrimmage: how many, the way into them, and each date
 * with its shifts drawn where they were. */
export function OwnShifts({
  film,
  watch,
  busy,
  onWatch,
  onDate,
}: {
  film: OwnFilm[];
  /** Whose shifts they are: "Watch my shifts", "Watch shifts". */
  watch: string;
  busy?: boolean;
  onWatch: (visit: Visit) => void;
  onDate: (game: string) => void;
}) {
  const [whole, show] = useState(false);
  const first = film[0]?.shifts[0];
  const shifts = film.reduce((sum, f) => sum + f.shifts.length, 0);
  const seconds = film.reduce((sum, f) => sum + f.seconds, 0);
  return (
    <>
      <FilmStyles href={css} />
      <div className="hone-date__poster" data-empty>
        <Poster lines={[plural(shifts, "shift")]} as="h2" />
      </div>
      <p className="hone-own-shifts__sum">
        {plural(film.length, "scrimmage")}, {filmClock(Math.round(seconds))} on
        the ice
      </p>
      {first && (
        <Button
          variant="ink"
          size="big"
          wide
          disabled={busy}
          onClick={() => onWatch(first.visit)}
        >
          <Play aria-hidden fill="currentColor" /> {watch}
        </Button>
      )}
      <section
        className="hone-own-shifts hone-reviews__film"
        aria-label={SCRIMMAGES}
      >
        <ul>
          {film.slice(0, whole ? undefined : FEW).map((one) => {
            const { game, session } = one;
            const day = clubDay(session.startsAt);
            const score = session.goals.length ? scoring(session).score : null;
            return (
              <li key={game}>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={[`${day}, ${shiftWords(one)}`, score]
                    .filter(Boolean)
                    .join(", ")}
                  onClick={() => onDate(game)}
                >
                  <span>
                    <b>{day}</b>
                    <small>{shiftWords(one)}</small>
                  </span>
                  <Lane shifts={one.shifts} length={lengthOf(session)} />
                  <strong>{score}</strong>
                </button>
              </li>
            );
          })}
        </ul>
        {!whole && film.length > FEW && (
          <Button variant="quiet" onClick={() => show(true)}>
            All {film.length} scrimmages
          </Button>
        )}
      </section>
    </>
  );
}

/** The moments on film, each with its line on the ice, or as words where nobody's
 * line was measured. Without moments, the shifts themselves. */
export function OwnMoments({
  label,
  film,
  busy,
  dated = true,
  onWatch,
}: {
  label: string;
  film: Pick<OwnFilm, "game" | "session" | "shifts" | "moments">[];
  busy?: boolean;
  /** Says the day of each. On a date the page does. */
  dated?: boolean;
  onWatch: (visit: Visit) => void;
}) {
  const [whole, show] = useState(false);
  const words = (...parts: (string | false | undefined)[]) =>
    parts.filter(Boolean).join(", ");
  const drawn = film.some(({ moments }) => moments.some((m) => m.map));
  const moments = film.flatMap(({ game, session, moments }) =>
    moments.map((m) => ({
      id: `${game}.${m.id}`,
      map: m.map,
      at: m.at,
      name: m.name,
      fact: words(
        dated && clubDay(session.startsAt),
        m.shift !== undefined && `${dated ? "shift" : "Shift"} ${m.shift}`,
        !drawn && replayClock(m.at),
      ),
      end: undefined,
      visit: m.visit,
    })),
  );
  const rows = moments.length
    ? moments
    : film.flatMap(({ game, session, shifts }) =>
        shifts.map(({ index, from, to, visit }) => ({
          id: `${game}.${index}`,
          map: undefined,
          at: from,
          name: `Shift ${index + 1}`,
          fact: words(dated && clubDay(session.startsAt), replayClock(from)),
          end: filmClock(Math.round(to - from)),
          visit,
        })),
      );
  return (
    <>
      <FilmStyles href={css} />
      <Rows label={label} plain={!drawn}>
        {rows
          .slice(0, whole ? undefined : FEW)
          .map(({ id, map, at, name, fact, end, visit }) => (
            <Row
              key={id}
              item={id}
              still={
                map && (
                  <span className="hone-still hone-own-shifts__map" aria-hidden>
                    {map}
                  </span>
                )
              }
              tab={drawn ? replayClock(at) : undefined}
              name={name}
              says={`Watch ${words(name, fact, drawn && replayClock(at), end)}`}
              fact={fact}
              end={end}
              onOpen={busy ? undefined : () => onWatch(visit)}
            />
          ))}
      </Rows>
      {!whole && rows.length > FEW && (
        <Button variant="quiet" onClick={() => show(true)}>
          Show all {rows.length}
        </Button>
      )}
    </>
  );
}
