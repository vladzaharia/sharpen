import { Button } from "../../../../packages/ui/src";
import { movementFor } from "../../../../src/training/away/workout";
import { Heading } from "../practice/drill";
import { Demo } from "./demo";
import type { Tools } from "./tools";

export function WorkoutGuide({ open, back, busy, state }: Tools) {
  const example = movementFor("bird-dog");
  return (
    <>
      <Heading title="Workout guide" back={back} busy={busy} />
      <div className="hp-columns">
        <div className="hp-stack">
          <section className="hp-instructions">
            <h2>Choose a workout</h2>
            <p>
              In <strong>Build workout</strong>, try <strong>15 min</strong>,{" "}
              <strong>Home</strong> and <strong>No equipment</strong>. Pick your
              position and focus. Check the estimated time, difficulty and
              intensity. Try <strong>Another workout</strong> for a different
              mix.
            </p>
            <p>
              For a preset, filter <strong>Workouts</strong> and open one to
              check the exercises and sets. Choose{" "}
              <strong>Start workout</strong> when you’re ready. To log as you
              go, use <strong>Start empty</strong> and{" "}
              <strong>Add exercise</strong>.
            </p>
            <div className="hp-actions">
              {state.active ? (
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() => open("active")}
                >
                  Resume workout
                </Button>
              ) : (
                <Button disabled={busy} onClick={() => open("generate")}>
                  Build workout
                </Button>
              )}
              <Button disabled={busy} onClick={() => open("routines")}>
                My routines
              </Button>
            </div>
          </section>
          <section className="hp-instructions">
            <h2>Keep a routine</h2>
            <p>
              Choose <strong>Customize</strong> on a workout you built or{" "}
              <strong>Customize routine</strong> on a preset. Name it, adjust
              the sets and choose <strong>Save routine</strong>. Find it again
              in <strong>My routines</strong>.
            </p>
            <p>
              For a quick list, choose <strong>Add to plan</strong> on each
              exercise and open <strong>My plan</strong>. A bookmark keeps the
              exercise in <strong>Saved</strong> without adding it to the plan.
            </p>
          </section>
          <section className="hp-instructions">
            <h2>Try the movement</h2>
            <p>
              In <strong>Skills</strong>, open <strong>Tracking</strong> to see
              how {example.title} connects to the ice. Try <strong>Move</strong>{" "}
              below, turn the figure with <strong>Change angle</strong> or tap{" "}
              <strong>1×</strong> for half speed.
            </p>
            <Demo exercise={example} />
            <Button disabled={busy} onClick={() => open(example.id)}>
              Open {example.title}
            </Button>
          </section>
        </div>
        <div className="hp-stack">
          <section className="hp-instructions">
            <h2>Log a set</h2>
            <p>
              Pick <strong>kg</strong> or <strong>lb</strong> under{" "}
              <strong>Total load</strong>. Use <strong>Previous</strong> as a
              reference. Enter the weight you used and the reps or seconds you
              finished. For <strong>Each side</strong>, enter the amount per
              side.
            </p>
            <p>
              Tap the checkmark under <strong>Done</strong>. To correct a value,
              change it and save that row. To undo a checkmark, tap it again.
              Choose <strong>Add set</strong> for another round.
            </p>
            <p>
              Tap a set number to mark a warm-up, working set or drop set. For a
              hold, choose <strong>Timer → Start timer</strong>. Close the timer
              and check off the set when you finish.
            </p>
          </section>
          <section className="hp-instructions">
            <h2>Rest between sets</h2>
            <p>
              Use <strong>+15s</strong> or <strong>Skip rest</strong> to adjust
              this break. Tap the rest time beside an exercise to set the usual
              break in seconds, add a note or pair it with the next exercise as
              a superset. Choose <strong>Save</strong>. For a superset, log the
              matching set of the second exercise before resting.
            </p>
            <p>
              For a longer break, tap <strong>Pause</strong>. If you leave the
              screen, choose <strong>Resume workout</strong> on the same team,
              then <strong>Resume</strong> if the clock is paused.
            </p>
            <p>
              In Discord, open <strong>/profile → Training</strong> for the same
              team. Choose <strong>Resume workout</strong> in the private reply.
              Use <strong>Log set</strong> to enter your numbers.
            </p>
          </section>
          <section className="hp-instructions">
            <h2>Finish and repeat</h2>
            <p>
              Check off at least one set, then choose{" "}
              <strong>Finish workout</strong>. Finishing early saves the
              completed sets and skips the rest. <strong>Discard</strong> drops
              the whole workout.
            </p>
            <p>
              Open the workout in <strong>Log</strong>. Choose{" "}
              <strong>Repeat workout</strong> to start with the sets you
              finished or <strong>Save as routine</strong> to keep a copy you
              can edit. Saving to Apple Health or Health Connect is optional.
            </p>
            <p>
              To compare one exercise across workouts, open it in{" "}
              <strong>Exercises</strong> and check <strong>History</strong>.
              Switch between sets, reps or seconds and the available weight
              measures.
            </p>
          </section>
          <section className="hp-instructions">
            <h2>Train with Apple Watch</h2>
            <p>
              Before you start on iPhone, choose{" "}
              <strong>Send to Apple Watch</strong> if offered. On the watch, tap{" "}
              <strong>Start workout</strong>. Tap the pencil beside the set,
              select a value and turn the Digital Crown to change reps, seconds
              or weight.
            </p>
            <p>
              Choose <strong>Log set</strong> or, on the last set,{" "}
              <strong>Finish</strong>. Open this team in Stride on iPhone to
              check your log.
            </p>
          </section>
        </div>
      </div>
    </>
  );
}
