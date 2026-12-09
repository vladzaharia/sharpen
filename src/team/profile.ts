import { POSITION_NAMES, RANK_WORDS } from "../copy";
import type { Core, ProfileSection } from "../core/module";
import { positionEmoji, textEmoji } from "../emojis";
import { linkSection } from "./players-card";
import { type Ranking, rankedPositions, readRanking } from "./positions";

/** The words and glyphs of a ranking: "Center 1st · Wing 2nd"; a green board for a first choice, white for lower. */
export function positionsLine(ranking: Ranking | null): string {
  const ranked = ranking ? rankedPositions(ranking) : [];
  if (!ranked.length) return `${textEmoji("pos_any")} No positions set`;
  return ranked
    .map(({ position, rank }) =>
      [
        textEmoji(positionEmoji(position, rank > 1)),
        `${POSITION_NAMES[position]} ${RANK_WORDS[rank - 1]}`,
      ]
        .filter(Boolean)
        .join(" "),
    )
    .join(" · ");
}

/** The Positions button of the profile card and of the error that reopens the modal. */
export const positionsButton = (customId = "tm:me:-:ranks") => ({
  type: 2 as const,
  style: 2 as const,
  label: "Positions",
  custom_id: customId,
});

/** What the team module adds to the profile card: the positions line and button, then the league link line (12). */
export function teamProfileSection(
  core: Core,
  personId: string,
): ProfileSection {
  const link = linkSection(core, personId);
  return {
    lines: [
      positionsLine(readRanking(core.storage.sql, personId)?.ranking ?? null),
      ...link.lines,
    ],
    buttons: [positionsButton(), ...link.buttons],
  };
}
