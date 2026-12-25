import { Ellipsis, Plus, SquarePen, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  Action,
  Actions,
  Button,
  ConfirmDialog,
  Foot,
  Group,
  IconButton,
  ListRow,
  Menu,
  MenuItem,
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
import { idsOf, linesOf, ofRoutine, ROW, type Room, strong } from "./model";
import {
  Beside,
  LineRow,
  Lineup,
  Nobody,
  Place,
  Scale,
  Start,
  Watch,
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
          const ok = await send({
            op: "workout",
            move: "delete-routine",
            id: asked.id,
          });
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

export function Routines(room: Room) {
  const { state, busy, open, back, browse, editRoutine } = room;
  const remove = useDelete(room);
  const saved = state.routines ?? [];
  const add = () => editRoutine({ name: "", lines: [] });
  const resume = state.active && (
    <>
      <Stopped active={state.active} />
      <Start {...{ state, busy, open }} begin={async () => true} />
    </>
  );
  const first = saved[0];
  return (
    <Place
      title={HERE}
      {...{ back, busy, browse }}
      fact={
        first ? (
          <>
            {saved.length} of {limits.routines}
          </>
        ) : undefined
      }
      field={
        first ? (
          <>
            <MovingLine
              key={first.id}
              ids={idsOf(first)}
              className="hone-workouts__line--bare"
            />
            {resume && <Foot>{resume}</Foot>}
            <Foot>
              <Button
                variant={state.active ? undefined : "primary"}
                size="big"
                wide
                disabled={busy || saved.length >= limits.routines}
                onClick={add}
              >
                <Plus aria-hidden />
                New routine
              </Button>
            </Foot>
          </>
        ) : (
          <>
            {resume && <Foot>{resume}</Foot>}
            <Nobody
              ids={["split-squat", "side-plank", "bridge"]}
              lines={["No saved", "routines"]}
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
        )
      }
    >
      {first && (
        <Beside of="Workouts" title={HERE}>
          <RowList label={HERE} cells={{ ...ROW, last: true }}>
            {saved.map((r) => {
              const work = ofRoutine(r);
              return (
                <ListRow
                  key={r.id}
                  item={r.id}
                  className="hone-workouts__row hone-workouts__row--line hone-workouts__row--menu"
                  open={
                    <button
                      type="button"
                      onClick={() => open(`routine-${r.id}`)}
                    />
                  }
                  lead={
                    <span className="hone-workouts__pic hone-workouts__pic--line">
                      <StillRow ids={idsOf(r)} />
                    </span>
                  }
                  name={r.name}
                  meta={plural(r.lines.length, "exercise")}
                  fact={`${work.minutes} min`}
                  menu={
                    <Menu
                      label={r.name}
                      trigger={
                        <IconButton
                          variant="quiet"
                          label={`Actions for ${r.name}`}
                          disabled={busy}
                        >
                          <Ellipsis size={18} aria-hidden />
                        </IconButton>
                      }
                    >
                      <MenuItem destructive onClick={() => remove.ask(r)}>
                        <Trash2 size={18} aria-hidden />
                        Delete
                      </MenuItem>
                    </Menu>
                  }
                />
              );
            })}
          </RowList>
        </Beside>
      )}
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
  const { state, busy, open, back, browse, send, editRoutine } = room;
  const remove = useDelete(room, leave);
  const [refused, refuse] = useState(false);
  const work = ofRoutine(item);
  const unit = state.unit ?? DEFAULT_LOAD_UNIT;
  const begin = async () => {
    refuse(false);
    const ok = await send({
      op: "workout",
      move: "use-routine",
      id: item.id,
    });
    refuse(!ok);
    return ok;
  };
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
