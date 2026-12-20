import { useState } from "react";
import {
  Button,
  Chart,
  ListRow,
  Metric,
  RowList,
} from "../../../../packages/ui/src";
import charts from "../../../../packages/ui/src/charts.css?url";
import type { Exercise } from "../../../../src/training/away/catalog";
import type { StrengthState } from "../../../../src/training/away/session";
import {
  doseText,
  elapsedSeconds,
  measure,
  milestones,
  movementFor,
  type Workout,
  type WorkoutLog,
  weightText,
  workoutTotals,
} from "../../../../src/training/away/workout";
import { stamp } from "../../../team/format";
import { SaveWorkout } from "../health";
import { Choice } from "../practice/catalog";
import { Heading } from "../practice/drill";
import { PlannerStyles } from "../practice/planner";
import { SheetList } from "./routines";
import { clock, type Tools } from "./tools";

export function ProgressHistory({
  state,
  x,
  open,
}: {
  state: StrengthState;
  x: Exercise;
  open: Tools["open"];
}) {
  const unit = state.unit ?? "kg";
  const history = state.log.flatMap((item) => {
    const line = item.sheet?.lines.find((l) => l.id === x.id);
    if (!line) return [];
    const totals = workoutTotals({ name: x.title, lines: [line] });
    return [
      {
        item,
        line,
        ...totals,
        load: Math.max(...line.sets.map((s) => s.grams ?? 0)),
      },
    ];
  });
  const { timed } = measure(x);
  const [chosen, choose] = useState("");
  if (!history.length) return null;
  const options = [
    timed ? "Seconds" : "Reps",
    "Sets",
    ...(history.some((i) => i.load) ? ["Top load"] : []),
    ...(history.some((i) => i.volume) ? ["Volume"] : []),
  ];
  const metric = options.includes(chosen) ? chosen : (options[0] ?? "Sets");
  const label =
    metric === "Top load" || metric === "Volume"
      ? `${metric} (${unit})`
      : metric;
  const samples = history.slice().reverse();
  const values = samples.map((h) => {
    switch (metric) {
      case "Top load":
        return Number(weightText(h.load, unit));
      case "Volume":
        return Number(weightText(h.volume, unit));
      case "Seconds":
        return h.seconds;
      case "Reps":
        return h.reps;
      default:
        return h.sets;
    }
  });
  return (
    <section className="hp-stack">
      <div className="hp-line">
        <h2>History</h2>
        {history.length > 1 && (
          <Choice
            label="Measure"
            hidden
            options={options}
            set={choose}
            value={metric}
          />
        )}
      </div>
      {history.length > 1 && (
        <>
          <link rel="stylesheet" href={charts} precedence="hone-charts" />
          <Chart
            label={`${x.title} · ${label}`}
            category="Workout"
            labels={samples.map((h) => stamp(h.item.at))}
            series={[{ kind: "bar", label, values }]}
          />
        </>
      )}
      <RowList label="Previous sets">
        {history.map(({ item, line }) => (
          <ListRow
            key={item.id}
            name={stamp(item.at)}
            meta={line.sets.map((s) => doseText(x, s, unit)).join(" · ")}
            open={
              <button type="button" onClick={() => open(`log-${item.id}`)} />
            }
          />
        ))}
      </RowList>
    </section>
  );
}

export function LoggedWorkout({
  state,
  archived,
  item,
  sheet,
  busy,
  open,
  back,
  send,
  editRoutine,
}: Tools & { item: WorkoutLog; sheet: Workout; archived?: boolean }) {
  const duration = elapsedSeconds(item, item.at);
  const unit = state.unit ?? item.unit ?? "kg";
  const totals = workoutTotals(sheet);
  const records = archived
    ? []
    : milestones(item, state.log.slice(state.log.indexOf(item) + 1));
  return (
    <>
      <Heading title={sheet.name} busy={busy} back={back} />
      <PlannerStyles />
      <div className="hp-columns">
        <section className="hp-stack">
          <h2>{stamp(item.at)}</h2>
          <div className="hp-totals ha-outcome">
            {duration !== undefined && (
              <Metric label="Duration" value={duration} formatValue={clock} />
            )}
            <Metric
              label={totals.sets === 1 ? "Set" : "Sets"}
              value={totals.sets}
            />
            {item.sheet && totals.volume > 0 ? (
              <Metric
                label={`Volume (${unit})`}
                value={Number(weightText(totals.volume, unit))}
              />
            ) : item.sheet && totals.reps ? (
              <Metric label="Reps" value={totals.reps} />
            ) : item.sheet && totals.seconds ? (
              <Metric
                label="Hold time"
                value={totals.seconds}
                formatValue={clock}
              />
            ) : null}
          </div>
          {sheet.note && <p>{sheet.note}</p>}
          {!archived && (
            <>
              <div className="hp-actions">
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={async () => {
                    if (
                      state.active ||
                      (await send({
                        op: "workout",
                        move: "repeat",
                        id: item.id,
                      }))
                    )
                      open("active");
                  }}
                >
                  {state.active ? "Resume workout" : "Repeat workout"}
                </Button>
                <Button disabled={busy} onClick={() => editRoutine(sheet)}>
                  Save as routine
                </Button>
              </div>
              <SaveWorkout kind="strength" entry={item} />
            </>
          )}
          {records.length > 0 && (
            <>
              <h2>Personal bests</h2>
              <RowList label="Personal bests">
                {records.map(({ id, kind, value }) => {
                  const x = movementFor(id);
                  return (
                    <ListRow
                      key={id}
                      name={x.title}
                      meta={
                        kind === "Load"
                          ? `${weightText(value, unit)} ${unit}`
                          : doseText(x, { value }, unit)
                      }
                      open={<button type="button" onClick={() => open(id)} />}
                    />
                  );
                })}
              </RowList>
            </>
          )}
        </section>
        <SheetList open={open} sheet={sheet} unit={unit} logged />
      </div>
    </>
  );
}
