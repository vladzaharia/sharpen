import { FastForward, Pause, Play, Rewind, RotateCcw } from "lucide-react";
import { type Playhead, useFilmValue } from "../film";
import { replayClock } from "../replay/clock";

/** What the hand needs while the film runs. The hour under it moves the time. */
export function Deck({ film, length }: { film: Playhead; length: number }) {
  const seconds = useFilmValue(film, (state) => Math.floor(state.seconds));
  const playing = useFilmValue(film, (state) => state.playing);
  const ended = useFilmValue(film, (state) => state.ended);
  const label = playing ? "Pause" : ended ? "Play again" : "Play";
  const Sign = playing ? Pause : ended ? RotateCcw : Play;
  return (
    // biome-ignore lint/a11y/useSemanticElements: these are not form fields
    <div className="hone-scrim__deck" role="group" aria-label="Film">
      <button
        type="button"
        aria-label="Back 5 seconds"
        aria-disabled={seconds <= 0}
        onClick={() => seconds > 0 && film.seek(Math.max(0, seconds - 5))}
      >
        <Rewind aria-hidden />
      </button>
      <button
        type="button"
        data-play
        aria-label={label}
        onClick={() => film.toggle()}
      >
        <Sign aria-hidden />
      </button>
      <button
        type="button"
        aria-label="Forward 5 seconds"
        aria-disabled={seconds >= length}
        onClick={() =>
          seconds < length && film.seek(Math.min(length, seconds + 5))
        }
      >
        <FastForward aria-hidden />
      </button>
      <b>{replayClock(seconds)}</b>
    </div>
  );
}
