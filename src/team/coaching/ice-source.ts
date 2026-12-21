import { KIND_NAMES } from "../../copy";
import type { Core } from "../../core/module";
import { isReviewGuild } from "../../core/review-scope";
import { InputError } from "../../errors";
import type { IceEvent } from "../../stick-puck/film-calendar";
import { teamBroken, teamOn } from "../discord-controls";
import { personOf } from "../positions";
import { teamAccount } from "../ranks";
import { lineupSettings } from "../smartmatch/method";
import type { RunRequest } from "./video-api";
import type { CoachingActor } from "./view";

type Sql = Pick<SqlStorage, "exec">;

// Only the member's own Going receipt can suggest wearing a team jersey.
// Going itself neither authorizes spending nor identifies the wearer.
export function suggestSweater(
  core: Core,
  guildId: string | undefined,
  userId: string,
  roles: string[] | undefined,
) {
  if (
    !guildId ||
    !roles ||
    isReviewGuild(guildId) ||
    !teamOn(core) ||
    teamBroken(core)
  )
    return false;
  const { sql } = core.storage;
  const person = personOf(sql, userId);
  if (!person) return false;
  for (const { team_id } of sql.exec<{ team_id: string }>(
    `SELECT team_id FROM team_hone h JOIN teams t ON t.id=h.team_id
      WHERE h.plus_granted=1 AND h.plus_enabled=1 AND t.archived_at IS NULL`,
  )) {
    if (
      lineupSettings(sql, team_id).honePlusEnabled &&
      teamAccount(sql, person, team_id, roles)
    )
      return true;
  }
  return false;
}

// The caller has already authenticated the appropriate Stride or Rally
// seat. This deliberately grants no upload, team film or scouting access.
export function iceAccess(sql: Sql, a: CoachingActor) {
  if (
    a.admin ||
    a.review ||
    a.readOnly ||
    !lineupSettings(sql, a.teamId).honePlusEnabled ||
    !sql
      .exec("SELECT 1 FROM teams WHERE id=? AND archived_at IS NULL", a.teamId)
      .toArray().length
  )
    throw new InputError("Open ice is unavailable.");
}

export function iceRequest(id: string, event: IceEvent): RunRequest {
  return {
    id,
    level: "own",
    recording: { venue: event.venue, surface: event.surface, view: "pano" },
    feeds: [],
    assignment: { expectedSide: "home", numbers: [] },
  };
}

export function iceFixture(
  event: Pick<IceEvent, "id" | "kind" | "venue" | "startsAt" | "endsAt">,
  id: string,
  name: string,
) {
  return {
    sessionId: event.id,
    rink: event.venue,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    kind: event.kind === "drop-in" ? "scrimmage" : "practice",
    home: { id: JSON.stringify(["local", id]), name },
    away: {
      id: JSON.stringify(["ice", event.id]),
      name: KIND_NAMES[event.kind],
    },
    side: "home" as const,
  };
}
