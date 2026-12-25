import { Play, Plus, SquarePen, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import {
  Action,
  Actions,
  AddButton,
  Button,
  ConfirmDialog,
  Foot,
  Group,
  Poster,
  RowList,
} from "../../../../packages/ui/src";
import { safety } from "../../../../src/training/away/session";
import {
  DEFAULT_LOAD_UNIT,
  limits,
  type SavedWorkout,
  setCount,
} from "../../../../src/training/away/workout";
import { Gone } from "../../../shell/gone";
import { plural } from "../../../team/format";
import { Failure } from "../../../ui";
import { MovingLine, StillRow } from "../away/moving";
import {
  idsOf,
  linesOf,
  ofKey,
  ofRoutine,
  ROW,
  type Room,
  strong,
} from "./model";
import {
  Beside,
  LineRow,
  Lineup,
  Nobody,
  Place,
  Scale,
  Start,
  Watch,
  WorkoutRow,
} from "./parts";
import { Stopped } from "./workouts";

const HERE = "My routines";

/** Asks before a routine goes, and says in the asking that it did not. */
function useDelete({ send, busy }: Room, gone?: () => void) {
  const [asked, ask] = useState<SavedWorkout>();
  const [failed, fail] = useState(false);
  const close = () => {
    ask(undefined);
    fail(false);
  };
  return {
    ask,
    dialog: asked && (
      <ConfirmDialog
        title="Delete routine?"
        tone="danger"
        confirm="Delete"
        busy={busy}
        error={failed ? new Error("Not deleted.") : undefined}
        onClose={close}
        onConfirm={async () => {
          fail(false);
          const ok = await send(
            { op: "workout", move: "delete-routine", id: asked.id },
            { inlineFailure: true },
          );
          if (!ok) return fail(true);
          close();
          gone?.();
        }}
      >
        <p>{asked.name}</p>
      </ConfirmDialog>
    ),
  };
}

/** Starts one, and keeps in mind that it did not. */
function useBegin({ send }: Room, id: string) {
  const [refused, refuse] = useState(false);
  const begin = async () => {
    refuse(false);
    const ok = await send(
      { op: "workout", move: "use-routine", id },
      { inlineFailure: true },
    );
    refuse(!ok);
    return ok;
  };
  return { refused, begin };
}

/** A routine as a poster, with what can be done with it. */
function Card({
  item,
  remove,
  ...room
}: Room & { item: SavedWorkout; remove: () => void }) {
  const { state, busy, open, editRoutine } = room;
  const { refused, begin } = useBegin(room, item.id);
  const id = useId();
  const { active } = state;
  const start = async () => {
    if (active || (await begin())) open("active");
  };
  return (
    <li>
      <article className="hone-workouts__card" aria-label={item.name}>
        <button
          type="button"
          className="hone-workouts__poster"
          aria-labelledby={`${id}name`}
          aria-describedby={`${id}time`}
          onClick={() => open(`routine-${item.id}`)}
        >
          <span className="hone-workouts__bodies">
            <StillRow ids={idsOf(item)} />
          </span>
          <span className="hone-workouts__words">
            <b id={`${id}name`}>{item.name}</b>
            <small id={`${id}time`}>{ofRoutine(item).minutes} min</small>
          </span>
        </button>
        {refused && !active && <Failure error="Not started." retry={start} />}
        <footer className="hone-workouts__does">
          <Button
            variant="quiet"
            className="hone-workouts__go"
            disabled={busy}
            onClick={start}
            aria-label={
              active
                ? `Resume ${active.sheet?.name ?? "workout"}`
                : `Start ${item.name}`
            }
          >
            <Play aria-hidden />
            {active ? "Resume" : "Start"}
          </Button>
          <Button
            variant="quiet"
            disabled={busy}
            onClick={() => editRoutine(item, item.id)}
            aria-label={`Edit ${item.name}`}
          >
            <SquarePen aria-hidden />
            Edit
          </Button>
          <Button
            variant="quiet"
            disabled={busy}
            onClick={remove}
            aria-label={`Delete ${item.name}`}
          >
            <Trash2 aria-hidden />
            Delete
          </Button>
        </footer>
      </article>
    </li>
  );
}

/** Workouts that make a good first draft of a routine. */
const drafts = [
  "lateral-drive",
  "stride-strength",
  "forecheck-feet",
  "edge-control",
].flatMap((id) => ofKey(id) ?? []);

export function Routines(room: Room) {
  const { state, busy, open, back, browse, editRoutine } = room;
  const remove = useDelete(room);
  const saved = state.routines ?? [];
  const full = saved.length >= limits.routines;
  const add = () => editRoutine({ name: "", lines: [] });
  const resume = state.active && (
    <Foot>
      <Stopped active={state.active} />
      <Start {...{ state, busy, open }} begin={async () => true} />
    </Foot>
  );
  // Nothing begun here could be saved once the list is full.
  const more = !full && (
    <Beside of="Workouts" title={HERE}>
      <Group name="Start from a workout">
        <RowList label="Start from a workout" cells={ROW}>
          {drafts.map((work) => (
            <WorkoutRow
              key={work.id}
              work={work}
              open={() => editRoutine(work.sheet)}
            />
          ))}
        </RowList>
      </Group>
    </Beside>
  );
  if (!saved.length)
    return (
      <Place
        title={HERE}
        {...{ back, busy, browse }}
        field={
          <>
            {resume}
            <Nobody
              ids={["split-squat", "bird-dog", "squat"]}
              lines={["Nothing", "saved yet"]}
            >
              <Button
                variant={state.active ? undefined : "primary"}
                size="big"
                wide
                disabled={busy}
                onClick={add}
              >
                <Plus aria-hidden />
                New routine
              </Button>
            </Nobody>
          </>
        }
      >
        {more}
      </Place>
    );
  return (
    <Place
      title={HERE}
      {...{ back, busy, browse }}
      low
      fact={
        <span className="hone-workouts__count">
          {saved.length}
          <span> of {limits.routines}</span>
        </span>
      }
      action={
        <AddButton variant="primary" disabled={busy || full} onClick={add}>
          New
        </AddButton>
      }
    >
      {resume}
      <ol className="hone-workouts__cards" aria-label={HERE}>
        {saved.map((r) => (
          <Card key={r.id} {...room} item={r} remove={() => remove.ask(r)} />
        ))}
      </ol>
      {more}
      {remove.dialog}
    </Place>
  );
}

/** One routine: the same frame as a workout's page. */
export function RoutinePage({
  item,
  leave,
  ...room
}: Room & { item: SavedWorkout; leave: () => void }) {
  const { state, busy, open, back, browse, editRoutine } = room;
  const remove = useDelete(room, leave);
  const { refused, begin } = useBegin(room, item.id);
  const work = ofRoutine(item);
  const unit = state.unit ?? DEFAULT_LOAD_UNIT;
  return (
    <Place
      title="Routine"
      named
      {...{ back, busy, browse }}
      field={
        <>
          <Lineup sheet={item} open={open} />
          <Poster as="h1" lines={linesOf(item.name)} cap={0.115} />
          <div className="hone-workouts__toscale">
            <Scale sheet={item} />
            <p>
              <b>{work.minutes} min</b>
              <b>{plural(setCount(item), "set")}</b>
              <span>{strong(work)}</span>
              {item.note && <span>{item.note}</span>}
            </p>
          </div>
          {state.active && <Stopped active={state.active} />}
          {refused && <Failure error="Not started." retry={begin} />}
          <Foot>
            <Start {...{ state, busy, open }} begin={begin} />
            <Actions>
              <Action
                sign={<SquarePen />}
                disabled={busy}
                onClick={() => editRoutine(item, item.id)}
              >
                Edit
              </Action>
              <Action
                sign={<Trash2 />}
                disabled={busy}
                onClick={() => remove.ask(item)}
              >
                Delete
              </Action>
            </Actions>
            <Watch {...{ state, busy }} sheet={item} name={item.name} />
          </Foot>
        </>
      }
    >
      <Beside of="Routine" title={item.name}>
        <Group name="Exercises" fact={String(item.lines.length)}>
          <RowList label="Exercises" cells={ROW}>
            {item.lines.map((l, i) => (
              <LineRow
                key={l.id}
                line={l}
                unit={unit}
                paired={!!(l.pair || item.lines[i - 1]?.pair)}
                open={open}
              />
            ))}
          </RowList>
        </Group>
        <p className="hone-workouts__safe">{safety}</p>
      </Beside>
      {remove.dialog}
    </Place>
  );
}

/** A link to a routine that was deleted. */
export function RoutineGone({ back, busy, browse, open }: Room) {
  return (
    <Place
      title="Routine"
      {...{ back, busy, browse }}
      field={
        <>
          <MovingLine
            ids={["side-lunge", "single-leg-balance", "bridge"]}
            quiet
            className="hone-workouts__line--bare hone-workouts__line--nobody"
          />
          <Gone
            lines={["Routine", "unavailable"]}
            action={HERE}
            go={() => open("routines")}
          />
        </>
      }
    />
  );
}
