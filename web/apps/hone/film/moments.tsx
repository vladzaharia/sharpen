import href from "./moments.css?url";
import { Picture } from "./picture";
import { type Playhead, useFilm, useFilmValue } from "./playhead";
import { FilmStyles } from "./styles";

const parts = [
  ["before", "Before"],
  ["decision", "Decision"],
  ["after", "After"],
] as const;
export type MomentPart = (typeof parts)[number][0];
/** The three seconds of one moment. */
export type FilmMoment = Record<MomentPart, number>;

/** Within a fifth of a second it is still the decision. */
export function partAt({ decision }: FilmMoment, seconds: number): MomentPart {
  if (seconds < decision - 0.2) return "before";
  return seconds > decision + 0.2 ? "after" : "decision";
}

/** Before, Decision, After: one moment in three frames. A press takes the film
 * there and stops it. */
export function FilmMoments({
  film,
  moment,
  pictures,
  label = "The moment",
  onPick,
}: {
  film: Playhead;
  moment: FilmMoment;
  /** Addresses of the three pictures. Without them they come from the film,
   * once somebody has opened it. */
  pictures?: Partial<Record<MomentPart, string>>;
  label?: string;
  onPick?(part: MomentPart): void;
}) {
  const now = useFilmValue(film, ({ seconds }) => partAt(moment, seconds));
  const opened = useFilmValue(film, ({ shown }) => shown);
  return (
    <fieldset className="hone-moments" aria-label={label}>
      <FilmStyles href={href} />
      <div className="hone-moments__row">
        {parts.map(([part, name]) => (
          <button
            key={part}
            type="button"
            aria-pressed={part === now}
            onClick={() => {
              film.pause();
              film.seek(moment[part]);
              onPick?.(part);
            }}
          >
            <span className="hone-moments__frame" aria-hidden>
              {pictures?.[part] ? (
                <img src={pictures[part]} alt="" />
              ) : (
                opened && <Frame film={film} at={moment[part]} />
              )}
            </span>
            <b>{name}</b>
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** One second of the same film, standing still. */
function Frame({ film, at }: { film: Playhead; at: number }) {
  const one = useFilm(film.source, at);
  return <Picture film={one} opens />;
}
