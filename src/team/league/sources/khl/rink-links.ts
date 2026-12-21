import { KHL_LEAGUE_REF } from "./refs";

const origin = "https://krakenhockeyleague.com";

/** Official public references from the venue guide. No feed requests. */
export const rinkLinks = {
  schedule: `${origin}/schedule`,
  guidelines: `${origin}/uploads/${KHL_LEAGUE_REF}/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf`,
  arena: (arena: number) => `${origin}/arena/${arena}`,
};
