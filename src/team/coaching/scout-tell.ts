/**
 * Tells those who hear a game's Captain messages that there is a scouting report to
 * read: one message for each opponent, as a team has one reading of each.
 */

import { enqueueNotice } from "../../core/delivery";
import { clock, dayLabel } from "../../core/game-clock";
import type { Core } from "../../core/module";
import { alert, press } from "../../discord/parts";
import { forServer, webUrl } from "../../discord-layout";
import { currentCa } from "../alerts";
import { standIn } from "../captain/handover-store";

/** Fewer figures than this is "Not enough film": nothing to read. */
export const TOLD = 3;

export function tellScout(
  core: Core,
  { teamId, opponent }: { teamId: string; opponent: string },
  now: number,
) {
  const { sql } = core.storage;
  const next = sql
    .exec<{ at: number; zone: string; name: string }>(
      "SELECT starts_at AS at,time_zone AS zone,opponent AS name FROM games WHERE team_id=? AND opponent_ref=? AND status='scheduled' AND kind IN ('game','playoff') AND archived_at IS NULL AND starts_at>? ORDER BY starts_at LIMIT 1",
      teamId,
      opponent,
      now,
    )
    .toArray()[0];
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
      say: `Scouting report: ${next.name}`,
      note: `${dayLabel(next.at, now, next.zone)}, ${clock(next.at, next.zone)}`,
      buttons: [[press("rally", webUrl(`/apps/gameday/team/hone?${query}`))]],
    });
    for (const userId of heard)
      enqueueNotice(core.storage, {
        id: `hone-scout:${teamId}:${opponent}:${userId}`,
        userId,
        message,
        ring: "captain.today",
        startsAt: next.at,
        module: "team",
      });
  });
}
