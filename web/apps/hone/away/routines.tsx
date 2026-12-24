import { BookOpen, Dumbbell, Play, Plus, Shuffle, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  Button,
  ConfirmDialog,
  Empty,
  IconButton,
  ListRow,
  RowList,
} from "../../../../packages/ui/src";
import {
  another,
  defaultRequest,
  focuses,
  plannedMinutes,
  type Request,
  suggest,
  timeOptions,
} from "../../../../src/training/away/generate";
import {
  equipmentLabel,
  exerciseRating,
  safety,
  trainingOptions,
} from "../../../../src/training/away/session";
import {
  DEFAULT_LOAD_UNIT,
  doseText,
  type LoadUnit,
  movementFor,
  type SavedWorkout,
  setCount,
  type Workout,
} from "../../../../src/training/away/workout";
import {
  effortLabels,
  levels,
  type Position,
  peakRating,
  positionName,
  type Rank,
} from "../../../../src/training/platform";
import { plural } from "../../../team/format";
import { TrainingStats } from "../lesson";
import { Choice } from "../practice/catalog";
import { Heading } from "../practice/drill";
import { ToWatch } from "../watch";
import { strengthOffer } from "../watch-plan";
import { Figure } from "./figure";
import type { Tools } from "./tools";

export function QuickActions({ state, send, busy, open }: Tools) {
  return (
    <div className="hp-actions ha-quick">
      {!state.active && (
        <Button
          variant="primary"
          disabled={busy}
          onClick={async () => {
            if (await send({ op: "workout", move: "empty" })) open("active");
          }}
        >
          <Play size={18} aria-hidden />
          Start empty
        </Button>
      )}
      <Button disabled={busy} onClick={() => open("generate")}>
        <Shuffle size={18} aria-hidden />
        Build workout
      </Button>
      <Button disabled={busy} onClick={() => open("routines")}>
        <Dumbbell size={18} aria-hidden />
        My routines
      </Button>
      <Button disabled={busy} onClick={() => open("guide")}>
        <BookOpen size={18} aria-hidden />
        Workout guide
      </Button>
    </div>
  );
}

export function Routines({
  state,
  busy,
  open,
  back,
  editRoutine,
  send,
}: Tools) {
  const [remove, ask] = useState<SavedWorkout>();
  const add = (
    <Button
      variant="primary"
      disabled={busy}
      onClick={() => editRoutine({ name: "", lines: [] })}
    >
      <Plus size={17} aria-hidden />
      New routine
    </Button>
  );
  return (
    <>
      <Heading title="My routines" back={back} busy={busy}>
        {state.routines?.length ? add : null}
      </Heading>
      {state.routines?.length ? (
        <RowList label="My routines" cells={{ last: true }}>
          {state.routines.map((r) => (
            <ListRow
              key={r.id}
              item={r.id}
              name={r.name}
              meta={totals(r).join(" · ")}
              open={
                <button type="button" onClick={() => open(`routine-${r.id}`)} />
              }
              menu={
                <IconButton
                  variant="quiet"
                  label={`Delete ${r.name}`}
                  disabled={busy}
                  onClick={() => ask(r)}
                >
                  <Trash2 size={18} aria-hidden />
                </IconButton>
              }
            />
          ))}
        </RowList>
      ) : (
        <Empty action={add}>No saved routines.</Empty>
      )}
      {remove && (
        <ConfirmDialog
          title="Delete routine?"
          tone="danger"
          confirm="Delete"
          busy={busy}
          onClose={() => ask(undefined)}
          onConfirm={async () => {
            if (
              await send({
                op: "workout",
                move: "delete-routine",
                id: remove.id,
              })
            )
              ask(undefined);
          }}
        >
          <p>{remove.name}</p>
        </ConfirmDialog>
      )}
    </>
  );
}

function totals(sheet: Workout) {
  return [
    `~${plannedMinutes(sheet)} min`,
    plural(sheet.lines.length, "exercise"),
    plural(setCount(sheet), "set"),
  ];
}
function WorkoutSummary({ sheet }: { sheet: Workout }) {
  const [duration, exercises, sets] = totals(sheet);
  return (
    <h2 className="ha-summary">
      <span>{duration}</span>
      <span>
        {exercises} · {sets}
      </span>
    </h2>
  );
}
export function SheetList({
  sheet,
  unit,
  open,
  logged = false,
}: {
  sheet: Workout;
  unit: LoadUnit;
  open: Tools["open"];
  logged?: boolean;
}) {
  return (
    <section className="hp-stack">
      <h2>Exercises</h2>
      <RowList label="Exercise details">
        {sheet.lines.map((l, i) => {
          const x = movementFor(l.id);
          const doses = l.sets.map((s) =>
            [s.kind, doseText(x, s, unit)].filter(Boolean).join(" "),
          );
          const uniform = doses.every((t) => t === doses[0]);
          return (
            <ListRow
              key={x.id}
              item={x.id}
              name={x.title}
              lead={<Figure id={x.id} time={50} />}
              meta={[
                uniform && doses.length > 1
                  ? `${doses.length} × ${doses[0]}`
                  : doses.join(" · "),
                (l.pair || sheet.lines[i - 1]?.pair) && "Superset",
                !logged && equipmentLabel(x.equipment),
                l.note,
              ]
                .filter(Boolean)
                .join(" · ")}
              open={<button type="button" onClick={() => open(x.id)} />}
            />
          );
        })}
      </RowList>
    </section>
  );
}

