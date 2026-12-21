import { type Drill, drillAt, drills } from "./drills";
import { motion, type Pair, variants } from "./motion";
import {
  minimum,
  selectSession,
  TrainingError,
  validSetup,
  variantId,
} from "./summary";

export { type Drill, drillAt, drills } from "./drills";
export {
  appearsFor,
  byBasics,
  categories,
  effortLabels,
  fundamentalOrder,
  levels,
  matchesClass,
  searchRank,
} from "./filters";
export {
  minimum,
  netReq,
  type Rating,
  ratingFor,
  smallArea,
  variantId,
} from "./summary";

export type Activity = Drill & {
  selectedCount: number;
  selectedGoalie: boolean;
  idKey: string;
  roles: string[];
  pair: Pair;
  parallel?: boolean;
  rotation?: string;
};
export type Turn<T = string> = { name: T; letter: string; role: string };

export function needsLane(drill: Drill | undefined, i: number) {
  return (
    !!drill &&
    (["Open lane", "Open ice"].includes(drill.space[0]) ||
      [11, 13, 36].includes(i))
  );
}

export function groupLabel(n: number, goalie: boolean) {
  const skaters = n - Number(goalie);
  const count = skaters === 1 ? "1 skater" : `${skaters} skaters`;
  if (!goalie) return count;
  return skaters ? `1 goalie + ${count}` : "1 goalie";
}

export function practiceGroupLabel(session: {
  people: number;
  goalie: boolean;
  counts?: number[];
}) {
  const sizes = [...new Set(session.counts ?? [session.people])].sort(
    (a, b) => a - b,
  );
  if (sizes.length < 2) return groupLabel(session.people, session.goalie);
  const skaters = sizes.map((n) => n - Number(session.goalie));
  const range = skaters.join(skaters.length === 2 ? " or " : ", ");
  if (!session.goalie) return `${range} skaters`;
  if (skaters[0] !== 0) return `1 goalie + ${range} skaters`;
  if (skaters.length === 3) return "1 goalie, up to 2 skaters";
  return `Goalie solo or with ${skaters[1]} skater${skaters[1] === 1 ? "" : "s"}`;
}
export function groupFit(
  d: Drill | undefined,
  i: number,
  n: number,
  goalie: boolean,
) {
  return !!d && d.id === drills[i]?.id && validSetup(i, n, goalie);
}

export function trainingLabel(i: number) {
  const d = drillAt(i);
  return minimum(i) < d.min ? "2–3 skaters" : d.players;
}

export function peopleRange(i: number) {
  const min = minimum(i);
  const max = i === 8 || i === 9 ? 3 : drillAt(i).max;
  return min === max ? String(min) : `${min}–${max}`;
}

export function variantsFor(i: number) {
  return Object.keys(variants).filter((id) => Number(id.slice(1)) === i);
}

export function variantName(key: string) {
  if (key.startsWith("s")) return "Solo";
  if (key.startsWith("t") || Number(key.slice(1)) === 39) return "Trio";
  if (key === "g7") return "Solo goalie";
  if (key.startsWith("g") || key.startsWith("h")) return "Goalie and skater";
  return "Pair";
}

