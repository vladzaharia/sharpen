/** Shared training vocabulary. Keep this file independent of the rink diagrams
 * so the workout log and Discord can read it without loading the lessons. */
export type Rank = 1 | 2 | 3;
export type Rating = { intensity: Rank; difficulty: Rank };
export type Position = "goalie" | "skater";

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

export function positionName(role: Position) {
  return role === "goalie" ? "Goalie" : "Skater";
}

export function ratingText({ difficulty, intensity }: Rating) {
  return `${levels[difficulty]}, ${effortLabels[intensity].toLowerCase()} intensity`;
}

// Show the hardest part a player must perform. A technical drill can be
// gentle, and a simple movement can be the hardest effort in the session.
export function peakRating(items: readonly Rating[]): Rating {
  const peak: Rating = { difficulty: 1, intensity: 1 };
  for (const item of items) {
    if (item.difficulty > peak.difficulty) peak.difficulty = item.difficulty;
    if (item.intensity > peak.intensity) peak.intensity = item.intensity;
  }
  return peak;
}

export function matchesRating(rating: Rating, level?: string, effort?: string) {
  return (
    (!level || level === levels[0] || level === levels[rating.difficulty]) &&
    (!effort ||
      effort === effortLabels[0] ||
      effort === effortLabels[rating.intensity])
  );
}

export const sortOptions = [
  "Best match",
  "Shortest",
  "Easiest",
  "Most intense",
  "A–Z",
] as const;

type Rated = { title: string; minutes?: number; rating: Rating };

function words(value: string) {
  return value.trim().toLowerCase().replace(/[’']/g, "").replace(/\s+/g, " ");
}

function titleRank(title: string, query: string) {
  const value = words(title);
  if (value === query) return 0;
  if (value.startsWith(query)) return 1;
  if (value.includes(query)) return 2;
  return query.split(" ").every((word) => value.includes(word)) ? 3 : 4;
}

export function compareTraining(a: Rated, b: Rated, sort?: string, query = "") {
  switch (sort) {
    case "Shortest":
      return (a.minutes ?? 0) - (b.minutes ?? 0);
    case "Easiest":
      return a.rating.difficulty - b.rating.difficulty;
    case "Most intense":
      return b.rating.intensity - a.rating.intensity;
    case "A–Z":
      return a.title.localeCompare(b.title, "en");
    default: {
      const search = words(query);
      return search
        ? titleRank(a.title, search) - titleRank(b.title, search)
        : 0;
    }
  }
}

export function matchesWords(
  query: string,
  terms: readonly (string | undefined)[],
) {
  const text = words(terms.join(" "));
  return words(query)
    .split(" ")
    .every((word) => text.includes(word));
}
