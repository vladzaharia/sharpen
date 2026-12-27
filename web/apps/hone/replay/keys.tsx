import {
  ArrowUp,
  FastForward,
  Pause,
  Play,
  Rewind,
  RotateCcw,
  SlidersHorizontal,
} from "lucide-react";
import { type RefObject, useEffect, useState } from "react";
import { PUCK_UNSEEN } from "../../../../src/copy";
import { controlLabels } from "./game-log";
import { replayClock } from "./timeline";
import { type TrailsChoice, TrailsKey } from "./trails-key";
import type { Desk } from "./use-desk";

function PlayKey({
  state,
  press,
}: {
  state: { playing: boolean; ended?: boolean };
  press(): void;
}) {
  const { playing, ended } = state;
  const label = playing ? "Pause" : ended ? "Play again" : "Play";
  const Sign = playing ? Pause : ended ? RotateCcw : Play;
  return (
    <button
      type="button"
      className="hone-keys__play"
      aria-label={label}
      title={label}
      onClick={press}
    >
      <Sign aria-hidden />
    </button>
  );
}

/** What stands open over or under the keys. */
export type Opened = "angle" | "trails" | "settings";

/** Everything the hand needs while the film runs, under the picture. */
export function Keys({
  desk,
  open,
  set,
  trails,
}: {
  desk: Desk;
  open?: Opened;
  set(open?: Opened): void;
  /** Only where there is a record of the game. */
  trails?: TrailsChoice;
}) {
  const { state, first, last, go, rate } = desk;
  return (
    <div className="hone-keys">
      <button
        type="button"
        data-jump
        aria-label="Back 5 seconds"
        title="Back 5 seconds"
        disabled={state.seconds <= first}
        onClick={() => go(state.seconds - 5)}
      >
        <Rewind aria-hidden />
      </button>
      <PlayKey state={state} press={desk.toggle} />
      <button
        type="button"
        data-jump
        aria-label="Forward 5 seconds"
        title="Forward 5 seconds"
        disabled={state.seconds >= last - 1 / 30}
        onClick={() => go(state.seconds + 5)}
      >
        <FastForward aria-hidden />
      </button>
      <p className="hone-keys__clock">
        <time dateTime={`PT${state.seconds.toFixed(3)}S`}>
          {replayClock(state.seconds)}
        </time>{" "}
        <small className="hone-keys__of">
          <span className="sr-only">of </span>
          {replayClock(desk.index.seconds)}
        </small>
      </p>
      <span className="hone-keys__room" />
      {trails && (
        <TrailsKey
          trails={trails}
          open={open === "trails"}
          press={() => set(open === "trails" ? undefined : "trails")}
        />
      )}
      <button
        type="button"
        data-settings
        aria-expanded={open === "settings"}
        aria-label={
          rate === "1" ? "Settings" : `Settings, ${speedName(rate)} speed`
        }
        title="Settings"
        onClick={() => set(open === "settings" ? undefined : "settings")}
      >
        {rate === "1" ? <SlidersHorizontal aria-hidden /> : speedName(rate)}
      </button>
    </div>
  );
}

const speeds: Record<string, string> = {
  "0.25": "¼×",
  "0.5": "½×",
  "1": "1×",
  "1.5": "1½×",
  "2": "2×",
};
export const speedName = (rate: string) => speeds[rate] ?? `${rate}×`;
export const speedNames = Object.entries(speeds).map(([value, label]) => ({
  value,
  label,
}));
speedNames.sort((a, b) => Number(a.value) - Number(b.value));

/** Whether the film is scrolled away. A busy page tells several steps of a scroll at once: only
 * the newest is where it stands. */
export function filmAway(
  steps: Pick<
    IntersectionObserverEntry,
    "isIntersecting" | "boundingClientRect"
  >[],
) {
  const now = steps.at(-1);
  return !!now && !now.isIntersecting && now.boundingClientRect.bottom < 80;
}

/** On a phone the film may be scrolled away. This holds on to it. */
export function MiniBar({
  desk,
  under,
  drawing,
}: {
  desk: Desk;
  /** The drawn play, while it has the picture: the film rests behind it. */
  drawing?: { playing: boolean; toggle(): void };
  under: RefObject<HTMLElement | null>;
}) {
  const [away, set] = useState(false);
  useEffect(() => {
    const film = under.current;
    if (!film) return;
    const seen = new IntersectionObserver((steps) => set(filmAway(steps)));
    seen.observe(film);
    return () => seen.disconnect();
  }, [under]);
  return (
    <div className="hone-keys__mini" hidden={!away}>
      <PlayKey
        state={drawing ?? desk.state}
        press={drawing?.toggle ?? desk.toggleUnseen}
      />
      <span className="hone-keys__mini-clock">
        {replayClock(desk.state.seconds)}
      </span>
      {desk.running && !desk.control && desk.shift !== undefined && (
        <strong>Shift {desk.shift + 1}</strong>
      )}
      {!!desk.log.controls.length && (
        <strong>
          <span className="sr-only">Puck control </span>
          {!desk.state.loading && desk.control
            ? controlLabels[desk.control.control]
            : PUCK_UNSEEN}
        </strong>
      )}
      <button
        type="button"
        className="hone-keys__mini-up"
        onClick={() => under.current?.scrollIntoView({ block: "center" })}
      >
        Back to the film
        <ArrowUp aria-hidden />
      </button>
    </div>
  );
}
