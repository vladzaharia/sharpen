import { Button, ListRow, RowList } from "../../../../packages/ui/src";
import {
  compareTraining,
  sortOptions as sorts,
} from "../../../../src/training/platform";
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

import { DrillStats } from "../lesson";
import { DrillPreview } from "../lesson/preview";
import { LibraryStyles } from "./catalog";
import type { Draft, DrillChoice, PlanActions } from "./session";

export const sizes = ["Any size", "Solo", "Pair", "Trio"] satisfies [
  string,
  ...string[],
];
export const spaces = [
  "Any space",
  "Small area",
  "Open lane",
  "Net or crease",
] as const;

const _fields = [
  ["category", "Category", categories],
  ["size", "Group", sizes],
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
  goalie?: boolean;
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
  space: spaces[0],
  sort: sorts[0],
};

// Index the actual lessons once. A title can belong to just one group size.
const setups = drills.map((_, i) =>
  [1, 2, 3].flatMap((count) =>
    [false, true].flatMap((net) => previewDrill(i, { count, net }) ?? []),
  ),
);
function relevantCategories(goalie: boolean) {
  return categories.filter(
    (category) =>
      category !== "Goalie" &&
      setups.some((options) =>
        options.some(
          (x) => x.selectedGoalie === goalie && matchesClass(x, category),
        ),
      ),
  );
}
export const drillCategories = {
  goalie: relevantCategories(true),
  skater: relevantCategories(false),
};
const titles = new Set(setups.flat().map((x) => x.title.toLowerCase()));

function compare(a: Activity, b: Activity, sort?: string) {
  return compareTraining(
    { title: a.title, minutes: a.minutes, rating: ratingFor(a) },
    { title: b.title, minutes: b.minutes, rating: ratingFor(b) },
    sort,
  );
}

export function search(filters: Filters, plan: Draft, favorites: number[]) {
  const { category, level, intensity, collection, space, sort } = filters;
  const query = filters.query
    .trim()
    .replace(/\s+/g, " ")
    .replaceAll("'", "’")
    .toLowerCase();
  const count = sizes.indexOf(filters.size);
  const net = filters.goalie ?? null;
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
