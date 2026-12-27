import { Play } from "lucide-react";
import { type CSSProperties, useEffect, useEffectEvent } from "react";
import { useReducedMotion } from "../../../packages/ui/src";
import { ICE } from "../../../packages/ui/src/ice";
import type { Activity } from "../../../src/training/practice";
import { rinkCue, useJerseys } from "./lesson/jersey";
import { phaseAt, usePlayback } from "./lesson/playback";
import { Rink } from "./lesson/rink";
import { LessonStyles } from "./lesson/styles";

/** The drill on the ice and the one thing to do now. While the clock runs it
 * plays over and over; with less motion it waits for Play. */
export function LiveIce({ drill, on }: { drill: Activity; on: boolean }) {
  const scene = drill.pair.show;
  const playback = usePlayback(scene, false);
  const { stage, time, playing } = playback;
  const kit = useJerseys();
  const play = useEffectEvent(playback.play);
  const pause = useEffectEvent(playback.pause);
  const still = useReducedMotion();
  useEffect(() => {
    if (!on) return pause();
    if (still) return;
    if (playing) return;
    // The last picture of a round stands for a breath.
    const timer = window.setTimeout(play, 700);
    return () => window.clearTimeout(timer);
  }, [on, playing, still]);
  return (
    <>
      <fieldset
        ref={stage}
        className="hone-runner__floor"
        aria-label={scene.title}
        style={{ "--sheet": ICE.sheet } as CSSProperties}
      >
        <LessonStyles />
        <Rink scene={scene} time={time} path={!playing && time === 0} calls />
        {still && on && !playing && (
          <button
            type="button"
            className="hone-runner__play"
            aria-label="Play"
            onClick={play}
          >
            <Play aria-hidden />
          </button>
        )}
      </fieldset>
      <p className="hone-runner__now">
        {rinkCue(scene.beats[phaseAt(scene, time)], scene, kit)}
      </p>
    </>
  );
}
