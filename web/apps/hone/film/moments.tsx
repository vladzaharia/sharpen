import href from "./moments.css?url";
import { type Playhead, useFilm, useFilmValue } from "./playhead";
import { Shot } from "./shot";
import { FilmStyles } from "./styles";

const parts = [
  ["before", "Before"],
  ["decision", "Decision"],
  ["after", "After"],
] as const;
export type MomentPart = (typeof parts)[number][0];
/** The three seconds of one moment. */
export type FilmMoment = Record<MomentPart, number>;

/** Within a fifth of a second it is still the decision, but for a film that
 * stands on one of the frames beside it. */
export function partAt(
  { before, decision, after }: FilmMoment,
  seconds: number,
): MomentPart {
  if (Math.abs(seconds - before) < 1e-3) return "before";
  if (Math.abs(seconds - after) < 1e-3) return "after";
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
  middle,
  times,
  plain,
  onPick,
}: {
  film: Playhead;
  moment: FilmMoment;
  /** Addresses of the three pictures. Without them they come from the film,
   * once somebody has opened it. */
  pictures?: Partial<Record<MomentPart, string>>;
  label?: string;
  /** What the frame between the others is, where nothing is decided. */
  middle?: string;
  /** The clock under each frame. */
  times?: readonly string[];
  /** Words alone, under a film that shows the frames itself. */
  plain?: boolean;
  onPick?(part: MomentPart): void;
}) {
  const now = useFilmValue(film, ({ seconds }) => partAt(moment, seconds));
  const opened = useFilmValue(film, ({ shown }) => shown);
  return (
    <fieldset
      className="hone-moments"
      data-plain={plain || undefined}
      aria-label={label}
    >
      <FilmStyles href={href} />
      <div className="hone-moments__row">
        {parts.map(([part, name], i) => (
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
            {!plain && (
              <span className="hone-moments__frame" aria-hidden>
                {pictures?.[part] ? (
                  <img src={pictures[part]} alt="" />
                ) : (
                  opened && <Frame film={film} at={moment[part]} />
                )}
              </span>
            )}
            <b>{(part === "decision" && middle) || name}</b>
            {times && <small>{times[i]}</small>}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** One second of the same film, standing still. */
function Frame({ film, at }: { film: Playhead; at: number }) {
  const one = useFilm(film.source, at);
  return <Shot film={one} takes />;
}
