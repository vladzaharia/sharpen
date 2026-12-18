import { drillAt } from "./drills";
import type { Activity } from "./practice";
import { ratingFor } from "./summary";

export const categories = [
  "All skills",
  "Basics",
  "Skating",
  "Puck skills",
  "Team play",
  "Goalie",
] satisfies [string, ...string[]];
export const levels = [
  "All levels",
  "Beginner",
  "Intermediate",
  "Advanced",
] satisfies [string, ...string[]];
export const effortLabels = [
  "Any intensity",
  "Low",
  "Moderate",
  "High",
] satisfies [string, ...string[]];

export function matchesClass(
  x: Activity | null,
  category?: string,
  level?: string,
  intensity?: string,
): boolean {
  if (!x) return false;
  const r = ratingFor(x);
  return (
    (!category ||
      category === categories[0] ||
      (category === "Basics" ? r.basic : x.category === category)) &&
    (!level || level === levels[0] || level === levels[r.difficulty]) &&
    (!intensity ||
      intensity === effortLabels[0] ||
      intensity === effortLabels[r.intensity])
  );
}

const alias: Record<number, string> = {
  0: "offsides offside zone entry timing",
  1: "breakout exit",
  2: "catch receive soft hands",
  3: "protect puck boards",
  5: "backcheck defence defense",
  6: "shooting low wrist shot",
  7: "crease behind net passing",
  8: "stickhandling stick handling hands beginner",
  9: "stickhandling stick handling puck figure 8",
  12: "forehand pass passing",
  14: "receiving catch pass boards",
  16: "stopping brakes braking hockey stop snow scrapes",
  17: "turns edges turning",
  18: "tight turns figure 8",
  19: "backwards skating c cuts",
  20: "backwards transition pivot",
  21: "first steps starts acceleration",
  22: "cross over crossover",
  23: "stopping brakes restart",
  25: "defence defense gap",
  26: "regroup",
  27: "trailer",
  31: "goalie goaltending lateral",
  32: "forecheck intercept",
  35: "rebound clear",
  36: "offsides offside chip",
  37: "breakout reverse",
  38: "bench sub shift",
};

export function appearsFor(x: Activity, query: string) {
  const { difficulty, intensity, basic } = ratingFor(x);
  const index = Number(x.idKey.slice(1));
  const source = drillAt(index);
  const text = [
    x.title,
    source.title,
    x.skill,
    alias[index],
    x.category,
    x.gear,
    x.setup,
    x.fix,
    x.why,
    x.players,
    x.space[0],
    basic ? "basics learn to play fundamentals" : "",
    levels[difficulty],
    effortLabels[intensity],
  ]
    .join(" ")
    .toLowerCase();
  return query
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .every((token) => text.includes(token));
}

export const fundamentalOrder = [
  8, 12, 14, 9, 16, 17, 6, 2, 19, 21, 1, 5, 7, 28, 29, 32, 34, 35, 38,
];

function basicRank(i: number) {
  const pos = fundamentalOrder.indexOf(i);
  return pos < 0 ? fundamentalOrder.length + i : pos;
}

export function byBasics(i: number, j: number) {
  return basicRank(i) - basicRank(j);
}

// Exact names precede incidental matches in instructions or equipment.
export function searchRank(x: Activity, query: string) {
  const title = x.title.toLowerCase();
  const base = drillAt(Number(x.idKey.slice(1))).title.toLowerCase();
  const q = query.trim().toLowerCase();
  if (!q || title === q || base === q) return 0;
  if (title.startsWith(q) || base.startsWith(q)) return 1;
  if (title.includes(q) || base.includes(q)) return 2;
  return x.skill.toLowerCase().includes(q) ? 3 : 4;
}
