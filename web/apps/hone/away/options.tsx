import { useState } from "react";
import {
  Button,
  Empty,
  ListRow,
  Modal,
  RowList,
  SearchField,
  Sheet,
  Switch,
  TextField,
} from "../../../../packages/ui/src";
import type { ExerciseId } from "../../../../src/training/away/catalog";
import { exerciseLabel } from "../../../../src/training/away/positions";
import {
  equipmentLabel,
  selectExercises,
  workload,
} from "../../../../src/training/away/session";
import {
  limits,
  type Movement,
  movementFor,
  type Workout,
} from "../../../../src/training/away/workout";
import { Demo } from "./demo";
import { Figure } from "./figure";
import type { Apply } from "./sets";
import { Guide } from "./training";

type Form = { sheet: Workout; busy: boolean; apply: Apply; close: () => void };
export function PickExercise({
  sheet,
  busy,
  apply,
  close,
  replace,
}: { replace?: ExerciseId } & Form) {
  const [query, filter] = useState("");
  const moves = selectExercises({ query }).filter((x) =>
    sheet.lines.every((line) => line.id !== x.id),
  );
  async function add(id: ExerciseId) {
    if (
      await apply(
        replace
          ? { move: "swap", exercise: replace, replacement: id }
          : { move: "insert", exercise: id },
      )
    )
      close();
  }
  const title = replace
    ? `Replace ${movementFor(replace).title}`
    : "Add exercise";
  return (
    <Modal title={title} busy={busy} onClose={close}>
      <div className="ha-form">
        <SearchField
          label="Search exercises"
          hideLabel
          placeholder="Search exercises"
          value={query}
          onChange={(e) => filter(e.currentTarget.value)}
        />
        {moves.length ? (
          <RowList label="Available exercises">
            {moves.map((x) => (
              <ListRow
                key={x.id}
                item={x.id}
                name={x.title}
                lead={<Figure id={x.id} time={50} />}
                meta={[
                  exerciseLabel(x),
                  workload(x),
                  equipmentLabel(x.equipment),
                ].join(" · ")}
                open={
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void add(x.id)}
                  />
                }
              />
            ))}
          </RowList>
        ) : (
          <Empty
            action={<Button onClick={() => filter("")}>Clear search</Button>}
          >
            No exercises match.
          </Empty>
        )}
      </div>
    </Modal>
  );
}

export function SetupLine({
  sheet,
  busy,
  apply,
  close,
  line,
}: Form & { line: Movement }) {
  const [rest, time] = useState(String(line.rest));
  const [note, write] = useState(line.note ?? "");
  const [pair, pairNext] = useState(!!line.pair);
  const index = sheet.lines.indexOf(line);
  const next = sheet.lines[index + 1];
  const buddy =
    next && !next.pair && !sheet.lines[index - 1]?.pair
      ? movementFor(next.id)
      : undefined;
  const valid = /^\d+$/.test(rest) && Number(rest) <= limits.rest;
  return (
    <Sheet title={movementFor(line.id).title} busy={busy} onClose={close}>
      <form
        className="ha-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            valid &&
            (await apply({
              move: "configure",
              exercise: line.id,
              rest: Number(rest),
              note,
              pair,
            }))
          )
            close();
        }}
      >
        <TextField
          label="Rest (seconds)"
          inputMode="numeric"
          required
          maxLength={3}
          value={rest}
          error={valid ? null : `Enter 0–${limits.rest} seconds.`}
          onChange={(e) => time(e.currentTarget.value)}
        />
        <TextField
          label="Exercise note"
          maxLength={limits.note}
          value={note}
          onChange={(e) => write(e.currentTarget.value)}
        />
        {buddy && (
          <Switch
            label={`Superset with ${buddy.title}`}
            checked={pair}
            onCheckedChange={pairNext}
          />
        )}
        <Button variant="primary" type="submit" disabled={!valid || busy}>
          Save
        </Button>
      </form>
    </Sheet>
  );
}

export function WorkoutName({ sheet, busy, apply, close }: Form) {
  const [name, rename] = useState(sheet.name);
  const [note, write] = useState(sheet.note ?? "");
  return (
    <Sheet title="Workout details" busy={busy} onClose={close}>
      <form
        className="ha-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await apply({ move: "name", name, note })) close();
        }}
      >
        <TextField
          label="Workout name"
          maxLength={limits.name}
          required
          value={name}
          onChange={(e) => rename(e.currentTarget.value)}
        />
        <TextField
          label="Note"
          maxLength={limits.note}
          value={note}
          onChange={(e) => write(e.currentTarget.value)}
        />
        <Button type="submit" variant="primary" disabled={!name.trim() || busy}>
          Save
        </Button>
      </form>
    </Sheet>
  );
}

export function ViewExercise({
  id,
  close,
}: {
  id: ExerciseId;
  close: () => void;
}) {
  const x = movementFor(id);
  return (
    <Modal title={x.title} onClose={close} wide>
      <div className="hone-practice hone-away">
        <div className="hp-columns hp-movement">
          <div className="hp-stage">
            <Demo exercise={x} />
          </div>
          <Guide x={x} />
        </div>
      </div>
    </Modal>
  );
}
