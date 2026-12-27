import {
  BookOpen,
  ChevronRight,
  ListChecks,
  Plus,
  Repeat,
  Shuffle,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import {
  Button,
  ConfirmDialog,
  Empty,
  Foot,
  Group,
  IconButton,
  ListRow,
  Poster,
  RowList,
  Ruler,
  SearchField,
} from "../../../../packages/ui/src";
import { LOG } from "../../../../src/copy";
import {
  activeSheet,
  matchesWorkout,
  planKey,
  planLimit,
  routine,
} from "../../../../src/training/away/session";
import {
  type ActiveWorkout,
  movementFor,
  nextSet,
  setCount,
} from "../../../../src/training/away/workout";
import { compareTraining } from "../../../../src/training/platform";
import { Gone as GonePart } from "../../../shell/gone";
import { plural } from "../../../team/format";
import { MovingLine } from "../away/moving";
import { SortMenu } from "../find";
import { FiltersTask, sortsOf, used } from "./filters";
import { LogRow } from "./log-parts";
import {
  dateOf,
  type Filters,
  LONGEST,
  lastDone,
  linesOf,
  logged,
  ofKey,
  ofRoutine,
  presets,
  ROW,
  type Room,
  strong,
  type Work,
} from "./model";
import {
  Beside,
  LineRow,
  Lineup,
  Place,
  Roll,
  Start,
  WorkoutRow,
} from "./parts";

export type Browse = Room & {
  filters: Filters;
  filter: (next: Filters) => void;
};

export function browseWorkouts(f: Filters) {
  const { query, max = LONGEST, sort = "Easiest", only: _, ...rest } = f;
  return presets
    .filter((w) => {
      const plan = routine(w.id);
      return (
        plan && w.minutes <= max && matchesWorkout(plan, { ...rest, query })
      );
    })
    .sort((a, b) =>
      compareTraining(
        { title: a.name, minutes: a.minutes, rating: a.rating },
        { title: b.name, minutes: b.minutes, rating: b.rating },
        sort,
        query ?? "",
      ),
    );
}

/** What today is for: the routine done last, or a good one to begin with. */
function pick({ state, role }: Room): { work: Work; title: string } {
  const own = (state.routines ?? []).map(ofRoutine);
  const last = state.log
    .map((l) => own.find((w) => l.sheet?.name === w.name))
    .find(Boolean);
  const mine = last ?? own[0];
  if (mine) return { work: mine, title: "My routine" };
  const id = role === "goalie" ? "crease-control" : "steady-start";
  return {
    work: ofKey(id) as Work,
    title: role === "goalie" ? "Goalie workout" : "A good first one",
  };
}

/** The workout plan in short, beside the workouts and beside the log. */
export function PlanGroup({ state, open, browse }: Room) {
  const plan = state.plan ?? [];
  const planned = plan.length ? ofKey(planKey(plan) ?? "") : undefined;
  return (
    <Group
      className="hone-workouts__planned"
      name="Workout plan"
      fact={`${plan.length} of ${planLimit}`}
    >
      {planned ? (
        <>
          <RowList label="Workout plan" cells={ROW}>
            {planned.sheet.lines.slice(0, 4).map((l) => (
              <LineRow key={l.id} line={l} open={open} />
            ))}
          </RowList>
          <Button wide onClick={() => open("plan")}>
            <ListChecks aria-hidden />
            Open plan
          </Button>
        </>
      ) : (
        <div className="hone-workouts__none">
          <p>No exercises yet</p>
          <Button onClick={() => browse("library")}>Add exercises</Button>
        </div>
      )}
    </Group>
  );
}

/** What is already someone's own: the plan, the routines and the last workouts. */
export function Yours(room: Room) {
  const { state, busy, open, browse } = room;
  const routines = (state.routines ?? []).map(ofRoutine);
  const log = logged(state.log);
  return (
    <Beside of="Workouts" title="Yours">
      <PlanGroup {...room} />
      <Group
        name="My routines"
        action={
          <Button
            disabled={busy}
            onClick={() => room.editRoutine({ name: "", lines: [] })}
          >
            <Plus aria-hidden />
            New
          </Button>
        }
      >
        {routines.length ? (
          <RowList label="My routines" cells={ROW}>
            {routines.map((w) => (
              <WorkoutRow key={w.id} work={w} open={open} />
            ))}
          </RowList>
        ) : (
          <div className="hone-workouts__none">
            <p>No saved routines</p>
          </div>
        )}
      </Group>
      {log.length > 0 && (
        <Group
          name={LOG}
          action={<Button onClick={() => browse("log")}>All</Button>}
        >
          <ul className="hone-log__rows">
            {log.slice(0, 2).map((l) => (
              <LogRow key={l.item.id} {...l} state={state} open={open} />
            ))}
          </ul>
        </Group>
      )}
      <RowList label="Help">
        <ListRow
          open={<button type="button" onClick={() => open("guide")} />}
          lead={<BookOpen aria-hidden />}
          name="Workout guide"
          fact={<ChevronRight aria-hidden />}
        />
      </RowList>
    </Beside>
  );
}

/** Where the workout under way stopped. */
export function Stopped({ active }: { active: ActiveWorkout }) {
  const sheet = activeSheet(active);
  const next = sheet && nextSet(sheet);
  const exercise = next && movementFor(next.line.id).title;
  return (
    <p className="hone-workouts__said hone-workouts__stopped">
      {active.paused !== undefined && <b>Paused</b>}
      {next ? (
        <>
          {exercise !== sheet?.name && <span>{exercise}</span>}
          <span>{`Set ${next.n} of ${next.line.sets.length}`}</span>
        </>
      ) : (
        <span>{active.done ? "All sets done" : "No exercises"}</span>
      )}
    </p>
  );
}

export function Workouts(room: Browse) {
  const { state, busy, open, back, browse, send, change, filters, filter } =
    room;
  const [asked, ask] = useState<"filters" | "discard">();
  const { work, title } = pick(room);
  const done = lastDone(state, work);
  const list = browseWorkouts(filters);
  const first = !state.log.length && !state.plan?.length;
  const count = used(filters, room.role);
  return (
    <Place
      tab="sessions"
      {...{ back, busy, browse }}
      field={
        <>
          <Lineup sheet={work.sheet} open={open} />
          <Poster
            lede={
              <>
                <span>{title}</span>
                <small>
                  {done
                    ? `Last done ${dateOf(done.at)}`
                    : plural(setCount(work.sheet), "set")}
                </small>
              </>
            }
            lines={linesOf(work.name)}
            cap={0.115}
          />
          <p className="hone-workouts__said">
            <b>{work.minutes} min</b>
            <span>{strong(work)}</span>
          </p>
          {state.active && <Stopped active={state.active} />}
          <Foot>
            <Start
              {...{ state, busy, open }}
              begin={() =>
                work.own
                  ? send({
                      op: "workout",
                      move: "use-routine",
                      id: work.own.id,
                    })
                  : change("start", work.id)
              }
            />
            {state.active && (
              <Button
                variant="quiet"
                disabled={busy}
                onClick={() => ask("discard")}
              >
                <Trash2 aria-hidden />
                Discard
              </Button>
            )}
          </Foot>
          <Roll sheet={work.sheet} open={open} />
        </>
      }
    >
      <RowList label="Other ways to begin" cells={{ lead: true, fact: true }}>
        <ListRow
          open={<button type="button" onClick={() => open("generate")} />}
          lead={<Shuffle aria-hidden />}
          name="Build one"
          fact={<ChevronRight aria-hidden />}
        />
        <ListRow
          open={<button type="button" onClick={() => open("routines")} />}
          lead={<Repeat aria-hidden />}
          name="Routines"
          meta={
            state.routines?.length
              ? `${state.routines.length} saved`
              : undefined
          }
          fact={<ChevronRight aria-hidden />}
        />
        <ListRow
          open={<button type="button" onClick={() => open("plan")} />}
          lead={<ListChecks aria-hidden />}
          name="Workout plan"
          meta={
            state.plan?.length
              ? plural(state.plan.length, "exercise")
              : undefined
          }
          fact={<ChevronRight aria-hidden />}
        />
        {!state.active && (
          <ListRow
            open={
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  if (await send({ op: "workout", move: "empty" }))
                    open("active");
                }}
              />
            }
            lead={<Plus aria-hidden />}
            name="Start empty"
            fact={<ChevronRight aria-hidden />}
          />
        )}
      </RowList>
      <Group
        name={first ? "Pick your own" : "All workouts"}
        fact={String(list.length)}
        action={
          <SortMenu
            sort={filters.sort ?? "Easiest"}
            options={sortsOf("workouts")}
            setSort={(sort) => filter({ ...filters, sort })}
          />
        }
      >
        <Ruler
          label="Up to"
          min={8}
          max={LONGEST}
          value={filters.max ?? LONGEST}
          unit="min"
          onSeek={(max) => filter({ ...filters, max })}
        />
        <Seek
          label="Find a workout"
          {...{ filters, filter, count }}
          more={() => ask("filters")}
        />
        {list.length ? (
          <RowList label="Workouts" cells={ROW}>
            {list.map((w) => (
              <WorkoutRow key={w.id} work={w} open={open} />
            ))}
          </RowList>
        ) : (
          <Empty
            action={
              <Button onClick={() => filter({ role: room.role, max: LONGEST })}>
                Clear filters
              </Button>
            }
          >
            No workouts match
          </Empty>
        )}
      </Group>
      <Yours {...room} />
      {asked === "filters" && (
        <FiltersTask
          {...{ filters, filter, role: room.role }}
          kind="workouts"
          count={(f) => browseWorkouts(f).length}
          close={() => ask(undefined)}
        />
      )}
      {asked === "discard" && state.active && (
        <ConfirmDialog
          title="Discard workout?"
          confirm="Discard workout"
          cancel="Keep it"
          tone="danger"
          busy={busy}
          onClose={() => ask(undefined)}
          onConfirm={async () => {
            if (state.active && (await change("stop", state.active.key)))
              ask(undefined);
          }}
        >
          The sets you did are not saved.
        </ConfirmDialog>
      )}
    </Place>
  );
}

