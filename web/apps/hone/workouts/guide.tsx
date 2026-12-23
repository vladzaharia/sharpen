import { type ReactNode, useMemo } from "react";
import { Button, Foot, Group, Poster } from "../../../../packages/ui/src";
import { exercise } from "../../../../src/training/away/session";
import { prescribe } from "../../../../src/training/away/workout";
import { useWide } from "../replay/use-wide";
import { Demo, usePlayer } from "./demo";
import type { Room } from "./model";
import { BuildOne, Lineup, Place, Start } from "./parts";
import { Yours } from "./workouts";

const Do = ({ go, children }: { go: () => void; children: string }) => (
  <Button onClick={go}>{children}</Button>
);
const CHAPTERS = [
  "Keep a routine",
  "Look at the movement",
  "Log a set",
  "Rest",
  "Finish and repeat",
  "On your watch",
] as const;
type Name = (typeof CHAPTERS)[number];
const idOf = (name: Name) => name.toLowerCase().replaceAll(" ", "-");
function turn(name: Name) {
  const chapter = document.getElementById(idOf(name));
  chapter?.focus({ preventScroll: true });
  chapter?.scrollIntoView({ block: "start" });
}
function Chapter({ name, children }: { name: Name; children: ReactNode }) {
  return (
    <div id={idOf(name)} tabIndex={-1} className="hone-workouts__chapter">
      <Group name={name}>{children}</Group>
    </div>
  );
}

export function WorkoutGuide(room: Room) {
  const { state, busy, open, back, browse } = room;
  const player = usePlayer();
  const wide = useWide();
  const dog = exercise("bird-dog");
  const sheet = useMemo(
    () =>
      prescribe(
        "",
        ["side-lunge", "bird-dog", "squat"].flatMap((id) => exercise(id) ?? []),
      ),
    [],
  );
  return (
    <Place
      title="Workout guide"
      className="hone-workouts__guide"
      {...{ back, busy, browse }}
      field={
        <>
          <Lineup sheet={sheet} />
          <Poster lines={["Choose a workout"]} cap={0.12} />
          <Foot>
            {state.active ? (
              <Start {...{ state, busy, open }} begin={async () => true} />
            ) : (
              <BuildOne open={open} />
            )}
          </Foot>
          <ol className="hone-workouts__steps">
            <li>
              <p>
                Choose your minutes and what you have at home. <b>Another</b>{" "}
                gives a different mix.
              </p>
            </li>
            <li>
              <p>
                Press <b>Start workout</b>. The figure shows each exercise.
              </p>
            </li>
            <li>
              <p>
                Press <b>Set done</b> after each set.
              </p>
            </li>
          </ol>
        </>
      }
    >
      <nav className="hone-workouts__chapters" aria-label="Workout guide">
        {CHAPTERS.map((name) => (
          <Button key={name} onClick={() => turn(name)}>
            {name}
          </Button>
        ))}
      </nav>
      <Chapter name="Keep a routine">
        <p>
          <b>Customize</b> any workout. Give it a name, press a set to change
          it, then <b>Save routine</b>. It stays in <b>My routines</b>.
        </p>
        <p>
          For a quick list, press the plus on an exercise: it goes into the{" "}
          <b>Workout plan</b>. A star keeps it under <b>Saved</b> and leaves the
          plan alone.
        </p>
        <p>
          <b>Start empty</b> begins with nothing in it: add each exercise as you
          go.
        </p>
        <div className="hone-workouts__guide-do">
          <Do go={() => open("routines")}>My routines</Do>
          <Do go={() => open("plan")}>Workout plan</Do>
        </div>
      </Chapter>
      <Chapter name="Look at the movement">
        {dog && (
          <div className="hone-workouts__demo">
            <div>
              <Demo x={dog} player={player} />
            </div>
          </div>
        )}
        <p>
          Turn the figure with your finger or with the angle button. Drag along
          the poses to stop anywhere. <b>1×</b> slows it to half speed,{" "}
          <b>Muscles</b> lights what works.
        </p>
        <div className="hone-workouts__guide-do">
          <Do go={() => open("bird-dog")}>Bird dog</Do>
          <Do go={() => open("skill-tracking")}>Tracking</Do>
        </div>
      </Chapter>
      <Chapter name="Log a set">
        <p>
          Enter the weight you used in all, in lb or kg, and the reps or seconds
          you finished. <b>Each side</b> means the number for one side.
        </p>
        <p>
          Press <b>Set done</b>. Went wrong? Press the set again and change it.
          A set can be a warm-up, a working set or a drop set.
        </p>
      </Chapter>
      <Chapter name="Rest">
        <p>
          The clock starts after each set. Add 15 seconds or skip it. In a
          superset you rest after both exercises.
        </p>
        <p>
          For a longer break, pause the workout. It waits for you here and in
          Discord, under <b>/profile</b>, <b>Training</b>.
        </p>
      </Chapter>
      <Chapter name="Finish and repeat">
        <p>
          Finish early and the sets you did are saved. <b>Discard</b> drops the
          whole workout.
        </p>
        <p>
          In the log, <b>Repeat workout</b> starts with the numbers you finished
          with. An exercise shows its history once you have done it.
        </p>
        <div className="hone-workouts__guide-do">
          <Do go={() => browse("log")}>Log</Do>
        </div>
      </Chapter>
      <Chapter name="On your watch">
        <p>
          Press <b>To watch</b> before you start. On the watch, turn the crown
          to change reps, seconds or weight, then <b>Log set</b>. Open Stride on
          your phone to check your log.
        </p>
      </Chapter>
      {wide && <Yours {...room} />}
    </Place>
  );
}
