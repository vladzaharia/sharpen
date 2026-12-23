import { ListRow } from "../../../../packages/ui/src";
import type { StrengthState } from "../../../../src/training/away/session";
import {
  elapsedSeconds,
  measure,
  movementFor,
  setCount,
} from "../../../../src/training/away/workout";
import { plural } from "../../../team/format";
import { clock } from "../away/tools";
import {
  bestWords,
  dateOf,
  dayOf,
  type Logged,
  logged,
  monthOf,
  newBests,
  type Room,
} from "./model";
import { Pic } from "./parts";

export function LogRow({
  item,
  sheet,
  state,
  open,
  prefix = "log",
}: Logged & { state: StrengthState; prefix?: string } & Pick<Room, "open">) {
  const seconds = elapsedSeconds(item, item.at);
  const sets = plural(setCount(sheet), "set");
  return (
    <ListRow
      className="hone-workouts__row"
      open={
        <button type="button" onClick={() => open(`${prefix}-${item.id}`)} />
      }
      lead={
        <span className="hone-workouts__day">
          {dayOf(item.at)}
          <small>{monthOf(item.at)}</small>
        </span>
      }
      name={sheet.name}
      meta={newBests(state, item).length ? `${sets}, new best` : sets}
      fact={seconds ? clock(seconds) : undefined}
    />
  );
}

/** The best set of every exercise done more than once. */
export function bestSets(state: StrengthState) {
  const seen = new Map<
    string,
    { n: number; weight: boolean; value: number; at: number; unit: "kg" | "lb" }
  >();
  for (const { item, sheet } of logged(state.log))
    for (const line of sheet.lines) {
      const sets = line.sets.filter((s) => s.kind !== "Warm-up");
      const weight = Math.max(0, ...sets.map((s) => s.grams ?? 0));
      const value = weight || Math.max(0, ...sets.map((s) => s.value));
      const was = seen.get(line.id);
      const n = (was?.n ?? 0) + 1;
      const better =
        !was ||
        (weight > 0 && !was.weight) ||
        (weight > 0 === was.weight && value >= was.value);
      seen.set(
        line.id,
        better
          ? {
              n,
              weight: weight > 0,
              value,
              at: item.at,
              unit: item.unit ?? state.unit ?? "kg",
            }
          : { ...was, n },
      );
    }
  return [...seen].flatMap(([id, b]) =>
    b.n > 1 && b.value
      ? [
          {
            x: movementFor(id as Parameters<typeof movementFor>[0]),
            words: bestWords(
              {
                kind: b.weight ? "Load" : timed(id) ? "Time" : "Reps",
                value: b.value,
              },
              b.unit,
            ),
            when: dateOf(b.at),
          },
        ]
      : [],
  );
}
const timed = (id: string) =>
  measure(movementFor(id as Parameters<typeof movementFor>[0])).timed;

export function BestRow({
  x,
  words,
  when,
  open,
}: ReturnType<typeof bestSets>[number] & Pick<Room, "open">) {
  return (
    <ListRow
      className="hone-workouts__row"
      open={<button type="button" onClick={() => open(x.id)} />}
      lead={<Pic id={x.id} />}
      name={x.title}
      meta={when}
      fact={words}
    />
  );
}
