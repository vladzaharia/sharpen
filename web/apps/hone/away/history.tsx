import { useState } from "react";
import {
  Button,
  Chart,
  ListRow,
  Metric,
  RowList,
} from "../../../../packages/ui/src";
import type { Exercise } from "../../../../src/training/away/catalog";
import type { StrengthState } from "../../../../src/training/away/session";
import {
  DEFAULT_LOAD_UNIT,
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
  const unit = state.unit ?? DEFAULT_LOAD_UNIT;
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
        <Chart
          label={`${x.title} · ${label}`}
          category="Workout"
          labels={samples.map((h) => stamp(h.item.at, Date.now() / 1000))}
          series={[{ kind: "bar", label, values }]}
        />
      )}
      <RowList label="Previous sets">
        {history.map(({ item, line }) => (
          <ListRow
            key={item.id}
            item={item.id}
            name={stamp(item.at, Date.now() / 1000)}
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
