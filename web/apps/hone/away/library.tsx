import { ChevronDown, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import {
  Button,
  ConfirmDialog,
  Empty,
  IconButton,
  ListRow,
  RowList,
  SearchField,
  SelectField,
  Toggle,
} from "../../../../packages/ui/src";
import type { Exercise } from "../../../../src/training/away/catalog";
import { workouts } from "../../../../src/training/away/presets";
import {
  equipmentLabel,
  routine,
  type StrengthState,
  selectExercises,
  type TrainingFilter,
  trainingOptions,
  workload,
} from "../../../../src/training/away/session";
import { plural, stamp } from "../../../team/format";
import { Figure } from "./figure";

type Open = (key: string) => void;
type Role = Exercise["role"];

export function ExerciseList({
  moves,
  open,
}: {
  moves: Exercise[];
  open: Open;
}) {
  return (
    <RowList label="Exercises" cells={{ lead: true, last: true }}>
      {moves.map((x) => (
        <ListRow
          key={x.id}
          lead={<Figure id={x.id} time={50} />}
          name={x.title}
          meta={`${workload(x)} · ${equipmentLabel(x.equipment)}`}
          open={<button type="button" onClick={() => open(x.id)} />}
        />
      ))}
    </RowList>
  );
}

export function Workouts({ role, open }: { role: Role; open: Open }) {
  return (
    <RowList label="Workouts" cells={{ lead: true, last: true }}>
      {workouts
        .filter((w) => w.role === role)
        .map((w) => {
          const plan = routine(w.id);
          if (!plan) return null;
          return (
            <ListRow
              key={w.id}
              lead={
                <span className="ha-minutes">
                  <strong>{w.minutes}</strong> min
                </span>
              }
              name={w.title}
              meta={plan.requirements}
              open={<button type="button" onClick={() => open(w.id)} />}
            />
          );
        })}
    </RowList>
  );
}

export type Filters = Omit<TrainingFilter, "role" | "saved"> & {
  saved?: boolean;
  expanded?: boolean;
};
const fields = [
  ["place", "Location", "Anywhere"],
  ["equipment", "Equipment", "Any equipment"],
  ["muscle", "Muscle", "All muscles"],
  ["level", "Difficulty", "All levels"],
] as const;

export function Exercises({
  role,
  state,
  filters: f,
  change,
  open,
}: {
  role: Role;
  state: StrengthState;
  filters: Filters;
  change: (next: Filters) => void;
  open: Open;
}) {
  const id = useId();
  const options = trainingOptions(role);
  const results = selectExercises({
    ...f,
    role,
    saved: f.saved ? state.saved : undefined,
  });
  const count = fields.filter(([key]) => f[key]).length;
  function update(next: Filters) {
    change({ ...f, ...next });
  }
  return (
    <div className="hp-stack">
      <search className="ha-search" aria-label="Exercise filters">
        <SearchField
          label="Search exercises"
          hideLabel
          placeholder="Search exercises"
          autoCapitalize="none"
          autoCorrect="off"
          value={f.query ?? ""}
          onChange={(e) => update({ query: e.currentTarget.value })}
        />
        <Toggle
          pressed={!!f.saved}
          onPressedChange={(saved) => update({ saved })}
        >
          Saved
        </Toggle>
        <Button
          aria-controls={id}
          aria-expanded={!!f.expanded}
          onClick={() => update({ expanded: !f.expanded })}
        >
          Filters{count > 0 && ` · ${count}`}
          <ChevronDown size={16} aria-hidden />
        </Button>
        <div id={id} hidden={!f.expanded} className="hp-fields">
          {fields.map(([key, label, any]) => (
            <SelectField
              key={key}
              label={label}
              value={f[key] || "all"}
              options={[
                { value: "all", label: any },
                ...options[key].map((value) => ({
                  value,
                  label: equipmentLabel(value),
                })),
              ]}
              onValueChange={(value) =>
                update({ [key]: value === "all" ? undefined : value })
              }
            />
          ))}
        </div>
      </search>
      <div className="hp-line">
        <h2 aria-live="polite">{plural(results.length, "exercise")}</h2>
        {!!(count || f.query || f.saved) && (
          <Button
            variant="quiet"
            onClick={() => change({ expanded: f.expanded })}
          >
            Clear filters
          </Button>
        )}
      </div>
      {results.length ? (
        <ExerciseList moves={results} open={open} />
      ) : (
        <Empty>
          {f.saved && !state.saved.length
            ? "No saved exercises."
            : "No exercises match."}
        </Empty>
      )}
    </div>
  );
}

type Logged = StrengthState["log"][number];
export function Log({
  state,
  busy,
  forget,
  open,
  browse,
}: {
  state: StrengthState;
  busy: boolean;
  forget: (id: string) => Promise<boolean>;
  open: Open;
  browse: () => void;
}) {
  const [target, ask] = useState<Logged>();
  if (!state.log.length)
    return (
      <Empty action={<Button onClick={browse}>Choose a workout</Button>}>
        No workouts logged.
      </Empty>
    );
  return (
    <>
      <RowList label="Workout log" cells={{ last: true }}>
        {state.log.map((item) => {
          const plan = routine(item.key);
          if (!plan) return null;
          return (
            <ListRow
              key={item.id}
              name={plan.title}
              meta={`${stamp(item.at)} · ${plural(plan.sets.length, "set")}`}
              open={<button type="button" onClick={() => open(plan.key)} />}
              menu={
                <IconButton
                  variant="quiet"
                  label={`Remove ${plan.title} from log`}
                  disabled={busy}
                  onClick={() => ask(item)}
                >
                  <Trash2 size={18} aria-hidden />
                </IconButton>
              }
            />
          );
        })}
      </RowList>
      {target && (
        <ConfirmDialog
          title="Remove workout from log?"
          confirm="Remove"
          tone="danger"
          onClose={() => ask(undefined)}
          onConfirm={async () => {
            if (await forget(target.id)) ask(undefined);
          }}
        >
          <p>
            {routine(target.key)?.title} · {stamp(target.at)}
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}
