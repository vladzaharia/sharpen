import catalog from "./catalog.json" with { type: "json" };
import type { Rank, Rating as TrainingRating } from "./platform.ts";
import scores from "./ratings.json" with { type: "json" };

// Saved plans use zero-based positions. Keep the catalog append-only.
// This module is also used by the Workshop. Keep the diagrams and full lessons separate.
export type DrillSummary = {
  title: string;
  skill: string;
  minutes: number;
  category: string;
  min: number;
  max: number;
  goalie: boolean;
  gear: string;
  steps: string[];
  target: string;
};
export const summaries: DrillSummary[] = catalog.map((entry) => entry.summary);

export class TrainingError extends RangeError {
  readonly code:
    | "unknown_drill"
    | "invalid_setup"
    | "missing_rating"
    | "missing_lesson"
    | "missing_motion";
  readonly key: number | string;
  constructor(code: TrainingError["code"], key: number | string) {
    super(`Training ${code} (${key})`);
    this.name = "TrainingError";
    this.code = code;
    this.key = key;
  }
}

export function catalogEntry(i: number) {
  const row = catalog[i];
  if (!Number.isInteger(i) || !row) throw new TrainingError("unknown_drill", i);
  return row;
}

export function videoUrl(id: string, seconds: number | null) {
  return `https://www.youtube.com/watch?v=${id}${seconds ? `&t=${seconds}s` : ""}`;
}

// The below-net passing and stationary shooting setups teach different skills.
export function techniqueSource(i: number, setup?: string) {
  if (i === 6 && (setup === "s6" || setup === "g6")) {
    return {
      id: "stationary-shot",
      guide:
        "https://www.hockeycanada.ca/en-ca/hockey-programs/players/essentials/positions-skills/shooting-scoring",
      video: "HQY14pYYWuQ",
      seconds: 54,
    };
  }
  return catalogEntry(i === 7 && (setup === "s7" || setup === "c7") ? 12 : i);
}

export function technique(
  i: number,
  setup?: string,
): { video: string; guide: string } {
  const { video, seconds, guide } = techniqueSource(i, setup);
  return { video: videoUrl(video, seconds), guide };
}

// People includes the goalie and any partners waiting outside the active lane.
// These four three-skater reads also have two-skater versions.
export function minimum(i: number) {
  return [27, 32, 37, 38].includes(i) ? 2 : catalogEntry(i).summary.min;
}
export function smallArea(i: number) {
  return [3, 8, 9, 12, 14, 15].includes(i);
}
export function netReq(i: number) {
  return summaries[i]?.goalie === true || [6, 34, 35, 37, 39].includes(i);
}

// Classify the in-net version only. Never assume a new lesson permits
// sightline work without shots until its instructions have been reviewed.
export function goaliePace(i: number) {
  if ([44, 60, 61, 63, 69].includes(i)) return "Slow feeds";
  if ([6, 30, 31, 51, 62, 68].includes(i)) return "Low shots";
  if (
    [
      7, 28, 29, 40, 41, 42, 43, 45, 46, 47, 48, 49, 50, 52, 53, 54, 55, 56, 57,
      58, 59, 64, 65, 66, 67,
    ].includes(i)
  )
    return "No shots";
}

export function goalieSessionPace(ids: readonly number[]) {
  const pace = ids.map(goaliePace);
  if (!pace.length || pace.includes(undefined)) return;
  if (pace.includes("Low shots")) return "Low shots";
  if (pace.includes("Slow feeds")) return "Slow feeds";
  return "No shots";
}

export function validSetup(
  i: number,
  people: number,
  goalie: boolean,
): boolean {
  const drill = summaries[i];
  if (
    !Number.isInteger(i) ||
    !drill ||
    !Number.isInteger(people) ||
    people < minimum(i) ||
    people > 3 ||
    typeof goalie !== "boolean"
  )
    return false;
  if (i === 7) return true;
  if (i === 6 && goalie) return people >= 2;
  return drill.goalie === goalie;
}

