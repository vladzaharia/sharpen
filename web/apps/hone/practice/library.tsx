import { ChevronDown } from "lucide-react";
import { type ReactNode, useId } from "react";
import {
  Button,
  Empty,
  ListRow,
  RowList,
  SearchField,
  SelectField,
  Toggle,
} from "../../../../packages/ui/src";
import {
  type Activity,
  appearsFor,
  byBasics,
  categories,
  drills,
  effortLabels,
  levels,
  matchesClass,
  needsLane,
  netReq,
  previewDrill,
  ratingFor,
  searchRank,
  smallArea,
} from "../../../../src/training/practice";
import { goaliePace } from "../../../../src/training/summary";
import { plural } from "../../../team/format";
import { DrillStats } from "../lesson";
import { DrillPreview } from "../lesson/preview";
import styles from "./library.css?url";
import type { Draft, DrillChoice, PlanActions } from "./session";

const sizes = ["Any size", "Solo", "Pair", "Trio"] satisfies [
  string,
  ...string[],
];
const roles = ["Any mix", "Skaters only", "With a goalie"] as const;
const spaces = [
  "Any space",
  "Small area",
  "Open lane",
  "Net or crease",
] as const;
const sorts = [
  "Best match",
  "Shortest",
  "Easiest",
  "Most intense",
  "A–Z",
] as const;
const fields = [
  ["category", "Category", categories],
  ["size", "Group", sizes],
  ["role", "Players", roles],
  ["space", "Space", spaces],
  ["intensity", "Intensity", effortLabels],
  ["level", "Difficulty", levels],
] as const;

export type Filters = {
  query: string;
  category: string;
  size: string;
  intensity: string;
  level: string;
  collection: string;
  expanded: boolean;
  role?: string;
  space?: string;
  sort?: string;
};

export const allDrills: Filters = {
  query: "",
  category: categories[0],
  size: sizes[0],
  intensity: effortLabels[0],
  level: levels[0],
  collection: "All drills",
  expanded: false,
  role: roles[0],
  space: spaces[0],
  sort: sorts[0],
};

// Index the actual lessons once. A title can belong to just one group size.
const setups = drills.map((_, i) =>
  [1, 2, 3].flatMap((count) =>
    [false, true].flatMap((net) => previewDrill(i, { count, net }) ?? []),
  ),
);
const titles = new Set(setups.flat().map((x) => x.title.toLowerCase()));

function compare(a: Activity, b: Activity, sort?: string) {
  switch (sort) {
    case "Shortest":
      return a.minutes - b.minutes;
    case "Easiest":
      return ratingFor(a).difficulty - ratingFor(b).difficulty;
    case "Most intense":
      return ratingFor(b).intensity - ratingFor(a).intensity;
    case "A–Z":
      return a.title.localeCompare(b.title, "en");
    default:
      return 0;
  }
}

export function search(filters: Filters, plan: Draft, favorites: number[]) {
  const { category, level, intensity, collection, role, space, sort } = filters;
  const query = filters.query
    .trim()
    .replace(/\s+/g, " ")
    .replaceAll("'", "’")
    .toLowerCase();
  const count = sizes.indexOf(filters.size);
  const net = role === roles[1] ? false : role === roles[2] ? true : null;
  const inPlan = collection === "In plan";
  const basics = category === "Basics";
  const named = titles.has(query);
  const matches: DrillChoice[] = [];
  for (const [i, d] of drills.entries()) {
    if (
      (inPlan && !plan.drills.includes(i)) ||
      (collection === "Saved" && !favorites.includes(i)) ||
      (space === spaces[1] && !smallArea(i)) ||
      (space === spaces[2] && !needsLane(d, i)) ||
      (space === spaces[3] && !netReq(i))
    )
      continue;

    // Prefer the current group on ties. In plan always means the actual setup.
    const planned = plan.drills.length
      ? previewDrill(i, { count: plan.setup.people, net: plan.setup.goalie })
      : null;
    const options = [planned];
    if (!inPlan) {
      options.push(previewDrill(i, { count, net, category, basics }));
      // A size alone keeps the usual skater/goalie mix.
      if (query || !count) options.push(...(setups[i] ?? []));
    }
    let best: Activity | undefined;
    for (const x of options) {
      if (
        !x ||
        (count && x.selectedCount !== count) ||
        (net !== null && x.selectedGoalie !== net) ||
        !matchesClass(x, category, level, intensity) ||
        (named
          ? x.title.toLowerCase() !== query
          : query && !appearsFor(x, query))
      )
        continue;
      if (!best || searchRank(x, query) < searchRank(best, query)) best = x;
      if (!query || named) break;
    }
    if (best) matches.push({ i, x: best });
  }
  return matches.sort(
    (a, b) =>
      compare(a.x, b.x, sort) ||
      searchRank(a.x, query) - searchRank(b.x, query) ||
      (basics ? byBasics(a.i, b.i) : 0),
  );
}

