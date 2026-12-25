import { Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, Poster, toast } from "../../../../packages/ui/src";
import {
  measure,
  movementFor,
  setCount,
  type Workout,
} from "../../../../src/training/away/workout";
import { useTop } from "../../../shell/stage";
import { focusAfterDialog } from "../../../ui";
import { FilmStyles } from "../film/styles";
import type { Room } from "../workouts/model";
import { Pic, Place } from "../workouts/parts";
import styles from "./workout.css?url";

export type Ending = { sheet: Workout; seconds?: number };

const WORDS =
  "zero one two three four five six seven eight nine ten eleven twelve".split(
    " ",
  );
function said(done: number, total: number) {
  if (done < total) return [`${done} of ${total} sets`];
  if (total === 1) return ["One set"];
  return [`All ${WORDS[total] ?? total} sets`];
}

/** What was just done, with the way on and the way to keep it. */
export function Finished({
  ending: { sheet, seconds },
  busy,
  send,
  browse,
  back,
  done,
}: Pick<Room, "busy" | "send" | "browse" | "back"> & {
  ending: Ending;
  done: () => void;
}) {
  useTop("snow");
  const [kept, keep] = useState(false);
  // The action that finished the workout is gone: the keyboard goes on to the next one.
  const foot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (document.activeElement !== document.body) return;
    return focusAfterDialog(
      () => foot.current?.querySelector("button") ?? null,
    );
  }, []);
  const count = sheet.lines.flatMap((l) => l.sets).filter((s) => s.order);
  const minutes =
    seconds === undefined ? undefined : Math.max(1, Math.round(seconds / 60));
  return (
    <>
      <FilmStyles href={styles} />
      <Place
        title={sheet.name || "Workout"}
        className="hone-workout hone-workout--done"
        fact="In the log"
        {...{ back, browse, busy }}
        field={
          <div className="hone-workout__over">
            {minutes !== undefined && <p>{minutes} min</p>}
            <Poster
              as="h2"
              lines={said(count.length, setCount(sheet))}
              cap={0.14}
            />
            <ul className="hone-workout__did" aria-label="Exercises">
              {sheet.lines.map((l) => {
                const x = movementFor(l.id);
                const did = l.sets.filter((s) => s.order);
                return (
                  <li key={l.id}>
                    <Pic id={l.id} />
                    <b>{x.title}</b>
                    <span className="hone-workout__ticks" aria-hidden>
                      {l.sets.map((s, i) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: a set is its place
                        <i key={i} data-done={!!s.order || undefined} />
                      ))}
                    </span>
                    <strong>
                      {`${did.length} × ${(did[0] ?? l.sets[0])?.value}${measure(x).timed ? " s" : ""}`}
                    </strong>
                  </li>
                );
              })}
            </ul>
            <div ref={foot} className="hone-workout__foot">
              <Button variant="primary" size="big" wide onClick={done}>
                <Check aria-hidden />
                Done
              </Button>
              <Button
                variant="quiet"
                disabled={busy || kept}
                onClick={async () => {
                  if (
                    await send({ op: "workout", move: "save-routine", sheet })
                  ) {
                    keep(true);
                    toast("Routine saved", "success");
                  }
                }}
              >
                Save routine
              </Button>
            </div>
          </div>
        }
      />
    </>
  );
}
