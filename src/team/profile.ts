import {
  gamesLeft,
  PHONE_CHANGE_LABEL,
  PHONE_CLEARED_LINE,
  PHONE_SAVED_BY,
  POSITION_NAMES,
  RANK_WORDS,
  TEST_DM_SEND,
} from "../copy";
import { dayAndTime } from "../core/game-clock";
import type { Core, ProfileSection } from "../core/module";
import { escapeMarkdown } from "../discord-layout";
import { componentEmoji, positionEmoji, textEmoji } from "../emojis";
import { teamClub } from "../pictures/club";
import { DEFAULT_TIMEZONE } from "../zones";
import { appealButton } from "./appeal-discord";
import { rankRoles, teamMemberIds } from "./card";
import { trainingButton } from "./coaching/discord-controls";
import { ownDiscipline } from "./discipline-own";
import { playerTarget } from "./league/matching";
import { phoneFor, phoneSource } from "./phone";
import { phoneChangeRow, phoneClearRow } from "./phone-controls";
import { leagueButton, linkSection, rosterRow } from "./players-card";
import { playerKind, rankedPositions, skaterPositions } from "./positions";
import { settingsOf } from "./posts";
import { lineupSettings } from "./smartmatch/method";
import {
  leadersButton,
  myStatsButton,
  playerStatsButton,
} from "./stats-discord";

/** The words and glyphs of a player's positions on a team (null: their own answer): "Center 1st, Wing 2nd" or "Goalie". */
export function positionsLine(
  sql: Pick<SqlStorage, "exec">,
  personId: string,
  teamId: string | null,
): string {
  const kind = playerKind(sql, personId, teamId);
  const ranked = rankedPositions(kind, skaterPositions(sql, personId, teamId));
  if (kind === "goalie") return `${textEmoji("pos_g")} ${POSITION_NAMES.G}`;
  if (!ranked.length) return NO_POSITIONS;
  return ranked
    .map(({ position, rank }) =>
      [
        textEmoji(positionEmoji(position, rank > 1)),
        `${POSITION_NAMES[position]} ${RANK_WORDS[rank - 1]}`,
      ]
        .filter(Boolean)
        .join(" "),
    )
    .join(", ");
}

export const NO_POSITIONS = "No positions set";

/** The Positions button of the profile card and of the error that reopens the modal. */
export const positionsButton = (customId = "tm:me:-:ranks") => ({
  type: 2 as const,
  style: 2 as const,
  label: "Positions",
  custom_id: customId,
  emoji: componentEmoji("positions"),
});

/** Whether the player's DMs are blocked: a send failed with a 403 and no Test DM has cleared it. */
export const dmBlocked = (sql: SqlStorage, personId: string) =>
  sql
    .exec(
      "SELECT 1 FROM dm_channels JOIN profiles ON profiles.discord_id = dm_channels.user_id WHERE profiles.person_id = ? AND dm_channels.blocked_at IS NOT NULL",
      personId,
    )
    .toArray().length > 0;

const teamsOf = (sql: SqlStorage, personId: string) =>
  sql
    .exec<{ id: string }>("SELECT id FROM teams WHERE archived_at IS NULL")
    .toArray()
    .filter((team) => teamMemberIds(sql, team.id).includes(personId));
const onATeam = (sql: SqlStorage, personId: string) =>
  teamsOf(sql, personId).length > 0;

/** The member's own suspension lines: what is left and the next game it covers. The web profile reads the same `ownDiscipline`. */
export function disciplineLines(core: Core, personId: string): string[] {
  const now = Math.floor(Date.now() / 1000);
  const zone = settingsOf(core)?.timeZone ?? DEFAULT_TIMEZONE;
  const own = ownDiscipline(core.storage.sql, personId, now, zone);
  if (!own?.suspensions.length) return [];
  const left = own.suspensions.some((row) => row.left === null)
    ? null
    : own.suspensions.reduce((sum, row) => sum + (row.left ?? 0), 0);
  return [
    `${textEmoji("susp_active")} Suspended, ${gamesLeft(left).toLowerCase()}${
      own.next
        ? `, ${escapeMarkdown(own.next.teamName)} vs ${escapeMarkdown(own.next.opponent)} ${dayAndTime(own.next.startsAt, now, zone, "context")}`
        : ""
    }`,
  ];
}

