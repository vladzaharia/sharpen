/**
 * Tells those who hear a game's Captain messages that there is a scouting report to
 * read: one message for each opponent, as a team has one reading of each.
 */

import { enqueueNotice } from "../../core/delivery";
import { clock, dayLabel } from "../../core/game-clock";
import type { Core } from "../../core/module";
import { alert, name, press } from "../../discord/parts";
import { forServer, webUrl } from "../../discord-layout";
import { currentCa } from "../alerts";
import { standIn } from "../captain/handover-store";
import type { GameRow } from "../games";
import { resolvedOpponent } from "./identity";

/** Fewer figures than this is "Not enough film": nothing to read. */
export const TOLD = 3;

export function tellScout(
  core: Core,
  { teamId, opponent }: { teamId: string; opponent: string },
  now: number,
) {
  const { sql } = core.storage;
  const next = sql
    .exec<GameRow>(
      "SELECT * FROM games WHERE team_id=? AND status='scheduled' AND kind IN ('game','playoff') AND archived_at IS NULL AND starts_at>? ORDER BY starts_at,id",
      teamId,
      now,
    )
    .toArray()
    .find((game) => resolvedOpponent(sql, game) === opponent);
  if (!next) return;
  const ranked = currentCa(core, teamId);
  const captains = ranked.filter((one) => one.rank === "captain");
  const heard = new Set(
    (captains.length ? captains : ranked).map(
      (one) => standIn(sql, teamId, one, ranked, now).discordId,
    ),
  );
  forServer(core.storage, () => {
    const query = new URLSearchParams({
      team: teamId,
      section: "scouting",
      detail: opponent,
    });
    const message = alert({
      say: `Scouting report: ${name(next.opponent ?? "")}`,
      note: `${dayLabel(next.starts_at, now, next.time_zone)}, ${clock(next.starts_at, next.time_zone)}`,
      buttons: [[press("rally", webUrl(`/apps/gameday/team/hone?${query}`))]],
    });
    for (const userId of heard)
      enqueueNotice(core.storage, {
        id: `hone-scout:${teamId}:${opponent}:${userId}`,
        userId,
        message,
        ring: "captain.today",
        startsAt: next.starts_at,
        module: "team",
      });
  });
}
