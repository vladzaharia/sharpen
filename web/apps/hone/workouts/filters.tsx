import { type ReactNode, useState } from "react";
import { Button, SelectField } from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import { trainingOptions } from "../../../../src/training/away/session";
import type { Position } from "../../../../src/training/platform";
import { Task } from "../../../shell/side";
import { type Filters, HARD, LONGEST, MUSCLES, TENSE } from "./model";

export const used = (f: Filters, role?: Position) =>
  [
    f.sort && f.sort !== "Easiest",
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
const options = (...values: string[]) =>
  values.map((value) => ({ value, label: value }));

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
  const [now, setNow] = useState(filters);
  const set = (patch: Filters) => setNow({ ...now, ...patch });
  const all = trainingOptions(now.role);
  const kit = all.equipment.filter((e) => e !== "All equipment");
  const n = count(now);
  return (
    <Task
      title="Filters"
      paint="plus"
      onClose={close}
      footer={
        <>
          <Button
            variant="primary"
            size="big"
            wide
            disabled={!n}
            onClick={() => {
              filter(now);
              close();
            }}
          >
            {`Show ${n} ${n === 1 ? kind.slice(0, -1) : kind}`}
          </Button>
          <Button
            wide
            onClick={() =>
              setNow({ role, query: now.query, max: LONGEST, sort: "Easiest" })
            }
          >
            Clear filters
          </Button>
        </>
      }
    >
      <div className="hone-workouts hone-workouts__form">
        <Field label="Sort by">
          <Slab
            label="Sort by"
            options={options(
              "Easiest",
              ...(kind === "exercises" ? [] : ["Shortest"]),
              "Most intense",
              "A–Z",
            )}
            value={now.sort ?? "Easiest"}
            onChange={(sort) => set({ sort })}
          />
        </Field>
        <Field label="Position">
          <Slab
            label="Position"
            options={[
              { value: "", label: "All" },
              { value: "skater", label: "Skater" },
              { value: "goalie", label: "Goalie" },
            ]}
            value={now.role ?? ""}
            onChange={(v) => set({ role: (v || undefined) as Position })}
          />
        </Field>
        <Field label="Difficulty">
          <Slab
            label="Difficulty"
            options={[
              { value: "", label: "All" },
              ...[1, 2, 3].map((i) => ({
                value: all.level[i - 1] ?? "",
                label: HARD[i] ?? "",
              })),
            ]}
            value={now.level ?? ""}
            onChange={(v) => set({ level: v || undefined })}
          />
        </Field>
        <Field label="Intensity">
          <Slab
            label="Intensity"
            options={[
              { value: "", label: "All" },
              ...[1, 2, 3].map((i) => ({
                value: all.intensity[i - 1] ?? "",
                label: TENSE[i] ?? "",
              })),
            ]}
            value={now.intensity ?? ""}
            onChange={(v) => set({ intensity: v || undefined })}
          />
        </Field>
        {kind !== "skills" && (
          <>
            <Field label="Location">
              <Slab
                label="Location"
                options={[
                  { value: "", label: "Anywhere" },
                  ...options("Home", "Gym"),
                ]}
                value={now.place ?? ""}
                onChange={(v) => set({ place: v || undefined })}
              />
            </Field>
            <SelectField
              label="Equipment"
              value={now.equipment ?? "Any equipment"}
              options={[
                { value: "Any equipment", label: "Any equipment" },
                ...kit.map((value) => ({
                  value,
                  label: value === "None" ? "No equipment" : value,
                })),
              ]}
              onValueChange={(v) =>
                set({ equipment: v === "Any equipment" ? undefined : v })
              }
            />
          </>
        )}
        {kind === "exercises" && (
          <SelectField
            label="Muscle"
            value={now.muscle ?? "All muscles"}
            options={options("All muscles", ...MUSCLES)}
            onValueChange={(v) =>
              set({ muscle: v === "All muscles" ? undefined : v })
            }
          />
        )}
      </div>
    </Task>
  );
}