/** The person's own phone, in words, with Change or Add and Clear; only ever built for the person themselves. */
function phoneSection(core: Core, personId: string): ProfileSection {
  const sql = core.storage.sql;
  const guildId = core.storage.kv.get<string>("guild-id") ?? "";
  const number = phoneFor(sql, personId, personId, rankRoles(core));
  const source = phoneSource(sql, personId);
  const by =
    number !== null && source.by && source.by !== "self"
      ? PHONE_SAVED_BY[source.by]
      : null;
  return {
    lines: [
      ...(by ? [by] : []),
      ...(number === null && source.refused ? [PHONE_CLEARED_LINE] : []),
    ],
    card: { phone: number, phoneLines: [] },
    buttons: guildId
      ? [
          ...phoneChangeRow(
            guildId,
            number === null ? undefined : PHONE_CHANGE_LABEL,
          ).components,
          ...(number === null ? [] : phoneClearRow(guildId).components),
        ]
      : [],
  };
}

/** "wing, then center", or nothing while no position is set. */
function playsWords(
  sql: Pick<SqlStorage, "exec">,
  personId: string,
): string | undefined {
  const kind = playerKind(sql, personId, null);
  if (kind === "goalie") return "goal";
  const ranked = rankedPositions(kind, skaterPositions(sql, personId, null));
  return ranked.length
    ? ranked
        .map(({ position }) => POSITION_NAMES[position].toLowerCase())
        .join(", then ")
    : undefined;
}

/** What the team module adds to the profile card: the positions line and button, My Games for a member of a team, and the blocked DMs line with Test DM. */
export function teamProfileSection(
  core: Core,
  personId: string,
  viewerId: string,
): ProfileSection {
  const sql = core.storage.sql;
  const blocked = dmBlocked(sql, personId);
  const link = linkSection(core, personId);
  const phone = personId === viewerId ? phoneSection(core, personId) : null;
  const teamId = sql
    .exec<{ team_id: string | null }>(
      "SELECT team_id FROM people WHERE id = ?",
      personId,
    )
    .toArray()[0]?.team_id;
  const linked = sql
    .exec<{ provider: string; league_ref: string; player_ref: string }>(
      "SELECT provider, league_ref, player_ref FROM player_league_links WHERE person_id = ? AND conflict IS NULL ORDER BY confirmed_at DESC LIMIT 1",
      personId,
    )
    .toArray()[0];
  const row =
    linked &&
    rosterRow(
      sql,
      playerTarget(linked.provider, linked.league_ref, linked.player_ref),
    );
  const [league] = row ? leagueButton(row) : [];
  return {
    card: {
      plays: playsWords(sql, personId),
      club: teamId ? teamClub(core, teamId) : undefined,
      leagueUrl: league && "url" in league ? league.url : undefined,
      phone: phone?.card?.phone,
      phoneLines: phone?.lines ?? [],
    },
    lines: [
      ...(blocked ? [`${textEmoji("dm_blocked")} DMs blocked`] : []),
      ...link.lines,
      ...disciplineLines(core, personId),
    ],
    buttons: [
      positionsButton(),
      ...(onATeam(sql, personId)
        ? [
            {
              type: 2 as const,
              style: 2 as const,
              label: "Next",
              custom_id: "tm:me:-:my-games",
            },
          ]
        : []),
      ...(onATeam(sql, personId)
        ? [
            personId === viewerId
              ? myStatsButton()
              : playerStatsButton(personId),
            ...(personId === viewerId
              ? [
                  leadersButton(),
                  trainingButton(
                    "-",
                    teamsOf(sql, personId).some(
                      (t) => lineupSettings(sql, t.id).honePlusEnabled,
                    ),
                  ),
                ]
              : []),
          ]
        : []),
      ...(blocked
        ? [
            {
              type: 2 as const,
              style: 2 as const,
              label: TEST_DM_SEND,
              custom_id: "tm:me:-:testdm",
            },
          ]
        : []),
      ...(personId === viewerId ? appealButton(core, personId) : []),
      ...(phone?.buttons ?? []),
      ...link.buttons,
    ],
  };
}
