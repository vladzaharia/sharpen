import { jerseySettings } from "./core/jerseys";
import type { LogoState } from "./core/team-logos";
import type { Team } from "./profiles";

export const TEAM_EDIT_CHANGED =
  "This team changed. Review the latest details.";
export const TEAM_EDIT_REMOVED = "This team was deleted.";

/** Exactly the fields Save team can replace. A league image can finish loading
 * independently and is never replaced by this operation. */
export function teamSnapshot(team: Team, logo: LogoState) {
  return {
    id: team.id,
    name: team.name,
    labelColor: team.label_color,
    jerseys: JSON.stringify(jerseySettings(team)) ?? null,
    logoEmojiId: logo.emojiId,
    logoEmojiName: logo.emojiName,
    source: logo.source,
    upload: logo.upload,
  };
}

export function sameTeam(
  current: ReturnType<typeof teamSnapshot>,
  expected: unknown,
) {
  return (
    !!expected &&
    typeof expected === "object" &&
    !Array.isArray(expected) &&
    Object.entries(current).every(
      ([key, value]) =>
        (key === "jerseys" &&
          value === null &&
          !Object.hasOwn(expected, key)) ||
        (Object.hasOwn(expected, key) &&
          (expected as Record<string, unknown>)[key] === value),
    )
  );
}