export function Seek({
  label,
  filters,
  filter,
  count,
  more,
}: Pick<Browse, "filters" | "filter"> & {
  label: string;
  count: number;
  more: () => void;
}) {
  return (
    <div className="hone-workouts__seek">
      <SearchField
        label={label}
        hideLabel
        placeholder={label}
        value={filters.query ?? ""}
        onChange={(e) =>
          filter({ ...filters, query: e.currentTarget.value || undefined })
        }
      />
      <IconButton
        label={count ? `Filters, ${count} on` : "Filters"}
        aria-haspopup="dialog"
        onClick={more}
      >
        <SlidersHorizontal size={20} aria-hidden />
      </IconButton>
    </div>
  );
}

/** A link to a workout that is no longer there. */
export function Gone({ back, busy, browse, open }: Room) {
  return (
    <Place
      title="Workout"
      {...{ back, busy, browse }}
      field={
        <>
          <MovingLine
            ids={["side-lunge", "single-leg-balance", "bridge"]}
            quiet
            className="hone-workouts__line--bare hone-workouts__line--nobody"
          />
          <GonePart
            lines={["Workout", "unavailable"]}
            action="All workouts"
            go={() => browse("sessions")}
          />
        </>
      }
    >
      <Beside of="Workout" title="Close to it">
        <Group name="Close to it">
          <RowList label="Close to it" cells={ROW}>
            {presets.slice(0, 3).map((w) => (
              <WorkoutRow key={w.id} work={w} open={open} />
            ))}
          </RowList>
        </Group>
      </Beside>
    </Place>
  );
}
