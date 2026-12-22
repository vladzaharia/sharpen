import { GAME_DAY, SYNC_CHECKING } from "../../copy";
import { richMessage, webUrl } from "../../discord-layout";
import { privateMessage } from "../../discord-ui";
import { textEmoji } from "../../emojis";
import { InputError } from "../../errors";
import { escapeMarkdown } from "../../markdown";
import type { MessageRows } from "../../protocol";
import { rankRoles, teamLogo } from "../card";
import type { TeamContext, TeamHandler } from "../discord";
import { gameWho, type Who } from "../games";
import { syncNow } from "./jobs";
import { dashboardLink } from "./offer";

/** Who is pressing the button, as the league jobs read it. */
const whoOf = ({ core, actor, access }: TeamContext): Who =>
  gameWho(core.storage.sql, rankRoles(core), access, actor);

/** Sync Now on a league alert (`tm:alert:<team>:sync`); a refusal is the job layer's own copy. */
export const alertSync: TeamHandler = (context) =>
  syncReply(context, context.target.subject);

/** Sync Now from a game's message (`tm:game:<game>:sync`). */
export const gameSync: TeamHandler = (context) => {
  const game = context.core.storage.sql
    .exec<{ team_id: string }>(
      "SELECT team_id FROM games WHERE id = ?",
      context.target.subject,
    )
    .toArray()[0];
  if (!game) throw new InputError("Game not found");
  return syncReply(context, game.team_id);
};

function syncReply(context: TeamContext, teamId: string): object {
  const { core } = context;
  const team = core.storage.sql
    .exec<{
      name: string;
      logo_emoji_id: string | null;
      logo_emoji_name: string | null;
    }>(
      "SELECT name, logo_emoji_id, logo_emoji_name FROM teams WHERE id = ? AND archived_at IS NULL",
      teamId,
    )
    .toArray()[0];
  if (!team) throw new InputError("Team not found");
  const zone =
    core.storage.kv.get<{ timeZone?: string }>("settings")?.timeZone ??
    "America/Los_Angeles";
  syncNow(core, whoOf(context), teamId, core.syncStatus ?? null, zone);
  const rows: MessageRows = [
    {
      type: 1,
      components: [
        context.access.manager
          ? { type: 2, style: 5, ...dashboardLink(core, teamId) }
          : {
              type: 2,
              style: 5,
              label: GAME_DAY,
              url: webUrl("/apps/gameday"),
            },
      ],
    },
  ];
  return privateMessage(
    richMessage(
      `${textEmoji("sync")} ${teamLogo(team)} ${escapeMarkdown(team.name)}`,
      [SYNC_CHECKING],
      rows,
    ),
  );
}
