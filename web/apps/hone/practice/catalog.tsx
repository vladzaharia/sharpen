import { ClipboardList, SlidersHorizontal } from "lucide-react";
import { type ReactNode, useId } from "react";
import {
  Button,
  Empty,
  ListRow,
  RowList,
  SearchField,
  SelectField,
} from "../../../../packages/ui/src";
import { TRAINING_TITLES } from "../../../../src/copy";
import {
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
import { ToggleGroup, TrainingStats } from "../lesson";
import { Heading } from "./drill";
import styles from "./library.css?url";

export function LibraryStyles() {
  return styles ? (
    <link rel="stylesheet" href={styles} precedence="hone-library" />
  ) : null;
}

const tabs = ["sessions", "skills", "library", "log"] as const;
export type TrainingPage = (typeof tabs)[number];
export type Surface = keyof typeof TRAINING_TITLES;

export function TrainingHeader({
  surface,
  tab,
  browse,
  back,
  busy,
  plan,
  count,
  viewPlan,
}: {
  surface: Surface;
  tab: TrainingPage;
  browse: (tab: TrainingPage) => void;
  back: () => void;
  busy: boolean;
  plan: string;
  count: number;
  viewPlan: () => void;
}) {
  const ice = surface === "onice";
  return (
    <>
      <LibraryStyles />
      <Heading title={TRAINING_TITLES[surface]} back={back} busy={busy}>
        <div className="hp-training-nav">
          <ToggleGroup
            label={TRAINING_TITLES[surface]}
            labels={[
              ice ? "Sessions" : "Workouts",
              "Skills",
              ice ? "Drills" : "Exercises",
              "Log",
            ]}
            active={tabs.indexOf(tab)}
            set={(i) => {
              const next = tabs[i];
              if (next && next !== tab && !busy) browse(next);
            }}
          />
        </div>
        <Button
          className="hp-open-plan"
          aria-label={
            count
              ? `${plan} · ${plural(count, ice ? "drill" : "exercise")}`
              : plan
          }
          onClick={viewPlan}
          disabled={busy}
        >
          <ClipboardList size={18} aria-hidden />
          <span>{plan}</span>{" "}
          {count > 0 && <span className="hp-plan-count">{count}</span>}
        </Button>
      </Heading>
    </>
  );
}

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

export function RatingFilters({
  filters,
  patch,
  lengths: available,
}: {
  filters: Selection;
  patch: (value: Partial<Selection>) => void;
  lengths?: readonly string[];
}) {
  return (
    <>
      <Choice
        label="Difficulty"
        value={filters.level}
        options={levels}
        set={(v) => patch({ level: v === levels[0] ? undefined : v })}
      />
      <Choice
        label="Intensity"
        value={filters.intensity}
        options={effortLabels}
        set={(v) => patch({ intensity: v === effortLabels[0] ? undefined : v })}
      />
      {available && (
        <Choice
          label="Length"
          value={filters.duration}
          options={available}
          set={(v) => patch({ duration: v === lengths[0] ? undefined : v })}
        />
      )}
    </>
  );
}

export function PositionFilter({
  role,
  set,
}: {
  role?: Position;
  set: (role?: Position) => void;
}) {
  return (
    <ToggleGroup
      label="Position"
      labels={["All", "Skater", "Goalie"]}
      active={role === "skater" ? 1 : role === "goalie" ? 2 : 0}
      set={(i) => set(i === 1 ? "skater" : i === 2 ? "goalie" : undefined)}
    />
  );
}

type Item = "exercise" | "drill" | "workout" | "session" | "skill";
const sortingWithoutTime = sortOptions.filter((o) => o !== "Shortest");

export function Catalog({
  item,
  total,
  query,
  setQuery,
  filters,
  narrow,
  expanded,
  toggle,
  quick,
  sort,
  setSort,
  clear,
  children,
  empty,
  actions,
}: {
  item: Item;
  total: number;
  query?: string;
  setQuery: (value: string) => void;
  filters?: ReactNode;
  narrow?: number;
  expanded?: boolean;
  toggle?: () => void;
  quick?: ReactNode;
  sort?: string;
  setSort?: (value: string) => void;
  clear?: (() => void) | false;
  children: ReactNode;
  empty?: ReactNode;
  actions?: ReactNode;
}) {
  const id = useId();
  const title = item[0]?.toUpperCase() + item.slice(1);
  const sorts = item === "exercise" ? sortingWithoutTime : sortOptions;
  return (
    <div className="hp-catalog">
      <LibraryStyles />
      <search aria-label={`${title} filters`}>
        <div className="hp-searchline">
          <SearchField
            label={`Search ${item}s`}
            hideLabel
            placeholder={`Search ${item}s`}
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            value={query ?? ""}
            onChange={(e) => setQuery(e.currentTarget.value)}
          />
          {filters && (
            <Button
              className="hp-filter-button"
              aria-expanded={!!expanded}
              aria-controls={id}
              onClick={toggle}
            >
              <SlidersHorizontal size={16} aria-hidden /> Filters
              {!!narrow && ` · ${narrow}`}
            </Button>
          )}
        </div>
        {filters ? (
          <div className="hp-refine" id={id} data-open={expanded || undefined}>
            {quick}
            <div className="hp-facets">{filters}</div>
          </div>
        ) : (
          quick
        )}
        {actions}
      </search>
      <section className="hp-results">
        <div className="hp-line">
          <h2 aria-live="polite">{plural(total, item)}</h2>
          {clear && (
            <Button variant="quiet" aria-label="Clear filters" onClick={clear}>
              Clear<span> filters</span>
            </Button>
          )}
          {setSort && (
            <Choice
              label="Sort by"
              hidden
              options={sorts}
              value={sort}
              set={setSort}
            />
          )}
        </div>
        {total ? children : <Empty>{empty ?? `No ${item}s match.`}</Empty>}
      </section>
    </div>
  );
}

type BaseRow = {
  id: string;
  title: string;
  role: Position;
  preview: ReactNode;
  meta: ReactNode;
  choose: () => void;
};
export type RatedRow = BaseRow & {
  rating: Rating;
  minutes?: number;
  menu?: ReactNode;
};

export function TrainingList({
  label,
  rows,
  ordered,
}: {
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
          className="hp-rated"
          name={r.title}
          lead={r.preview}
          meta={
            <>
              <span className="hp-drill-meta">
                <span className="hp-position">{positionName(r.role)}</span>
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

export function SkillLibrary({
  rows,
  filters,
  change,
  actions,
}: {
  rows: BaseRow[];
  filters: Selection;
  change: (value: Selection) => void;
  actions?: ReactNode;
}) {
  const { query, role } = filters;
  const results = rows.filter(
    (r) =>
      (!role || r.role === role) &&
      matchesWords(query ?? "", [
        r.title,
        r.role,
        typeof r.meta === "string" ? r.meta : "",
      ]),
  );
  return (
    <Catalog
      item="skill"
      total={results.length}
      query={query}
      setQuery={(query) => change({ ...filters, query })}
      quick={
        <PositionFilter
          role={role}
          set={(role) => change({ ...filters, role })}
        />
      }
      actions={actions}
      clear={!!(query || role) && (() => change({}))}
    >
      <RowList
        label="Skills library"
        className="hp-skills hone-picks"
        cells={{ lead: true, last: true }}
      >
        {results.map((r) => (
          <ListRow
            key={r.id}
            name={r.title}
            lead={r.preview}
            meta={
              <span className="hp-drill-meta">
                <span className="hp-position">{positionName(r.role)}</span>
                <span>{r.meta}</span>
              </span>
            }
            open={<button type="button" onClick={r.choose} />}
          />
        ))}
      </RowList>
    </Catalog>
  );
}

export function fitsTraining(row: RatedRow, f: Selection) {
  return (
    (!f.role || f.role === row.role) &&
    matchesRating(row.rating, f.level, f.intensity) &&
    (row.minutes === undefined || fitsTime(row.minutes, f.duration))
  );
}
