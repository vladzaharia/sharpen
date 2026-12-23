import { Activity, Pause, Play, RotateCcw } from "lucide-react";
import { useRef, useState } from "react";
import type { Exercise } from "../../../../src/training/away/catalog";
import { phase } from "../away/moves";
import {
  type Face,
  MovingStage,
  MovingStrip,
  type StageHandle,
} from "../away/moving";

export type Player = ReturnType<typeof usePlayer>;
/** One movement that plays, stops at a pose and turns. */
export function usePlayer() {
  const [time, move] = useState(0);
  const [playing, play] = useState(
    () => !matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  return {
    time,
    playing,
    move,
    play,
    seek(at: number) {
      play(false);
      move(at);
    },
  };
}

/** The figure to turn, its poses to drag along, and what to press. */
export function Demo({ x, player }: { x: Exercise; player: Player }) {
  const { time, playing, move, play, seek } = player;
  const [slow, setSlow] = useState(false);
  const [lit, setLit] = useState(false);
  const [face, setFace] = useState<Face>("side");
  const stage = useRef<StageHandle>(null);
  return (
    <div className="hone-workouts__player">
      <div className="hone-workouts__stage">
        <MovingStage
          ref={stage}
          id={x.id}
          label={`${x.title}. Drag to turn`}
          time={time}
          playing={playing}
          slow={slow}
          lit={lit ? x.muscles : undefined}
          move={move}
          press={() => play(!playing)}
          faced={setFace}
        />
      </div>
      <div className="hone-workouts__deck">
        <MovingStrip id={x.id} time={time} seek={seek} />
        <div className="hone-workouts__deck-row">
          <button
            type="button"
            className="hone-workouts__deck-play"
            aria-label={playing ? "Pause" : "Play"}
            onClick={() => play(!playing)}
          >
            {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
          </button>
          <b>{phase(time)}</b>
          <button
            type="button"
            aria-label="Half speed"
            aria-pressed={slow}
            onClick={() => setSlow(!slow)}
          >
            {slow ? "½×" : "1×"}
          </button>
          <button
            type="button"
            aria-label={`Angle, ${face === "front" ? "front" : "side"}`}
            onClick={() =>
              stage.current?.turn(face === "front" ? "side" : "front")
            }
          >
            <RotateCcw aria-hidden />
            {face === "front" ? "Front" : "Side"}
          </button>
          <button type="button" aria-pressed={lit} onClick={() => setLit(!lit)}>
            <Activity aria-hidden />
            Muscles
          </button>
        </div>
      </div>
    </div>
  );
}