const roles: Record<number, string[]> = {
  2: ["Receive", "Feed"],
  6: ["Shoot", "Feed"],
  7: ["Pass", "Receive"],
  8: ["Control the puck"],
  9: ["Trace both loops"],
  10: ["Weave"],
  11: ["Pull and carry"],
  12: ["Pass through"],
  13: ["Glide and pass"],
  14: ["Pass and cushion"],
  15: ["Bank and receive"],
  16: ["Glide and stop"],
  17: ["Weave"],
  18: ["Turn"],
  19: ["Skate backward"],
  20: ["Pivot"],
  21: ["Start and brake"],
  22: ["Cross over"],
  23: ["Stop and restart"],
  35: ["Clear wide"],
  28: [],
  29: [],
  30: ["Shoot"],
  31: ["Pass", "Shoot"],
  33: ["Defend", "Pass", "Receive"],
  40: [],
  41: [],
  42: [],
  43: [],
  44: ["Feed"],
  45: ["Move the puck"],
  46: ["Carry behind the net"],
  47: ["Approach and stop"],
  48: ["Move the puck", "Screen"],
  49: ["Pass or hold", "Receive"],
  50: ["Rim the puck", "Call for the pass"],
  51: ["Shoot first", "Wait for the rebound"],
  52: [],
  53: [],
  54: [],
  55: [],
  56: [],
  57: [],
  58: ["Fake and move"],
  59: ["Carry and pause"],
  60: ["Roll a pass"],
  61: ["Choose a lane"],
  62: ["Shoot low"],
  63: ["Return the pass"],
  64: ["Start and receive", "Return the puck"],
  65: ["Pass from the corner", "Hold high"],
  66: ["Hold the puck", "Cross the sightline"],
  67: ["Hold or pass", "Show a target"],
  68: ["Start and shoot", "Return and hold"],
  69: ["Feed and show", "Show a target"],
};

const adjustments: Record<
  string,
  Partial<Pick<Drill, "title" | "skill" | "progression" | "category">>
> = {
  s0: { title: "Carry over the blue line" },
  s1: { title: "Corner pickup and pass" },
  s2: { title: "Catch a bank in stride" },
  s3: { skill: "Keeping the puck outside the turn" },
  s5: { title: "Recover through a gate" },
  s6: {
    skill: "Shooting from a standstill",
    title: "Low sweep shot",
    progression:
      "Start closer with an empty net. Aim for any low shot on target. Move back to the dot once the puck stays on the ice.",
  },
  g6: {
    title: "Shoot on the goalie’s signal",
    skill: "Shooting from a standstill",
  },
  s7: {
    title: "Pass to a cone",
    skill: "Passing from below the goal line",
    category: "Puck skills",
  },
  c7: {
    title: "Pass from below the net",
    skill: "Passing from below the goal line",
    category: "Puck skills",
  },
  c1: {
    progression:
      "Second set. Move the gate inside, clear of B. B stays still and calls “wall covered”. A carries through the gate if clear, then stops.",
  },
  c5: {
    progression:
      "Have B point to the far side and call “turnover” from a fixed spot. A turns on the call and recovers between the indicated route and the net.",
  },
  c25: { skill: "Defending the inside lane" },
  c27: { skill: "Trailing support" },
  c38: { skill: "Reading the change call" },
};

function rotation(i: number, x: Activity) {
  const count = x.selectedCount - Number(x.selectedGoalie);
  if (x.selectedGoalie && !x.roles.length)
    return "Partners watch from outside the practice area. No shots.";
  if (i === 50)
    return "G plays the puck behind the net. Swap skater roles after three rims.";
  if (x.selectedGoalie && count === 1)
    return "Keep G in net. Wait for the reset between attempts.";
  if (count > x.roles.length)
    return `${x.selectedGoalie ? "G stays in net. " : ""}Wait outside the active lane. Swap after each set.`;
  if (x.selectedGoalie)
    return "G stays in net. Swap the two skater roles between sets.";
  if (needsLane(drills[i], i))
    return "One moving skater at a time. Switch roles after each set.";
  return "Switch roles between sets.";
}

const rinkRules = "Check rink rules before setting up.";

