import type { ReactNode } from "react";
import { trainingOptions } from "../../../../src/training/away/session";
import type { Position } from "../../../../src/training/platform";
import { plural } from "../../../team/format";
import { FilterTask, type Pick } from "../find";
import { type Filters, HARD, LONGEST, MUSCLES, TENSE } from "./model";

/** The orders of a list off the ice. A skill has no length of its own. */
export const sortsOf = (kind: "workouts" | "skills" | "exercises") => [
  "Easiest",
  ...(kind === "exercises" ? [] : ["Shortest"]),
  "Most intense",
  "A–Z",
];

export const used = (f: Filters, role?: Position) =>
  [
    f.role !== role,
    f.level,
    f.intensity,
    f.place,
    f.equipment,
    f.muscle,
  ].filter(Boolean).length;

export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="hone-workouts__field">
      <b>{label}</b>
      {children}
    </div>
  );
}

const named = (values: readonly string[], names: readonly string[]) =>
  values.map((value, n) => ({ value, label: names[n + 1] ?? value }));

export function FiltersTask({
  filters,
  filter,
  role,
  kind,
  count,
  close,
}: {
  filters: Filters;
  filter: (next: Filters) => void;
  role?: Position;
  kind: "workouts" | "skills" | "exercises";
  count: (filters: Filters) => number;
  close: () => void;
}) {
  const all = trainingOptions(filters.role);
  const set = (patch: Filters) => filter({ ...filters, ...patch });
  const anyOf = { value: "", label: "Any" };
  const pick = (
    label: string,
    key: "level" | "intensity" | "place" | "equipment" | "muscle",
    options: Pick["options"],
  ): Pick => ({
    label,
    value: filters[key],
    set: (value) => set({ [key]: value }),
    options: [anyOf, ...options],
  });
  const picks: Pick[] = [
    {
      label: "Position",
      value: filters.role,
      set: (value) => set({ role: value as Position }),
      options: [
        anyOf,
        { value: "skater", label: "Skater" },
        { value: "goalie", label: "Goalie" },
      ],
    },
    pick("Difficulty", "level", named(all.level, HARD)),
    pick("Intensity", "intensity", named(all.intensity, TENSE)),
    ...(kind === "skills" ? [] : [pick("Location", "place", ["Home", "Gym"])]),
    ...(kind === "skills"
      ? []
      : [
          pick(
            "Equipment",
            "equipment",
            all.equipment
              .filter((e) => e !== "All equipment")
              .map((value) => ({
                value,
                label: value === "None" ? "No equipment" : value,
              })),
          ),
        ]),
    ...(kind === "exercises" ? [pick("Muscle", "muscle", MUSCLES)] : []),
  ];
  const total = count(filters);
  return (
    <FilterTask
      paint="plus"
      {...{ total, picks }}
      count={plural(total, kind.slice(0, -1))}
      narrowed={used(filters, role) > 0}
      clear={() =>
        filter({
          role,
          max: LONGEST,
          sort: filters.sort,
          query: filters.query,
        })
      }
      onClose={close}
    />
  );
}
