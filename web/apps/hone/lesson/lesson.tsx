import { Pause, Play, RotateCcw } from "lucide-react";
import { memo, useMemo, useState } from "react";
import { Button, Empty, IconButton } from "../../../../packages/ui/src";
import type { Pair, Scene } from "../../../../src/training/motion";
import { Segmented } from "../../../team/segmented";
import { validScene } from "./geometry";
import { phaseAt, stopPlayback, usePlayback } from "./playback";
import { Rink } from "./rink";
import { LessonStyles } from "./styles";

const steps = ["Setup", "Read", "Finish"] as const;

export function ToggleGroup({
  label,
  labels,
  active,
  set,
}: {
  label: string;
  labels: readonly string[];
  active: number;
  set: (index: number) => void;
}) {
  return (
    <div className="hone-options">
      <LessonStyles />
      <Segmented label={label} hideLabel fill>
        {labels.map((text, index) => (
          <Button
            key={text}
            aria-pressed={active === index}
            onClick={() => set(index)}
          >
            {text}
          </Button>
        ))}
      </Segmented>
    </div>
  );
}

const Legend = memo(function Legend({ scene }: { scene: Scene }) {
  const marker = scene.focus.replace(/^-/, "");
  const role = scene.role.replace(/^[A-Z0-9]+ [·-] /, "");
  const puck = marker === "p";
  const teammates = Object.keys(scene.tracks).filter(
    (id) => id !== scene.focus && id !== "p" && !id.startsWith("-"),
  );
  return (
    <div className="hone-legend">
      <span>
        <i data-kind={puck ? "puck" : "focus"} />
        {puck ? "Puck" : `${marker} · ${role}`}
      </span>
      {teammates.length > 0 && (
        <span>
          <i data-kind="teammate" />
          {teammates.join(", ")} ·{" "}
          {teammates.length === 1 ? "Teammate" : "Teammates"}
        </span>
      )}
      {Object.keys(scene.tracks).some((id) => id.startsWith("-")) && (
        <span>
          <i data-kind="opponent" />
          Opponent
        </span>
      )}
      {scene.facing && (
        <span>
          <i data-kind="facing" />
          Facing
        </span>
      )}
      {scene.tracks.p && !puck && (
        <span>
          <i data-kind="puck" />
          Puck
        </span>
      )}
    </div>
  );
});

function Board({
  scene,
  pair,
  slow,
  speed,
}: {
  scene: Scene;
  pair: Pair;
  slow: boolean;
  speed: (next: boolean) => void;
}) {
  const { stage, time, playing, play, pause, seek, path, togglePath } =
    usePlayback(scene, slow);
  const phase = phaseAt(scene, time);
  const calls = scene.calls?.filter(
    ({ from, to }) => time >= from && time <= to,
  );
  const action = playing ? "Pause" : time >= 100 ? "Replay" : "Play";
  const Glyph = playing ? Pause : time >= 100 ? RotateCcw : Play;
  return (
    <fieldset className="hone-board" aria-label={scene.title} ref={stage}>
      <Legend scene={scene} />
      <Rink scene={scene} time={time} path={path} calls={calls} />
      <div className="hone-controls">
        <IconButton
          label={action}
          variant="primary"
          onClick={playing ? pause : play}
        >
          <Glyph size={18} aria-hidden />
        </IconButton>
        <div className="hone-seek">
          <svg
            aria-hidden="true"
            viewBox="0 0 100 12"
            preserveAspectRatio="none"
          >
            <rect y={4} width={100} height={4} fill="var(--line-strong)" />
            <rect y={4} width={time} height={4} fill="var(--accent)" />
            <path
              d={`M${scene.decision} 0V12`}
              stroke="var(--ink)"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <input
            type="range"
            min={0}
            max={100}
            step={0.1}
            value={time}
            aria-label="Rink replay"
            aria-valuetext={`${steps[phase]}, ${Math.round(time * 10) / 10} percent`}
            onPointerDown={stopPlayback}
            onChange={(event) => seek(event.currentTarget.valueAsNumber)}
          />
        </div>
        <Button
          variant="quiet"
          title="Half speed"
          aria-label="Half speed"
          aria-pressed={slow}
          onClick={() => speed(!slow)}
        >
          {slow ? "0.5×" : "1×"}
        </Button>
        <Button
          variant="quiet"
          title="Show route"
          aria-pressed={path}
          onClick={togglePath}
        >
          Path
        </Button>
      </div>
      <fieldset className="hone-steps" aria-label="Jump to step">
        {steps.map((text, index) => (
          <Button
            key={text}
            aria-current={index === phase ? "step" : undefined}
            onClick={() =>
              seek(index === 0 ? 0 : index === 1 ? scene.decision : 100)
            }
          >
            {text}
          </Button>
        ))}
      </fieldset>
      <div className="hone-cue" aria-live="polite" aria-atomic="true">
        {calls?.map(({ from, corner, text }) => (
          <span className="sr-only" key={`${from}-${corner}`}>
            {text}
          </span>
        ))}
        {[pair.show, pair.avoid].flatMap((side) =>
          side.beats.map((cue, index) => (
            <p
              key={`${side.asset}-${steps[index]}`}
              aria-hidden={side !== scene || index !== phase}
            >
              {cue}
            </p>
          )),
        )}
      </div>
    </fieldset>
  );
}

type LessonProps = {
  pair: Pair;
  labels?: [string, string];
  onSelect?: (side: number) => void;
  remember?: number;
};

function Comparison({
  pair,
  labels = [pair.counter ? "Counter" : "Repeat", "Avoid"],
  remember,
  onSelect,
}: LessonProps) {
  const [choice, select] = useState(0);
  const [slow, speed] = useState(false);
  const side = (remember ?? choice) === 1 ? 1 : 0;
  const scene = side ? pair.avoid : pair.show;
  return (
    <div className="hone-lesson">
      <ToggleGroup
        label="Compare decisions"
        labels={labels}
        active={side}
        set={(next) => {
          if (next === side) return;
          stopPlayback();
          select(next);
          onSelect?.(next);
        }}
      />
      <h3 className="hone-titles" aria-live="polite">
        <span>{scene.title}</span>
        <span aria-hidden="true">
          {side ? pair.show.title : pair.avoid.title}
        </span>
      </h3>
      <Board
        key={scene.asset}
        scene={scene}
        pair={pair}
        slow={slow}
        speed={speed}
      />
    </div>
  );
}

export function Lesson(props: LessonProps) {
  const { pair } = props;
  const valid = useMemo(
    () => pair && validScene(pair.show) && validScene(pair.avoid),
    [pair],
  );
  if (!valid) return <Empty>Teaching example unavailable</Empty>;
  return <Comparison key={pair.show.asset} {...props} />;
}