// Cards, the timer and the printable guide resolve the same setup and illustration.
export function activity(
  i: number,
  n: number,
  goalie: boolean,
  full = false,
): Activity {
  const d = drillAt(i);
  if (!validSetup(i, n, goalie)) throw new TrainingError("invalid_setup", i);
  const id = full ? null : variantId(i, n, goalie);
  const idKey = id ?? `d${i}`;
  const variant = id ? variants[id] : undefined;
  const pair = variant ?? motion[idKey];
  if (!pair) throw new TrainingError("missing_motion", idKey);
  const selected: Activity = {
    ...d,
    selectedCount: n,
    selectedGoalie: goalie,
    players: full ? d.players : groupLabel(n, goalie),
    roles: variant?.roles ?? roles[i] ?? ["Skate"],
    pair,
    idKey,
  };
  if (full) return selected;
  if (variant) {
    selected.setup = variant.setup;
    selected.fix = variant.fix;
    selected.why = variant.why;
    selected.gear = variant.gear;
    selected.steps = variant.steps;
    selected.target = variant.target;
    selected.progression = "";
    selected.space = [n === 1 ? d.space[0] : "Shared ice", variant.space];
    Object.assign(selected, adjustments[idKey]);
  } else if (i === 2) {
    selected.steps = d.steps.slice(0, 3);
  } else if (i === 6) {
    selected.gear = "1 empty net, 4 pucks";
    selected.setup =
      "A waits at the dot. B feeds from the opposite flank and stays clear of the shot.";
    selected.steps = [
      "Clear the passing lane, shot lane and area behind the net. B passes across. A shows a target and receives slightly in front.",
      "A shoots low directly from the catch. Hold on a missed pass or blocked lane. Change roles and collect after each set of four.",
    ];
    selected.target =
      "Shoot directly on 6 of 8 playable passes. Count low shots on net separately.";
    selected.space = [
      "Net",
      "One shooter. B stays wide. Collect together once both players stop.",
    ];
  } else if (i === 7 && goalie && n === 3) {
    selected.steps = d.steps.slice(0, 3);
    selected.gear = "1 net, 1 puck, full goalie gear";
    selected.target =
      "G holds the post until release and sets on the new line on 5 of 6 feeds.";
  }
  selected.space = [selected.space[0], `${rinkRules} ${selected.space[1]}`];
  if (n > 1) {
    if (i === 8 || i === 9) {
      selected.parallel = true;
      selected.rotation =
        "Work side by side in separate clear spots. Keep stick sweeps apart. With one puck, take turns.";
      selected.gear = "1 puck and 2 cones each";
    } else {
      selected.rotation = rotation(i, selected);
    }
  }
  return selected;
}

// Only skaters rotate between roles.
export function turnList<T>(
  x: Activity,
  players: readonly T[],
  offset = 0,
): Turn<T>[] {
  const count = players.length;
  if (!count) return [];
  if (x.parallel)
    return players.map((name) => ({
      name,
      letter: "",
      role: x.roles[0] ?? "Skate",
    }));
  const start = ((offset % count) + count) % count;
  const fallback =
    x.selectedGoalie && !x.roles.length
      ? "Watch from the side"
      : "Wait outside";
  return [...players.slice(start), ...players.slice(0, start)].map(
    (name, i) => ({
      name,
      letter: i < x.roles.length ? String.fromCharCode(65 + i) : "",
      role: x.roles[i] ?? fallback,
    }),
  );
}

export function defaultSize(i: number, goalie = false) {
  if (i === 7 && goalie) return 1;
  const min = minimum(i);
  return min === 1 && drillAt(i).max > 1 ? 2 : min;
}

export type PreviewOptions = {
  count?: number;
  net?: boolean | null;
  category?: string;
  basics?: boolean;
};
export function previewDrill(
  i: number,
  { count = 0, net = null, category = "", basics = false }: PreviewOptions = {},
): Activity | null {
  const d = drills[i];
  if (!d) return null;
  const goalie = net ?? (i === 7 ? category !== "Puck skills" : d.goalie);
  const solo = basics && (i === 1 || i === 6) && !goalie;
  const n = count === 0 ? (solo ? 1 : defaultSize(i, goalie)) : count;
  return groupFit(d, i, n, goalie) ? activity(i, n, goalie) : null;
}

export type PlanOptions = {
  n: number;
  g: boolean;
  minutes: number;
  area?: string;
  group?: boolean;
  personal?: boolean;
  team?: boolean;
  basics?: boolean;
  priority?: readonly number[];
  maxDifficulty?: number;
  maxIntensity?: number;
};

export function planIDs({
  n,
  g,
  area,
  group = false,
  basics = false,
  priority = [],
  ...options
}: PlanOptions): number[] {
  return selectSession({
    ...options,
    people: n,
    goalie: g,
    small: area === "Small area",
    group,
    basics,
    priority,
  });
}
