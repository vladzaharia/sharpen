import { BookmarkPlus, Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Band, Button, Poster, toast } from "../../../../packages/ui/src";
import { celly } from "../../../../packages/ui/src/celly";
import {
  DEFAULT_LOAD_UNIT,
  type Movement,
  measure,
  movementFor,
  setCount,
  type Workout,
  weightText,
} from "../../../../src/training/away/workout";
import { PageBack } from "../../../shell/back";
import { useTop } from "../../../shell/stage";
import { Styles } from "../../../shell/styles";
import { focusAfterDialog } from "../../../ui";
import library from "../library.css?url";
import runner from "../runner.css?url";
import type { Room } from "../workouts/model";
import { Pic } from "../workouts/parts";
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
  back,
  done,
}: Pick<Room, "state" | "busy" | "send" | "back"> & {
  ending: Ending;
  done: () => void;
}) {
  useTop("snow");
  const [kept, keep] = useState(false);
  const rows = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (rows.current) celly(rows.current, { kind: "target" });
  }, []);
  // The action that finished the workout is gone: the keyboard goes on to the next one.
  const foot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (document.activeElement !== document.body) return;
    return focusAfterDialog(
      () => foot.current?.querySelector("button") ?? null,
    );
  }, []);
  const count = sheet.lines.flatMap((l) => l.sets).filter((s) => s.order);
  const spent = [
    sheet.name,
    seconds !== undefined && `${Math.max(1, Math.round(seconds / 60))} min`,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <article className="hone-library hone-workout hone-workout--done">
      <Styles href={library} />
      <Styles href={runner} />
      <Styles href={styles} />
      <PageBack onBack={back} />
      <Band
        paint="snow"
        className="hone-library__top"
        sign={<Check />}
        name="In the log"
      >
        {spent && <p className="hone-library__spent">{spent}</p>}
        <Poster
          as="h1"
          lines={said(count.length, setCount(sheet))}
          cap={0.14}
        />
        <ul className="hone-workout__did" aria-label="Exercises" ref={rows}>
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
        <div ref={foot} className="hone-library__foot hone-runner__foot">
          <Button size="big" variant="primary" wide onClick={done}>
            <Check aria-hidden />
            Done
          </Button>
          <Button
            size="big"
            wide
            disabled={busy || kept}
            onClick={async () => {
              if (await send({ op: "workout", move: "save-routine", sheet })) {
                keep(true);
                toast("Routine saved", "success");
              }
            }}
          >
            <BookmarkPlus aria-hidden />
            Save routine
          </Button>
        </div>
      </Band>
    </article>
  );
}
