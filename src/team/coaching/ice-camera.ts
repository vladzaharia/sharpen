import { type IceEvent, iceEvents } from "../../stick-puck/film-calendar";
import { teamMembership } from "../league/matching";
import { expectVideo } from "./evidence";
import { visiblePlayers } from "./game-jerseys";
import { iceAccess } from "./ice-source";
import { iceCameraSql } from "./ice-sql";
import type { CameraSession } from "./video-api";
import type { CoachingActor } from "./view";

type Sql = Pick<SqlStorage, "exec">;

function snapshot({
  id,
  kind,
  startsAt,
  endsAt,
  venue,
  surface,
}: IceEvent): CameraSession {
  return { id, kind, startsAt, endsAt, venue, surface };
}

export const UNCONFIRMED_GOALIE = "A Captain can confirm you as a goalie.";

// Team credits follow a goalie position someone else set. A player's own
// answer alone reads "self".
export function goalieKind(sql: Sql, personId: string, teamId: string) {
  const [row] = sql
    .exec<{ kind: string; source: string }>(
      "SELECT kind, source FROM player_kinds WHERE person_id = ? AND team_id IN (?, '') ORDER BY team_id = '' LIMIT 1",
      personId,
      teamId,
    )
    .toArray();
  if (row?.kind !== "goalie") return null;
  return row.source === "self" ? "self" : "confirmed";
}

// Keep a completed clip reachable after a listing expires. Its receipt
// grants neither a new upload nor access to another goalie's clips.
export function iceCameras(
  sql: Sql,
  a: CoachingActor,
  events: IceEvent[],
  upload: boolean,
) {
  const result = new Map<string, { session: CameraSession; upload: boolean }>();
  const assigned = new Set<string>();
  for (const row of sql.exec<{ session: string; eligible: number }>(
    `
    SELECT DISTINCT json_extract(j.request,'$.cameraSession') session,
      j.state IN ('reserved','running','complete') eligible
    FROM hone_jobs j JOIN hone_numbers n ON n.job=j.id JOIN people p ON p.id=n.person_id
    WHERE j.team_id=? AND j.game_id IS NULL AND j.state<>'withdrawn'
      AND j.starts_at>=? AND j.ends_at<=? AND n.goalie=1 AND n.disputed=0 AND p.merged_into IS NULL
      AND (? OR n.person_id=?) AND ${iceCameraSql}`,
    a.teamId,
    a.now - 180 * 86400,
    a.now,
    Number(a.staff),
    a.personId ?? null,
  )) {
    const session = JSON.parse(row.session) as CameraSession;
    result.set(session.id, { session, upload: false });
    if (row.eligible) assigned.add(session.id);
  }
  if (upload) {
    const usual =
      a.staff ||
      (a.personId && goalieKind(sql, a.personId, a.teamId) === "confirmed");
    for (const event of events) {
      if (usual || assigned.has(event.id))
        result.set(event.id, { session: snapshot(event), upload: true });
    }
  }
  return result;
}

export function listedCamera(
  storage: DurableObjectStorage,
  a: CoachingActor,
  id: string,
  personId: string,
) {
  const { sql } = storage;
  iceAccess(sql, a);
  const events = iceEvents({ storage }, a.userId, a.now).filter(
    (e) => e.id === id,
  );
  const camera = iceCameras(sql, a, events, true).get(id);
  if (
    !camera &&
    !a.staff &&
    a.personId &&
    goalieKind(sql, a.personId, a.teamId) === "self"
  )
    expectVideo(false, UNCONFIRMED_GOALIE);
  expectVideo(
    camera?.upload &&
      (personId === a.personId ||
        (a.staff &&
          teamMembership(sql, a.teamId).some(
            (m) => m.personId === personId,
          ))) &&
      visiblePlayers(sql, a.userId, [personId]).has(personId),
    "Choose a completed goalie session.",
  );
  return camera.session;
}
