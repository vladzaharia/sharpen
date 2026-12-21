export const filmLimits = {
  quick: 0,
  medium: 80,
  deep: 120,
  own: 384,
} as const;

// The highest supported packet counts are independent of the review we
// actually offer. Keep the latter shared between admission and the picker.
export type FilmProfile = "balanced" | "detailed";
export const filmPlans = {
  game: { profile: "detailed", clips: filmLimits.own },
  scrimmage: { profile: "detailed", clips: 96 },
  practice: { profile: "balanced", clips: 144 },
  skills: { profile: "detailed", clips: 60 },
  medium: { profile: "balanced", clips: 48 },
  deep: { profile: "detailed", clips: filmLimits.deep },
} as const;
