import type { CrestTeam } from "../../packages/ui/src/crest";

export {
  Crest,
  type CrestSize,
  type CrestTeam,
} from "../../packages/ui/src/crest";

/** A team that keeps its logo as an emoji; letters stand in when it has none. */
export function emojiCrest(
  team: { name: string; logo_emoji_id?: string | null },
  name?: string | null,
): CrestTeam {
  return {
    name: name || team.name,
    logoUrl: team.logo_emoji_id
      ? `/team-logos/${team.logo_emoji_id}.png`
      : null,
  };
}

/** A club's selected logo and its configured fallback travel together. */
export function clubCrest(team: {
  name: string;
  logo?: string | null;
  color?: string | null;
}): CrestTeam {
  return { name: team.name, logoUrl: team.logo, colour: team.color };
}
