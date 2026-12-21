import { drillAt } from "./drills";
import { effortLabels, levels, matchesRating } from "./platform";
import type { Activity } from "./practice";
import { goaliePace, ratingFor } from "./summary";

export const categories = [
  "All skills",
  "Basics",
  "Skating",
  "Puck skills",
  "Team play",
  "Goalie",
] satisfies [string, ...string[]];
export { effortLabels, levels } from "./platform";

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
    matchesRating(r, level, intensity)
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
  40: "standing short side seal",
  41: "t push tpush lateral crease movement",
  42: "butterfly recover rebound stand up",
  43: "pass puck handling outlet stick handling",
  44: "freeze cover rebound glove control hold",
  45: "puck angle square shooting line",
  46: "wraparound wrap around post to post",
  47: "breakaway speed depth retreat",
  48: "vision screen traffic tracking",
  49: "backdoor pass short side near post",
  50: "stickhandling breakout outlet dump in",
  51: "rebound second shot reset recovery",
  52: "net awareness recenter post middle",
  53: "c cuts depth telescope retreat",
  54: "crease shuffle semicircle angles",
  55: "triangle t push post retreat",
  56: "butterfly recover five hole stand up",
  57: "backhand outlet passing stickhandling breakout",
  58: "fake deke patience tracking release",
  59: "rush breakaway speed stop patience retreat",
  60: "stick save rebound steering control corners",
  61: "loose puck cover freeze glove rebound choice",
  62: "post seal sharp angle save near side",
  63: "goalie catch passing return outlet stick control",
  64: "slot lateral pass return t push brake",
  65: "high low cycle point pass challenge angle",
  66: "traffic sight line screen eyes reacquire",
  67: "backdoor pass slot scan weak side seam",
  68: "delay one timer lateral pass low save",
  69: "outlet breakout communication pass rim options",
};

export function appearsFor(x: Activity, query: string) {
  const { difficulty, intensity, basic } = ratingFor(x);
  const index = Number(x.idKey.slice(1));
  const source = drillAt(index);
  const pace = x.selectedGoalie ? goaliePace(index) : undefined;
  const terms = query
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\b(no|low)-shots?\b/g, "$1 shots")
    .replace(/\bslow-feeds?\b/g, "slow feeds");
  // "No second shot" still describes a live shot. For goalie setups match
  // the actual pace instead of unrelated words in the instructions.
  const requested = terms.match(/\b(?:(?:no|low) shots?|slow feeds?)\b/)?.[0];
  if (
    x.selectedGoalie &&
    requested &&
    !pace?.toLowerCase().startsWith(requested)
  )
    return false;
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
    pace ? `goaltending goaltender netminder ${pace}` : "",
    basic ? "basics learn to play fundamentals" : "",
    levels[difficulty],
    effortLabels[intensity],
  ]
    .join(" ")
    .toLowerCase();
  return terms.split(" ").every((token) => text.includes(token));
}

export const fundamentalOrder = [
  8, 12, 14, 9, 16, 17, 6, 2, 19, 21, 1, 5, 7, 28, 29, 40, 41, 45, 44, 32, 34,
  35, 38, 52, 53, 58, 63,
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