export function RoutineDetail(props: Tools & { item: SavedWorkout }) {
  const { item, state, busy, open, back, send, editRoutine } = props;
  return (
    <>
      <Heading title={item.name} busy={busy} back={back} />
      <div className="hp-columns">
        <section className="hp-stack">
          <WorkoutSummary sheet={item} />
          <TrainingStats
            detail
            rating={peakRating(
              item.lines.map((l) => exerciseRating(movementFor(l.id))),
            )}
          />
          {item.note && <p>{item.note}</p>}
          <p className="hp-meta">{safety}</p>
          <Button
            variant="primary"
            disabled={busy}
            onClick={async () => {
              if (
                state.active ||
                (await send({
                  op: "workout",
                  move: "use-routine",
                  id: item.id,
                }))
              )
                open("active");
            }}
          >
            {state.active ? "Resume workout" : "Start workout"}
          </Button>
          {!state.active && (
            <ToWatch
              create={() =>
                strengthOffer(item, state.unit ?? DEFAULT_LOAD_UNIT)
              }
            />
          )}
          <Button disabled={busy} onClick={() => editRoutine(item, item.id)}>
            Edit routine
          </Button>
        </section>
        <SheetList
          open={open}
          unit={state.unit ?? DEFAULT_LOAD_UNIT}
          sheet={item}
        />
      </div>
    </>
  );
}

export function Generator({
  state,
  request,
  variant,
  configure,
  busy,
  open,
  back,
  send,
  editRoutine,
}: Tools & {
  request: Request;
  variant: number;
  configure: (choice: { request: Request; variant: number }) => void;
}) {
  const set = (request: Request) => configure({ request, variant: 0 });
  const alternative = another(request, variant);
  const patch = (changes: Partial<Request>) => {
    const next = { ...request, ...changes };
    if (next.focus && !focuses(next).includes(next.focus)) delete next.focus;
    set(next);
  };
  const sheet = suggest(request, variant);
  const available = trainingOptions(request.role);
  const moves = sheet?.lines.map((l) => movementFor(l.id));
  return (
    <>
      <Heading title="Build workout" back={back} busy={busy} />
      <div className="hp-columns">
        <section className="hp-stack">
          <div className="hp-fields ha-options">
            <Choice
              label="Position"
              options={["skater", "goalie"]}
              name={(v) => positionName(v as Position)}
              value={request.role}
              set={(v) => patch({ role: v as Position, equipment: "None" })}
            />
            <Choice
              label="Time limit"
              options={timeOptions.map(String)}
              value={String(request.minutes)}
              name={(v) => `${v} min`}
              set={(v) => patch({ minutes: Number(v) as Request["minutes"] })}
            />
            <Choice
              label="Location"
              options={available.place}
              value={request.place}
              set={(v) => patch({ place: v as Request["place"] })}
            />
            <Choice
              label="Equipment"
              options={[...available.equipment, "Any"]}
              name={(v) => (v === "Any" ? "All equipment" : equipmentLabel(v))}
              value={request.equipment}
              set={(equipment) => patch({ equipment })}
            />
            <Choice
              label="Max difficulty"
              options={available.level}
              value={levels[request.level]}
              set={(v) => patch({ level: levels.indexOf(v) as Rank })}
            />
            <Choice
              label="Max intensity"
              options={available.intensity}
              value={effortLabels[request.intensity]}
              set={(v) => patch({ intensity: effortLabels.indexOf(v) as Rank })}
            />
          </div>
          <Choice
            label="Focus"
            options={["Any focus", ...focuses(request)]}
            value={request.focus}
            set={(v) => patch({ focus: v === "Any focus" ? undefined : v })}
          />
          <Button
            disabled={alternative === undefined}
            onClick={() => {
              if (alternative !== undefined)
                configure({ request, variant: alternative });
            }}
          >
            <Shuffle aria-hidden size={18} />
            Another workout
          </Button>
        </section>
        {sheet && moves ? (
          <section className="hp-stack">
            <WorkoutSummary sheet={sheet} />
            <TrainingStats
              rating={peakRating(moves.map(exerciseRating))}
              detail
            />
            <div className="hp-actions">
              <Button
                variant="primary"
                disabled={busy}
                onClick={async () => {
                  if (
                    state.active ||
                    (await send({ op: "workout", move: "start-sheet", sheet }))
                  )
                    open("active");
                }}
              >
                {state.active ? "Resume workout" : "Start workout"}
              </Button>
              <Button disabled={busy} onClick={() => editRoutine(sheet)}>
                Customize
              </Button>
              {!state.active && (
                <ToWatch
                  create={() =>
                    strengthOffer(
                      sheet,
                      state.unit ?? DEFAULT_LOAD_UNIT,
                      sheet.name,
                    )
                  }
                />
              )}
            </div>
            <p className="hp-meta">{safety}</p>
            <SheetList
              sheet={sheet}
              unit={state.unit ?? DEFAULT_LOAD_UNIT}
              open={open}
            />
          </section>
        ) : (
          <Empty
            action={
              <Button onClick={() => set(defaultRequest)}>Reset options</Button>
            }
          >
            No workouts match.
          </Empty>
        )}
      </div>
    </>
  );
}
