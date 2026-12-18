import { ChevronDown } from "lucide-react";
import { type ReactNode, useId } from "react";
import {
  Button,
  Empty,
  ListRow,
  RowList,
  SearchField,
  SelectField,
} from "../../../../packages/ui/src";
import {
  appearsFor,
  byBasics,
  categories,
  drills,
  effortLabels,
  levels,
  matchesClass,
  previewDrill,
  searchRank,
} from "../../../../src/training/practice";
import { plural } from "../../../team/format";
import { DrillStats } from "../lesson";
import type { Draft, DrillChoice, PlanActions } from "./session";

const sizes = ["Any size", "Solo", "Pair", "Trio"] satisfies [
  string,
  ...string[],
];
const collections = ["All drills", "Saved", "In plan"] satisfies [
  string,
  ...string[],
];

export const allDrills = {
  query: "",
  category: categories[0],
  size: sizes[0],
  intensity: effortLabels[0],
  level: levels[0],
  collection: collections[0],
  expanded: false,
};
export type Filters = typeof allDrills;

export function search(filters: Filters, plan: Draft, favorites: number[]) {
  const { query, category, level, intensity, collection, size } = filters;
  const count = sizes.indexOf(size);
  const inPlan = collection === "In plan";
  const basics = category === "Basics";
  const matches: DrillChoice[] = [];
  for (const [i, d] of drills.entries()) {
    if (
      (inPlan && !plan.drills.includes(i)) ||
      (collection === "Saved" && !favorites.includes(i))
    )
      continue;
    const planned = inPlan && !count;
    const net = planned
      ? plan.setup.goalie
      : i === 7 && category === "Puck skills"
        ? false
        : d.goalie;
    const usual = previewDrill(i, {
      count: planned ? plan.setup.people : count,
      net,
      category,
      basics,
    });
    const preferred =
      !inPlan && plan.drills.length && !count
        ? previewDrill(i, { count: plan.setup.people, net: plan.setup.goalie })
        : null;
    const x =
      preferred &&
      matchesClass(preferred, category, level, intensity) &&
      appearsFor(preferred, query)
        ? preferred
        : usual;
    if (
      x &&
      matchesClass(x, category, level, intensity) &&
      appearsFor(x, query)
    )
      matches.push({ i, x });
  }
  return matches.sort(
    (a, b) =>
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
    <RowList label={label} cells={{ last: true }}>
      {choices.map(({ i, x }) => {
        const inPlan = actions.plan.drills.includes(i);
        const wait =
          !x.parallel &&
          x.roles.length + Number(x.selectedGoalie) < x.selectedCount;
        return (
          <ListRow
            key={i}
            name={x.title}
            open={
              <button type="button" onClick={() => actions.open({ i, x })} />
            }
            meta={
              <>
                {x.minutes} min · {x.skill}
                {wait && " · Take turns"}
                <DrillStats i={i} x={x} />
              </>
            }
            menu={
              <Button
                variant="quiet"
                disabled={actions.busy}
                aria-pressed={inPlan}
                aria-label={`${inPlan ? "Remove from plan" : "Add to plan"} · ${x.title}`}
                onClick={() => actions.toggle({ i, x })}
              >
                {inPlan ? "Remove" : "Add"}
              </Button>
            }
          />
        );
      })}
    </RowList>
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
  const narrow = (["size", "level", "intensity", "collection"] as const).filter(
    (key) => filters[key] !== allDrills[key],
  ).length;
  const field = (
    key: "category" | "level" | "intensity" | "size" | "collection",
    label: string,
    items: string[],
  ) => (
    <SelectField
      label={label}
      value={filters[key]}
      options={items.map((value) => ({ value, label: value }))}
      onValueChange={(value) => patch({ [key]: value })}
    />
  );
  const filtered =
    category !== allDrills.category || query.trim() || narrow > 0;
  return (
    <div className="hp-columns hp-library">
      <div className="hp-stack">
        <SearchField
          label="Search drills"
          hideLabel
          placeholder="Search skills, drills or gear"
          value={query}
          onChange={(event) => patch({ query: event.currentTarget.value })}
        />
        <div className="hp-fields">
          {field("category", "Category", categories)}
          <Button
            aria-expanded={expanded}
            aria-controls={id}
            onClick={() => patch({ expanded: !expanded })}
          >
            Filters
            {narrow > 0 && ` · ${narrow}`}
            <ChevronDown size={16} aria-hidden />
          </Button>
        </div>
        <div className="hp-fields" id={id} hidden={!expanded}>
          {field("size", "Group", sizes)}
          {field("intensity", "Intensity", effortLabels)}
          {field("level", "Difficulty", levels)}
          {field("collection", "Collection", collections)}
        </div>
        {shortcut}
      </div>
      <section className="hp-stack">
        <div className="hp-line">
          <h2 aria-live="polite">{plural(results.length, "drill")}</h2>
          {filtered && (
            <Button variant="quiet" onClick={() => change(allDrills)}>
              Clear filters
            </Button>
          )}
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
      </section>
    </div>
  );
}
