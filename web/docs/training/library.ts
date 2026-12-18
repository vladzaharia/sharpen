import {
  type Activity,
  activity,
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
  searchRank,
  smallArea,
} from "../../../src/training/practice";
import { validSetup } from "../../../src/training/summary";

export type DrillChoice = { i: number; x: Activity };
export const sizes = ["Any size", "Solo", "Pair", "Trio"] satisfies [
  string,
  ...string[],
];
export const roles = ["Any mix", "Skaters only", "With a goalie"] satisfies [
  string,
  ...string[],
];
export const spaces = [
  "Any space",
  "Small area",
  "Open lane",
  "Net or crease",
] satisfies [string, ...string[]];

export const defaults = {
  query: "",
  category: categories[0],
  size: sizes[0],
  level: levels[0],
  intensity: effortLabels[0],
  role: roles[0],
  space: spaces[0],
};
export type Filters = typeof defaults;

export const setupCode = (x: Activity) =>
  `${x.selectedCount}${x.selectedGoalie ? "g" : "s"}`;

export function bookmark(x: Activity) {
  return `#${x.id}/${setupCode(x)}`;
}

// Public links use stable catalog slugs and the same setup codes as Discord.
// An invalid explicit setup must never silently switch to another exercise.
export function resolveDrill(hash: string): DrillChoice | null {
  const route = /^#([a-z0-9-]+)(?:\/([1-3])([sg]))?$/.exec(hash);
  if (!route) return null;
  const i = drills.findIndex((d) => d.id === route[1]);
  if (i < 0) return null;
  const x = previewDrill(
    i,
    route[2] ? { count: Number(route[2]), net: route[3] === "g" } : {},
  );
  return x ? { i, x } : null;
}

export function setups(i: number) {
  return [1, 2, 3].flatMap((count) =>
    [false, true].flatMap((net) =>
      validSetup(i, count, net) ? [activity(i, count, net)] : [],
    ),
  );
}

// Show the best matching setup per drill. A search for a variant such as
// "Low sweep shot" must find it even without an explicit Solo filter.
export function findDrills(filters: Filters) {
  const { query, category, level, intensity, role, space } = filters;
  const count = sizes.indexOf(filters.size);
  const net = role === roles[0] ? null : role === roles[2];
  const basics = category === "Basics";
  const results: DrillChoice[] = [];
  for (const [i, d] of drills.entries()) {
    if (
      (space === spaces[1] && !smallArea(i)) ||
      (space === spaces[2] && !needsLane(d, i)) ||
      (space === spaces[3] && !netReq(i))
    )
      continue;
    const preferred = previewDrill(i, { count, net, category, basics });
    let match: Activity | undefined;
    for (const x of [preferred, ...setups(i)]) {
      if (
        !x ||
        (count && x.selectedCount !== count) ||
        (net !== null && x.selectedGoalie !== net) ||
        !matchesClass(x, category, level, intensity) ||
        !appearsFor(x, query)
      )
        continue;
      if (!match || searchRank(x, query) < searchRank(match, query)) match = x;
    }
    if (match) results.push({ i, x: match });
  }
  return results.sort(
    (a, b) =>
      searchRank(a.x, query) - searchRank(b.x, query) ||
      (basics ? byBasics(a.i, b.i) : 0),
  );
}
