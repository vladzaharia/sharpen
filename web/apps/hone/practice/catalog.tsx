import { SlidersHorizontal } from "lucide-react";
import { type ReactNode, useId } from "react";
import {
  Button,
  Empty,
  ListRow,
  RowList,
  SearchField,
  SelectField,
} from "../../../../packages/ui/src";
import type { TRAINING_TITLES } from "../../../../src/copy";
import {
  compareTraining,
  effortLabels,
  levels,
  matchesRating,
  matchesWords,
  type Position,
  positionName,
  type Rating,
  sortOptions,
} from "../../../../src/training/platform";
import { plural } from "../../../team/format";
import { TrainingStats } from "../lesson";
import styles from "./library.css?url";

export function LibraryStyles() {
  return styles ? (
    <link rel="stylesheet" href={styles} precedence="hone-library" />
  ) : null;
}

export type TrainingPage = "sessions" | "skills" | "library" | "log";
export type Surface = keyof typeof TRAINING_TITLES;

export type Selection = {
  query?: string;
  expanded?: boolean;
  sort?: string;
  role?: Position;
  level?: string;
  intensity?: string;
  duration?: string;
};

export const lengths = [
  "Any length",
  "Up to 10 min",
  "11–15 min",
  "16–20 min",
  "Over 20 min",
] as const;
export function fitsTime(minutes: number, filter?: string) {
  switch (filter) {
    case lengths[1]:
      return minutes <= 10;
    case lengths[2]:
      return minutes > 10 && minutes <= 15;
    case lengths[3]:
      return minutes > 15 && minutes <= 20;
    case lengths[4]:
      return minutes > 20;
    default:
      return true;
  }
}

export function Choice({
  label,
  options,
  value,
  set,
  hidden,
  name,
}: {
  label: string;
  options: readonly string[];
  value?: string;
  set: (value: string) => void;
  hidden?: boolean;
  name?: (value: string) => string;
}) {
  return (
    <SelectField
      label={label}
      hideLabel={hidden}
      value={value ?? options[0] ?? ""}
      options={options.map((value) => ({
        value,
        label: name?.(value) ?? value,
      }))}
      onValueChange={set}
    />
  );
}

type Item = "exercise" | "drill" | "workout" | "session" | "skill";
const sortingWithoutTime = sortOptions.filter((o) => o !== "Shortest");

type BaseRow = {
  id: string;
  title: string;
  role: Position;
  preview: ReactNode;
  meta: ReactNode;
  choose: () => void;
};
export type RatedRow = BaseRow & {
  audience?: string;
  rating: Rating;
  minutes?: number;
  menu?: ReactNode;
};

export function TrainingList({
  label,
  rows,
  ordered,
  singleRole,
}: {
  singleRole?: boolean;
  label: string;
  rows: RatedRow[];
  ordered?: boolean;
}) {
  return (
    <RowList
      label={label}
      ordered={ordered}
      className="hp-drills hp-training-rows"
      cells={{ lead: true, last: true }}
    >
      {rows.map((r) => (
        <ListRow
          key={r.id}
          item={r.id}
          className="hp-rated"
          name={r.title}
          lead={r.preview}
          meta={
            <>
              <span className="hp-drill-meta">
                {!singleRole && (
                  <span className="hp-position">
                    {r.audience ?? positionName(r.role)}
                  </span>
                )}
                {r.minutes !== undefined && (
                  <strong className="hp-minutes">{r.minutes} min</strong>
                )}
                <span>{r.meta}</span>
              </span>
              <TrainingStats rating={r.rating} />
            </>
          }
          menu={r.menu}
          open={<button type="button" onClick={r.choose} />}
        />
      ))}
    </RowList>
  );
}

export function fitsTraining(
  row: Pick<RatedRow, "role" | "rating" | "minutes">,
  f: Selection,
) {
  return (
    (!f.role || f.role === row.role) &&
    matchesRating(row.rating, f.level, f.intensity) &&
    (row.minutes === undefined || fitsTime(row.minutes, f.duration))
  );
}