function LibraryStyles() {
  return styles ? (
    <link rel="stylesheet" href={styles} precedence="hone-library" />
  ) : null;
}

export function Choices({
  label,
  choices,
  actions,
}: {
  label: string;
  choices: DrillChoice[];
  actions: PlanActions;
}) {
  return (
    <>
      <LibraryStyles />
      <RowList
        className="hp-drills"
        label={label}
        cells={{ lead: true, last: true }}
      >
        {choices.map((choice) => {
          const { i, x } = choice;
          const inPlan = actions.plan.drills.includes(i);
          const wait =
            !x.parallel &&
            x.roles.length + Number(x.selectedGoalie) < x.selectedCount;
          return (
            <ListRow
              key={i}
              className="hp-rated"
              lead={<DrillPreview x={x} />}
              name={x.title}
              open={
                <button type="button" onClick={() => actions.open(choice)} />
              }
              meta={
                <>
                  <span className="hp-drill-meta">
                    <strong>{x.minutes} min</strong> · {x.skill}
                    {x.selectedGoalie && ` · ${goaliePace(i)}`}
                    {wait &&
                      (x.selectedGoalie && !x.roles.length
                        ? " · Goalie only"
                        : " · Take turns")}
                  </span>
                  <DrillStats i={i} x={x} />
                </>
              }
              menu={
                <Button
                  variant="quiet"
                  disabled={actions.busy}
                  aria-pressed={inPlan}
                  aria-label={`${inPlan ? "Remove from plan" : "Add to plan"} · ${x.title}`}
                  onClick={() => actions.toggle(choice)}
                >
                  {inPlan ? "Remove" : "Add"}
                </Button>
              }
            />
          );
        })}
      </RowList>
    </>
  );
}

export function Library({
  filters,
  change,
  actions,
  favorites,
  shortcut,
}: {
  filters: Filters;
  change: (next: Filters) => void;
  actions: PlanActions;
  favorites: number[];
  shortcut: ReactNode;
}) {
  const id = useId();
  const patch = (update: Partial<Filters>) => change({ ...filters, ...update });
  const results = search(filters, actions.plan, favorites);
  const { query, category, expanded, collection } = filters;
  const narrow = fields.filter(
    ([key]) => filters[key] && filters[key] !== allDrills[key],
  ).length;
  const field = (
    key: (typeof fields)[number][0] | "sort",
    label: string,
    items: readonly [string, ...string[]],
  ) => (
    <SelectField
      key={key}
      label={label}
      hideLabel={key === "sort"}
      value={filters[key] ?? items[0]}
      options={items.map((value) => ({ value, label: value }))}
      onValueChange={(value) => patch({ [key]: value })}
    />
  );
  const filtered =
    query.trim() || narrow || collection !== allDrills.collection;
  return (
    <div className="hp-catalog">
      <LibraryStyles />
      <search aria-label="Drill filters">
        <SearchField
          label="Search drills"
          hideLabel
          placeholder="Search drills"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          value={query}
          onChange={(event) => patch({ query: event.currentTarget.value })}
        />
        {field("sort", "Sort by", sorts)}
        <div className="hp-quick">
          <Toggle
            pressed={category === "Basics"}
            onPressedChange={(on) =>
              patch({ category: on ? "Basics" : allDrills.category })
            }
          >
            Basics
          </Toggle>
          {["Saved", "In plan"].map((name) => (
            <Toggle
              key={name}
              pressed={collection === name}
              onPressedChange={(on) =>
                patch({ collection: on ? name : allDrills.collection })
              }
            >
              {name}
            </Toggle>
          ))}
          <Button
            aria-expanded={expanded}
            aria-controls={id}
            onClick={() => patch({ expanded: !expanded })}
          >
            Filters{narrow > 0 && ` · ${narrow}`}
            <ChevronDown size={16} aria-hidden />
          </Button>
        </div>
        <div className="hp-fields" id={id} hidden={!expanded}>
          {fields.map(([key, label, items]) => field(key, label, items))}
        </div>
      </search>
      <div className="hp-line">
        <h2 aria-live="polite">{plural(results.length, "drill")}</h2>
        {!!filtered && (
          <Button
            variant="quiet"
            onClick={() => change({ ...allDrills, sort: filters.sort })}
          >
            Clear filters
          </Button>
        )}
        {shortcut}
      </div>
      {results.length ? (
        <Choices label={category} choices={results} actions={actions} />
      ) : (
        <Empty>
          {collection === "Saved" && !favorites.length
            ? "No saved drills."
            : collection === "In plan" && !actions.plan.drills.length
              ? "No drills in your plan."
              : "No drills match."}
        </Empty>
      )}
    </div>
  );
}
