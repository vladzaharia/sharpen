import { BookmarkPlus, Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, Poster, toast } from "../../../../packages/ui/src";
import {
  DEFAULT_LOAD_UNIT,
  type Movement,
  measure,
  movementFor,
  setCount,
  type Workout,
  weightText,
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

/** The sets that were done, and the weight they were done with. */
function what(line: Movement, unit: "kg" | "lb") {
  const did = line.sets.filter((s) => s.order);
  if (!did.length) return { sets: undefined };
  const s = measure(movementFor(line.id)).timed ? " s" : "";
  const values = did.map((d) => d.value);
  const loads = did.flatMap((d) => d.grams ?? []);
  const least = weightText(Math.min(...loads), unit);
  const most = weightText(Math.max(...loads), unit);
  return {
    sets: values.every((v) => v === values[0])
      ? `${did.length} × ${values[0]}${s}`
      : `${values.join(", ")}${s}`,
    load: loads.length
      ? `${least === most ? most : `${least}–${most}`} ${unit}`
      : undefined,
  };
}

/** What was just done, with the way on and the way to keep it. */
export function Finished({
  ending: { sheet, seconds },
  state,
  busy,
  send,
  browse,
  back,
  done,
}: Pick<Room, "state" | "busy" | "send" | "browse" | "back"> & {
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
            <Poster
              as="h2"
              lines={said(count.length, setCount(sheet))}
              cap={0.12}
            />
            {minutes !== undefined && <p>{minutes} min</p>}
            <ul className="hone-workout__did" aria-label="Exercises">
              {sheet.lines.map((l) => {
                const x = movementFor(l.id);
                const did = what(l, state.unit ?? DEFAULT_LOAD_UNIT);
                return (
                  <li key={l.id} data-left={!did.sets || undefined}>
                    <Pic id={l.id} />
                    <b>{x.title}</b>
                    <span className="hone-workout__ticks" aria-hidden>
                      {l.sets.map((s, i) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: a set is its place
                        <i key={i} data-done={!!s.order || undefined} />
                      ))}
                    </span>
                    <strong>
                      {did.sets ?? "Not done"}
                      {did.load && <small>{did.load}</small>}
                    </strong>
                  </li>
                );
              })}
            </ul>
            <div ref={foot} className="hone-workout__foot">
              <Button variant="primary" size="big" onClick={done}>
                <Check aria-hidden />
                Done
              </Button>
              <Button
                size="big"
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
                <BookmarkPlus aria-hidden />
                Save routine
              </Button>
            </div>
          </div>
        }
      />
    </>
  );
}
