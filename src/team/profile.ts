import { POSITION_NAMES, RANK_WORDS } from "../copy";
import type { Core, ProfileSection } from "../core/module";
import { positionEmoji, textEmoji } from "../emojis";
import { teamMemberIds } from "./card";
import { linkSection } from "./players-card";
import { playerKind, rankedPositions, skaterPositions } from "./positions";

/** The words and glyphs of a player's positions on a team (null: their own answer): "Center 1st · Wing 2nd" or "Goalie". */
export function positionsLine(
  sql: Pick<SqlStorage, "exec">,
  personId: string,
  teamId: string | null,
): string {
  const kind = playerKind(sql, personId, teamId);
  const ranked = rankedPositions(kind, skaterPositions(sql, personId, teamId));
  if (kind === "goalie") return `${textEmoji("pos_g")} ${POSITION_NAMES.G}`;
  if (!ranked.length) return "No positions set";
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

/** Whether the player's DMs are blocked: a send failed with a 403 and no Test DM has cleared it. */
export const dmBlocked = (sql: SqlStorage, personId: string) =>
  sql
    .exec(
      "SELECT 1 FROM dm_channels JOIN profiles ON profiles.discord_id = dm_channels.user_id WHERE profiles.person_id = ? AND dm_channels.blocked_at IS NOT NULL",
      personId,
    )
    .toArray().length > 0;

const onATeam = (sql: SqlStorage, personId: string) =>
  sql
    .exec<{ id: string }>("SELECT id FROM teams WHERE archived_at IS NULL")
    .toArray()
    .some((team) => teamMemberIds(sql, team.id).includes(personId));

/** What the team module adds to the profile card: the positions line and button, My Games for a member of a team, and the blocked DMs line with Test DM. */
export function teamProfileSection(
  core: Core,
  personId: string,
): ProfileSection {
  const sql = core.storage.sql;
  const blocked = dmBlocked(sql, personId);
  const link = linkSection(core, personId);
  return {
    lines: [
      positionsLine(sql, personId, null),
      ...(blocked ? [`${textEmoji("dm_blocked")} DMs blocked`] : []),
      ...link.lines,
    ],
    buttons: [
      positionsButton(),
      ...(onATeam(sql, personId)
        ? [
            {
              type: 2 as const,
              style: 2 as const,
              label: "My games",
              custom_id: "tm:me:-:my-games",
            },
          ]
        : []),
      ...(blocked
        ? [
            {
              type: 2 as const,
              style: 2 as const,
              label: "Test DM",
              custom_id: "tm:me:-:testdm",
            },
          ]
        : []),
      ...link.buttons,
    ],
  };
}
