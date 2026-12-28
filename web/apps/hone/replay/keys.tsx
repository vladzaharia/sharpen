import {
  ArrowUp,
  FastForward,
  Pause,
  Play,
  Rewind,
  RotateCcw,
  SlidersHorizontal,
  Waypoints,
} from "lucide-react";
import { type RefObject, useEffect, useState } from "react";
import { againLeft, againSpeed } from "./again";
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
export type Opened = "passing" | "angle" | "trails" | "follow" | "settings";

/** Everything the hand needs while the film runs, under the picture. */
export function Keys({
  desk,
  open,
  set,
  trails,
  passing,
  held,
}: {
  desk: Desk;
  open?: Opened;
  set(open?: Opened): void;
  /** Only where there is a record of the game. */
  trails?: TrailsChoice;
  passing?: boolean;
  /** The record is on the way: its key stands in its place. */
  held?: boolean;
}) {
  const { state, first, last, go, rate, again, playAgain } = desk;
  const pace = again ? `${againSpeed}` : rate;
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
        {pace !== "1" && (
          <small className="hone-keys__pace">{speedName(pace)}</small>
        )}
      </p>
      <span className="hone-keys__room" />
      <button
        type="button"
        className="hone-keys__again"
        data-running={!!again || undefined}
        title="Last 5 seconds at half speed"
        disabled={!playAgain}
        onClick={playAgain}
        style={
          again &&
          ({ "--left": againLeft(again, state.seconds) } as React.CSSProperties)
        }
      >
        Again
      </button>
      {passing && (
        <button
          type="button"
          className="hone-keys__passing"
          data-passing
          disabled={state.playing}
          aria-label="Passing"
          title="Passing"
          aria-expanded={open === "passing"}
          onClick={() => set(open === "passing" ? undefined : "passing")}
        >
          <Waypoints aria-hidden />
          <span>Passing</span>
        </button>
      )}
      {(trails || held) && (
        <TrailsKey
          trails={trails}
          open={open === "trails"}
          press={() => {
            if (trails && !trails.mine) trails.turn("puck");
            else set(open === "trails" ? undefined : "trails");
          }}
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
        <SlidersHorizontal aria-hidden />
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
      {desk.reel ? (
        <strong>Shift {desk.reel.at + 1}</strong>
      ) : (
        desk.running &&
        !desk.control &&
        desk.shift !== undefined && <strong>Shift {desk.shift + 1}</strong>
      )}
      {!desk.state.loading && !desk.reel && desk.control && (
        <strong>
          <span className="sr-only">Puck control </span>
          {controlLabels[desk.control.control]}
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
