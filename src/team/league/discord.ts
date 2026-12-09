import { richMessage, webUrl } from "../../discord-layout";
import { privateMessage } from "../../discord-ui";
import { textEmoji } from "../../emojis";
import { InputError } from "../../errors";
import type { MessageRows } from "../../protocol";
import { rankRoles, teamLogo } from "../card";
import type { TeamContext, TeamHandler } from "../discord";
import type { Who } from "../games";
import { personOf } from "../positions";
import { effectiveRank } from "../ranks";
import { syncNow } from "./jobs";

/** Who is pressing the button, as the league jobs read it. */
function whoOf({ core, actor, access }: TeamContext): Who {
  const sql = core.storage.sql;
  const personId = personOf(sql, actor.id);
  const roles = rankRoles(core);
  return {
    access,
    actorId: actor.id,
    rank: (teamId) =>
      personId
        ? effectiveRank(sql, roles, personId, teamId, actor.roles)
        : null,
  };
}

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
        { type: 2, style: 5, label: "Open Dashboard", url: webUrl("/league") },
      ],
    },
  ];
  return privateMessage(
    richMessage(
      `${textEmoji("sync")} ${teamLogo(team)} ${team.name}`,
      ["Checking the league for changes."],
      rows,
    ),
  );
}
