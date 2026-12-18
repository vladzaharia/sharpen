import type { Factor } from "../smartmatch/sources";
export const factors: Record<Factor, string> = {
  production: "Scoring balance",
  skillCover: "Complementary skills",
  chemistry: "Time together",
  equalTime: "Even rotation",
  video: "Video strengths",
  matchup: "Opponent matchups",
};
export const premiumFactor = (id: Factor) => id === "video" || id === "matchup";
export const factorKeys = Object.keys(factors) as Factor[];