export type Rating = TrainingRating & { basic: boolean };
const ratings: Record<
  string,
  { intensity: number; difficulty: number; basic: boolean }
> = scores;
function rank(value: number): value is Rank {
  return value === 1 || value === 2 || value === 3;
}

export function ratingFor({ idKey }: { idKey: string }): Rating {
  const rating = ratings[idKey];
  if (!rating || !rank(rating.intensity) || !rank(rating.difficulty)) {
    throw new TrainingError("missing_rating", idKey);
  }
  return {
    intensity: rating.intensity,
    difficulty: rating.difficulty,
    basic: rating.basic,
  };
}

// Ratings are indexed by the exact same setup keys as the illustrations.
export function variantId(
  i: number,
  people: number,
  goalie: boolean,
): string | null {
  if (!validSetup(i, people, goalie)) return null;
  if (i === 7 && goalie)
    return people === 1 ? "g7" : people === 2 ? "h7" : null;
  if (i === 6 && goalie) return "g6";
  if (people === 3 && ratings[`t${i}`]) return `t${i}`;
  const id = `${people === 1 ? "s" : "c"}${i}`;
  return ratings[id] ? id : null;
}

export type SessionLimits = {
  people: number;
  goalie: boolean;
  basics: boolean;
  small: boolean;
  maxIntensity?: number;
  maxDifficulty?: number;
};

export type SessionOptions = SessionLimits & {
  minutes: number;
  group: boolean;
  priority: readonly number[];
  personal?: boolean;
  team?: boolean;
};

// Check the selected version when building or editing a plan. The time budget
// applies to the whole sequence, including the reserve for warm-up and resets.
export function fitsSession(i: number, limits: SessionLimits): boolean {
  const {
    people,
    goalie,
    small,
    basics,
    maxIntensity = 3,
    maxDifficulty = 3,
  } = limits;
  if (!validSetup(i, people, goalie) || (small && !goalie && !smallArea(i)))
    return false;
  if (!rank(maxIntensity) || !rank(maxDifficulty)) return false;
  const rating = ratingFor({ idKey: variantId(i, people, goalie) ?? `d${i}` });
  return (
    (!basics || rating.basic) &&
    rating.intensity <= maxIntensity &&
    rating.difficulty <= maxDifficulty
  );
}

function firstDrills({
  basics,
  people,
  goalie,
  group,
  personal,
  team,
}: SessionOptions) {
  // Give partners an active job. A two-person drill in a trio rotates the
  // skaters, while solo crease work would leave both watching.
  if (goalie) {
    if (people === 1)
      return [40, 52, 53, 28, 41, 54, 55, 29, 7, 42, 56, 43, 57];
    if (basics) return [45, 44, 58, 63, 29, 40, 41, 7, 6];
    return people === 2
      ? [45, 58, 60, 44, 61, 46, 30, 47, 59, 62, 63, 7]
      : [7, 64, 65, 50, 48, 66, 49, 67, 31, 51, 68, 69];
  }
  if (basics) {
    return people === 1
      ? [8, 12, 14, 16, 17, 9, 19, 6]
      : [14, 2, 32, 38, 8, 16, 12, 34];
  }
  if (people === 1)
    return personal ? [0, 2, 16, 14, 8] : [16, 8, 3, 14, 23, 9, 13];
  if (group) return team ? [1, 0, 4, 5, 24] : [24, 1, 5, 4];
  return personal ? [0, 2, 1, 4, 5] : [2, 24, 1, 4];
}

export function selectSession(options: SessionOptions): number[] {
  const { minutes, priority } = options;
  if (!Number.isInteger(minutes) || minutes <= 4) return [];
  let remaining = minutes - 4;
  const choices = new Set([
    ...priority,
    ...firstDrills(options),
    ...summaries.keys(),
  ]);
  const selected: number[] = [];
  for (const i of choices) {
    const drill = summaries[i];
    if (!drill || drill.minutes > remaining || !fitsSession(i, options))
      continue;
    selected.push(i);
    remaining -= drill.minutes;
  }
  return selected;
}
