import type { CrestTeam } from "../../packages/ui/src/crest";

export {
  Crest,
  type CrestSize,
  type CrestTeam,
} from "../../packages/ui/src/crest";

/** A club's selected logo and its configured fallback travel together. */
export function clubCrest(team: {
  name: string;
  logo?: string | null;
  color?: string | null;
}): CrestTeam {
  return { name: team.name, logoUrl: team.logo, colour: team.color };
}
