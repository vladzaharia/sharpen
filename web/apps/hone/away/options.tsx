import { ExternalLink, PersonStanding, Plus } from "lucide-react";
import { useState } from "react";
import {
  Button,
  Chips,
  Empty,
  Group,
  ListRow,
  RowList,
  SearchField,
  Switch,
  TextField,
} from "../../../../packages/ui/src";
import { midLine } from "../../../../src/copy";
import type { ExerciseId } from "../../../../src/training/away/catalog";
import {
  exerciseLabel,
  forPosition,
} from "../../../../src/training/away/positions";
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
import type { Position } from "../../../../src/training/platform";
import { Task } from "../../../shell/side";
import { Demo, usePlayer } from "../workouts/demo";
import { MUSCLES, PRESSED } from "../workouts/model";
import { Pic } from "../workouts/parts";
import { BodyMap } from "./moving";
import type { Apply } from "./sets";

type Form = { sheet: Workout; busy: boolean; apply: Apply; close: () => void };
/** A dose is one word: it never breaks after its ×. */
const whole = (dose: string) => dose.replaceAll(" ", "\u00a0");
export function PickExercise({
  sheet,
  role,
  busy,
  apply,
  close,
  replace,
}: { replace?: ExerciseId; role?: Position } & Form) {
  const [query, search] = useState("");
  const [muscle, choose] = useState<string>();
  // The keyboard takes half the phone: the answers get the other half. A button
  // brings the figure back, so nothing moves under a thumb that adds one.
  const [aside, stepAside] = useState(false);
  const free = selectExercises({ query }).filter((x) =>
    sheet.lines.every((line) => line.id !== x.id),
  );
  const moves = muscle
    ? selectExercises({ query, muscle }).filter((x) =>
        free.some((y) => y.id === x.id),
      )
    : free;
  const full = !replace && sheet.lines.length >= limits.exercises;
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
  const chosen = new Set(
    Object.keys(PRESSED).filter((part) => muscle && PRESSED[part] === muscle),
  );
  return (
    <Task
      title={replace ? `Replace ${movementFor(replace).title}` : "Add exercise"}
      paint="plus"
      busy={busy}
      unsaved={false}
      fact={`${sheet.lines.length} of ${limits.exercises}`}
      onClose={close}
    >
      <div
        className={
          aside
            ? "hone-workout__form hone-workout__form--answers"
            : "hone-workout__form"
        }
      >
        <SearchField
          label="Find an exercise"
          hideLabel
          placeholder="Find an exercise"
          value={query}
          onChange={(e) => search(e.currentTarget.value)}
          onFocus={() =>
            stepAside(window.matchMedia("(pointer: coarse)").matches)
          }
        />
        {aside ? (
          <Button onClick={() => stepAside(false)}>
            <PersonStanding aria-hidden />
            {muscle ?? "Any muscle"}
          </Button>
        ) : (
          <>
            <div className="hone-workout__map">
              <BodyMap
                chosen={chosen}
                press={(part) =>
                  choose(PRESSED[part] === muscle ? undefined : PRESSED[part])
                }
              />
            </div>
            <Chips
              label="Muscle"
              single
              options={[
                { value: "Any", label: "Any" },
                ...MUSCLES.map((value) => ({ value, label: value })),
              ]}
              value={[muscle ?? "Any"]}
              onChange={([to]) => choose(to === "Any" ? undefined : to)}
            />
          </>
        )}
        {moves.length ? (
          <RowList
            label="Available exercises"
            cells={{ lead: true, action: true }}
          >
            {moves.map((x) => (
              <ListRow
                key={x.id}
                item={x.id}
                name={x.title}
                lead={<Pic id={x.id} />}
                meta={[
                  // Only what is for one position says for which.
                  ...(forPosition(x, "skater") && forPosition(x, "goalie")
                    ? []
                    : [exerciseLabel(x)]),
                  whole(workload(x)),
                  whole(midLine(equipmentLabel(x.equipment))),
                ].join(", ")}
                action={
                  <Button
                    aria-label={`Add ${x.title}`}
                    disabled={busy || full}
                    onClick={() => void add(x.id)}
                  >
                    <Plus aria-hidden />
                    Add
                  </Button>
                }
              />
            ))}
          </RowList>
        ) : (
          <Empty
            action={
              <Button
                onClick={() => {
                  search("");
                  choose(undefined);
                }}
              >
                Clear search
              </Button>
            }
          >
            No exercises match
          </Empty>
        )}
      </div>
    </Task>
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
    <Task
      title={movementFor(line.id).title}
      paint="plus"
      busy={busy}
      onClose={close}
      footer={
        <Button
          variant="primary"
          type="submit"
          form="hone-workout-setup"
          disabled={!valid || busy}
        >
          Save
        </Button>
      }
    >
      <form
        id="hone-workout-setup"
        className="hone-workout__form"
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
      </form>
    </Task>
  );
}

export function WorkoutName({ sheet, busy, apply, close }: Form) {
  const [name, rename] = useState(sheet.name);
  const [note, write] = useState(sheet.note ?? "");
  return (
    <Task
      title="Workout details"
      paint="plus"
      busy={busy}
      onClose={close}
      footer={
        <Button
          type="submit"
          form="hone-workout-name"
          variant="primary"
          disabled={!name.trim() || busy}
        >
          Save
        </Button>
      }
    >
      <form
        id="hone-workout-name"
        className="hone-workout__form"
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
      </form>
    </Task>
  );
}

export function ViewExercise({
  id,
  role,
  close,
}: {
  id: ExerciseId;
  role?: Position;
  close: () => void;
}) {
  const move = movementFor(id);
  const x = forPosition(move, role) ?? move;
  const player = usePlayer();
  return (
    <Task title={x.title} paint="plus" onClose={close} unsaved={false}>
      <div className="hone-workout__form">
        <Demo x={x} player={player} />
        <Group name="Steps">
          <p>{x.setup}</p>
          <ol className="hone-workout__steps">
            {x.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </Group>
        <Group name="Form check">
          <p>{x.target}</p>
          <p>{x.fix}</p>
          <p>Easier: {x.easier}</p>
          <p>Harder: {x.harder}</p>
        </Group>
        <Group name="On the ice">
          <p>{x.why}</p>
        </Group>
        <RowList label="Source" cells={{ fact: true }}>
          <ListRow
            open={<a href={x.source} target="_blank" rel="noreferrer" />}
            name="Exercise guide"
            meta={new URL(x.source).host.replace(/^(www|cdn)\./, "")}
            fact={<ExternalLink aria-hidden />}
          />
        </RowList>
      </div>
    </Task>
  );
}
