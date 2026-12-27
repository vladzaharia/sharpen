import { Pause, Play, RotateCcw } from "lucide-react";
import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button, Empty, IconButton } from "../../../../packages/ui/src";
import type { Pair, Scene } from "../../../../src/training/motion";
import { Segmented } from "../../../team/segmented";
import { leadOf, validScene } from "./geometry";
import {
  JerseyKey,
  markerNumber,
  readerOf,
  rinkCue,
  side,
  useJerseys,
} from "./jersey";
import { phaseAt, stopPlayback, usePlayback } from "./playback";
import { Rink } from "./rink";
import { LessonStyles } from "./styles";

const steps = ["Setup", "Read", "Finish"] as const;

// Keep the toggle's name stable and include both visible voice commands.
export function SpeedButton({
  slow,
  speed,
  disabled,
  label = "Half speed",
}: {
  slow: boolean;
  speed: (half: boolean) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <Button
      variant="quiet"
      title={label}
      aria-label={`${label} · 1× to 0.5×`}
      aria-pressed={slow}
      disabled={disabled}
      onClick={() => speed(!slow)}
    >
      {slow ? "0.5×" : "1×"}
    </Button>
  );
}

function ToggleGroup({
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

/** Who is who on the ice. */
export const Legend = memo(function Legend({ scene }: { scene: Scene }) {
  const kit = useJerseys();
  const players = Object.keys(scene.tracks).filter((id) => id !== "p");
  const lead = leadOf(scene);
  const you = readerOf(scene, kit);
  // The reader first, then the others who have a number.
  const marker = you && scene.tracks[you] ? you : lead;
  const role = scene.role.replace(/^[A-Z0-9]+ [·-] /, "");
  const assigned = players.filter(
    (id) => id !== marker && markerNumber(scene, id, kit),
  );
  function group(opponent: boolean) {
    const ids = players.filter(
      (id) =>
        id !== marker &&
        !assigned.includes(id) &&
        id.startsWith("-") === opponent,
    );
    if (!ids.length) return null;
    const single = ids.length === 1 ? ids[0]?.replace(/^-/, "") : undefined;
    const kind = opponent ? "opponent" : "teammate";
    const label = opponent
      ? "Opponent"
      : single === "G"
        ? "Goalie"
        : "Teammate";
    return (
      <span>
        <JerseyKey team={kind} letter={single} goalie={single === "G"} />
        {single ? label : `${label}s`}
        {!single && (
          <span className="sr-only">
            {" "}
            {ids.map((id) => id.replace(/^-/, "")).join(", ")}
          </span>
        )}
      </span>
    );
  }
  return (
    <div className="hone-legend">
      {[...(marker ? [marker] : []), ...assigned].map((id) => {
        const number = markerNumber(scene, id, kit);
        const label = id === lead ? role : id === "G" ? "Goalie" : "Teammate";
        return (
          <span key={id}>
            <JerseyKey
              team={side(scene, id, kit)}
              letter={id}
              number={number}
              goalie={id === "G"}
            />
            {number && <span className="sr-only">Number {number} · </span>}
            {id === you ? "You · " : number && `${id} · `}
            {label}
          </span>
        );
      })}
      {scene.tracks.p && (
        <span>
          <i data-kind="puck" />
          Puck
        </span>
      )}
      {group(false)}
      {group(true)}
      {scene.facing && (
        <span>
          <i data-kind="facing" />
          Facing
        </span>
      )}
    </div>
  );
});

export function ReplayControls({
  playback,
  label,
  step,
  duration,
  decision,
}: {
  playback: ReturnType<typeof usePlayback>;
  label: string;
  step: string;
  duration: number;
  decision: number;
}) {
  const { time, playing, play, pause, seek } = playback;
  const elapsed = ((time * duration) / 100).toFixed(1);
  const action = playing ? "Pause" : time >= 100 ? "Replay" : "Play";
  const Glyph = playing ? Pause : time >= 100 ? RotateCcw : Play;
  return (
    <div className="hone-controls">
      <IconButton
        label={action}
        variant="primary"
        onClick={playing ? pause : play}
      >
        <Glyph size={18} aria-hidden />
      </IconButton>
      <div className="hone-seek">
        <svg aria-hidden="true" viewBox="0 0 100 12" preserveAspectRatio="none">
          <rect y={4} width={100} height={4} fill="var(--line-strong)" />
          <rect y={4} width={time} height={4} fill="var(--accent)" />
          <path
            d={`M${decision} 0V12`}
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
          aria-label={label}
          aria-valuetext={`${step}, ${Math.round(time * 10) / 10} percent`}
          onPointerDown={stopPlayback}
          onChange={(event) => seek(event.currentTarget.valueAsNumber)}
        />
      </div>
      <span className="hone-time">
        {elapsed} / {duration}s
      </span>
    </div>
  );
}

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
  const kit = useJerseys();
  const playback = usePlayback(scene, slow);
  const { stage, time, playing, pause, seek, path, togglePath } = playback;
  const [preview, setPreview] = useState(true);
  const opening = preview && time === 0 && !playing;
  // Compare in place. A few pairs move the read itself to a different instant.
  const previous = useRef(scene);
  useLayoutEffect(() => {
    const before = previous.current;
    if (before.asset === scene.asset) return;
    previous.current = scene;
    pause();
    if (time === before.decision && time !== scene.decision)
      seek(scene.decision);
  }, [scene, pause, seek, time]);
  const phase = phaseAt(scene, time);
  const calls = scene.calls
    ?.filter(({ from, to }) => time >= from && time <= to)
    .map((call) => ({ ...call, text: rinkCue(call.text, scene, kit) }));
  return (
    <fieldset className="hone-board" aria-label={scene.title} ref={stage}>
      <Legend scene={scene} />
      <Rink scene={scene} time={time} path={opening || path} calls />
      <ReplayControls
        playback={playback}
        label="Rink replay"
        step={steps[phase]}
        decision={scene.decision}
        duration={scene.duration}
      />
      <div className="hone-tools">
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
        <SpeedButton slow={slow} speed={speed} />
        <Button
          variant="quiet"
          title="Show full path"
          aria-pressed={opening || path}
          onClick={() => {
            setPreview(false);
            if (opening) stopPlayback();
            else togglePath();
          }}
        >
          Path
        </Button>
      </div>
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
              {rinkCue(cue, side, kit)}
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
      <Board scene={scene} pair={pair} slow={slow} speed={speed} />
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
