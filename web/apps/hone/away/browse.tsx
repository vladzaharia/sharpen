import { Button, Toggle } from "../../../../packages/ui/src";
import type { Exercise } from "../../../../src/training/away/catalog";
import { workouts } from "../../../../src/training/away/presets";
import {
  equipmentLabel,
  exerciseRating,
  matchesWorkout,
  planLimit,
  routine,
  type StrengthState,
  selectExercises,
  type TrainingFilter,
  trainingOptions,
  workload,
} from "../../../../src/training/away/session";
import { awaySkills } from "../../../../src/training/away/skills";
import { compareTraining } from "../../../../src/training/platform";
import { plural } from "../../../team/format";
import {
  Catalog,
  Choice,
  fitsTime,
  lengths,
  PositionFilter,
  type RatedRow,
  RatingFilters,
  type Selection,
  SkillLibrary,
  TrainingList,
} from "../practice/catalog";
import { Figure } from "./figure";

type Open = (key: string) => void;
export type Filters = Selection &
  Omit<TrainingFilter, "saved"> & { collection?: "Saved" | "In plan" };
type Browse = { open: Open; filters: Filters; change: (f: Filters) => void };
const times = lengths.filter((v) =>
  workouts.some((w) => fitsTime(w.minutes, v)),
);
const optional = [
  ["place", "Location", "Anywhere"],
  ["equipment", "Equipment", "Any equipment"],
  ["muscle", "Muscle", "All muscles"],
] as const;
const options = trainingOptions();

export function Workouts({ filters: f, change, open }: Browse) {
  const patch = (next: Filters) => change({ ...f, ...next });
  const rows = workouts
    .flatMap<RatedRow>((w) => {
      const plan = routine(w.id);
      const first = plan?.moves[0];
      if (
        !plan ||
        !first ||
        !matchesWorkout(plan, f) ||
        !fitsTime(w.minutes, f.duration)
      )
        return [];
      const row: RatedRow = {
        id: w.id,
        title: w.title,
        role: w.role,
        rating: plan.rating,
        minutes: w.minutes,
        preview: <Figure id={first.id} time={50} />,
        meta: `${plural(plan.moves.length, "exercise")} · ${plan.gear}`,
        choose: () => open(w.id),
      };
      return [row];
    })
    .sort(
      (a, b) =>
        compareTraining(a, b, f.sort, f.query) ||
        (!f.sort || f.sort === "Best match"
          ? compareTraining(a, b, "Easiest") ||
            a.rating.intensity - b.rating.intensity ||
            compareTraining(a, b, "Shortest")
          : 0),
    );
  const count = [f.duration, f.equipment, f.place, f.intensity, f.level].filter(
    Boolean,
  ).length;
  return (
    <Catalog
      item="workout"
      total={rows.length}
      query={f.query}
      setQuery={(query) => patch({ query })}
      sort={f.sort}
      setSort={(sort) => patch({ sort })}
      quick={<PositionFilter role={f.role} set={(role) => patch({ role })} />}
      expanded={f.expanded}
      narrow={count + Number(!!f.role) + Number(!!f.collection)}
      toggle={() => patch({ expanded: !f.expanded })}
      clear={
        !!(f.query || f.role || count) &&
        (() => change({ sort: f.sort, expanded: f.expanded }))
      }
      filters={
        <>
          <RatingFilters filters={f} patch={patch} lengths={times} />
          {optional.slice(0, 2).map(([key, label, all]) => (
            <Choice
              key={key}
              label={label}
              value={f[key]}
              options={[all, ...options[key]]}
              name={equipmentLabel}
              set={(value) =>
                patch({ [key]: value === all ? undefined : value })
              }
            />
          ))}
        </>
      }
    >
      <TrainingList label="Workouts" rows={rows} />
    </Catalog>
  );
}

function row(x: Exercise, open: Open): RatedRow {
  return {
    id: x.id,
    title: x.title,
    role: x.role,
    rating: exerciseRating(x),
    preview: <Figure id={x.id} time={50} />,
    meta: `${workload(x)} · ${equipmentLabel(x.equipment)}`,
    choose: () => open(x.id),
  };
}

export function Exercises({
  filters: f,
  change,
  open,
  state,
  busy,
  toggle,
}: Browse & {
  state: StrengthState;
  busy: boolean;
  toggle: (x: Exercise) => void;
}) {
  const patch = (next: Filters) => change({ ...f, ...next });
  const { collection } = f;
  const list = selectExercises({
    ...f,
    saved:
      collection === "Saved"
        ? state.saved
        : collection === "In plan"
          ? (state.plan ?? [])
          : undefined,
  });
  const count = [f.place, f.equipment, f.muscle, f.level, f.intensity].filter(
    Boolean,
  ).length;
  const rows = list
    .map((x) => {
      const included = state.plan?.includes(x.id);
      const full = !included && (state.plan?.length ?? 0) >= planLimit;
      return {
        ...row(x, open),
        menu: (
          <Button
            variant="quiet"
            disabled={busy || full}
            aria-pressed={!!included}
            aria-label={`${included ? "Remove from plan" : "Add to plan"} · ${x.title}`}
            onClick={() => toggle(x)}
          >
            {included ? "Remove" : "Add"}
          </Button>
        ),
      };
    })
    .sort((a, b) => compareTraining(a, b, f.sort, f.query));
  return (
    <Catalog
      item="exercise"
      total={list.length}
      query={f.query}
      setQuery={(query) => patch({ query })}
      sort={f.sort}
      setSort={(sort) => patch({ sort })}
      expanded={f.expanded}
      narrow={count + Number(!!f.role) + Number(!!f.collection)}
      toggle={() => patch({ expanded: !f.expanded })}
      clear={
        !!(f.query || f.role || count || collection) &&
        (() => change({ expanded: f.expanded, sort: f.sort }))
      }
      quick={
        <>
          <PositionFilter role={f.role} set={(role) => patch({ role })} />
          <div className="hp-quick">
            {(["Saved", "In plan"] as const).map((name) => (
              <Toggle
                key={name}
                pressed={collection === name}
                onPressedChange={(on) =>
                  patch({ collection: on ? name : undefined })
                }
              >
                {name}
              </Toggle>
            ))}
          </div>
        </>
      }
      filters={
        <>
          <RatingFilters filters={f} patch={patch} />
          {optional.map(([key, label, all]) => (
            <Choice
              key={key}
              label={label}
              value={f[key]}
              options={[all, ...options[key]]}
              name={equipmentLabel}
              set={(value) =>
                patch({ [key]: value === all ? undefined : value })
              }
            />
          ))}
        </>
      }
      empty={
        collection === "Saved" && !state.saved.length
          ? "No saved exercises."
          : collection === "In plan" && !state.plan?.length
            ? "No exercises in your plan."
            : undefined
      }
    >
      <TrainingList label="Exercises" rows={rows} />
    </Catalog>
  );
}

export function AwaySkills({ filters, change, open }: Browse) {
  return (
    <SkillLibrary
      rows={awaySkills.flatMap((skill) => {
        const first = skill.moves[0];
        if (!first) return [];
        const plan = routine(skill.workout);
        return [
          {
            id: skill.id,
            title: skill.title,
            role: skill.role,
            preview: <Figure id={first.id} time={50} />,
            meta: [plural(skill.moves.length, "exercise"), plan?.title]
              .filter(Boolean)
              .join(" · "),
            choose: () => open(`skill-${skill.id}`),
          },
        ];
      })}
      filters={filters}
      change={change}
    />
  );
}
