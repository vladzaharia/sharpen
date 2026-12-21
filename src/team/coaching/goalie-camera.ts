import { gameDateTime } from "../../core/game-clock";
import { fixtureSide, jerseyColors } from "../../core/jerseys";
import { isMutationId } from "../../core/ledger";
import { DEFAULT_TIMEZONE } from "../../zones";
import { filmPeople } from "../film";
import type { GameRow } from "../games";
import { playerKind } from "../positions";
import { attendanceAgrees, seatOf } from "../smartmatch/evidence";
import { lineupSettings } from "../smartmatch/method";
import { teamMarks } from "../team-marks";
import type { BudgetRequest } from "./budget";
import { expectVideo } from "./evidence";
import { gameJerseys, jerseyRecords, visiblePlayers } from "./game-jerseys";
import { assignedNumbers, linkedFixture, resolvedOpponent } from "./identity";
import { validColor } from "./replay-print";
import { allowances, type Runtime } from "./resources";
import { cameraWindows } from "./screening";
import type {
  GoalieInput,
  GoalieOptions,
  NumberLink,
  RunRequest,
  RunStatus,
} from "./video-api";
import { type CoachingActor, gameTitle } from "./view";

type Sql = Pick<SqlStorage, "exec">;
export type Camera = GoalieInput & {
  staff: boolean;
  startsAt: number;
  endsAt: number;
};

export function cameraPermission(sql: Sql, who: CoachingActor) {
  expectVideo(
    !who.admin &&
      !who.review &&
      !who.readOnly &&
      (who.staff || !!who.personId) &&
      lineupSettings(sql, who.teamId).honePlusEnabled,
    "Goalie video is unavailable.",
  );
}

// The suite preference does not grant a camera. A dated assignment takes
// precedence over the usual position when the same member plays both.
function games(sql: Sql, a: CoachingActor, game?: string, target?: string) {
  const { teamId, personId, staff, now } = a;
  const person = target ?? (staff ? null : (personId ?? null));
  const rows = sql
    .exec<GameRow & { seat: string | null; keeper: number; corrected: number }>(
      `SELECT g.*,
      (SELECT CASE WHEN count(*)=1 THEN coalesce(e.value->>'$.slot','') WHEN count(*)>1 THEN '' END
       FROM rosters r JOIN json_each(CASE WHEN json_valid(r.published_slots) THEN r.published_slots END) e
       WHERE r.game_id=g.id AND r.state='published' AND e.type='object' AND e.value->>'$.personId'=?2) seat,
      (EXISTS(SELECT 1 FROM sub_asks s JOIN sub_ask_people h ON h.ask_id=s.id WHERE s.game_id=g.id AND s.kind='goalie' AND h.person_id=?2 AND h.state='accepted')
        OR EXISTS(SELECT 1 FROM hone_jobs j JOIN hone_numbers n ON n.job=j.id WHERE j.team_id=?1 AND j.game_id=g.id AND j.state IN ('reserved','running','complete')
            AND n.person_id=?2 AND n.goalie=1 AND n.disputed=0 AND j.starts_at=g.starts_at)) keeper,
      EXISTS(SELECT 1 FROM team_audit t WHERE t.team_id=?1 AND t.person_id=?2 AND t.subject='film-correction' AND t.after=g.id) corrected
    FROM games g LEFT JOIN attendance a ON a.game_id=g.id AND a.person_id=?2
    WHERE g.team_id=?1 AND (?3 IS NULL OR g.id=?3) AND g.kind IN ('game','playoff','practice')
      AND g.status IN ('final','scheduled') AND g.archived_at IS NULL
      AND g.ends_at<=?4 AND g.starts_at>=?5 AND g.ends_at-g.starts_at BETWEEN 1 AND 10800
      AND ${attendanceAgrees} ORDER BY g.starts_at DESC,g.id LIMIT 80`,
      teamId,
      person,
      game ?? null,
      now,
      now - 180 * 86400,
    )
    .toArray();
  if (!person || !rows.length) return rows;
  const usual = playerKind(sql, person, teamId) === "goalie";
  const byGame = jerseyRecords(
    sql,
    teamId,
    JSON.stringify(rows.map((g) => g.id)),
  );
  return rows.filter((g) => {
    if (g.corrected || (g.seat !== null && seatOf(g.seat).type !== "G"))
      return false;
    const dated = byGame.get(g.id) ?? [];
    if (
      dated.some(
        (r) =>
          r.other === person || (r.person === person && r.role !== "goalie"),
      )
    )
      return false;
    return (
      staff ||
      usual ||
      g.seat !== null ||
      !!g.keeper ||
      dated.some((r) => r.person === person && r.role === "goalie")
    );
  });
}

function eligiblePlayer(
  sql: Sql,
  a: CoachingActor,
  game: GameRow,
  personId: string,
) {
  return (
    filmPeople(sql, game).has(personId) &&
    visiblePlayers(sql, a.userId, [personId]).has(personId)
  );
}

export function playerCameraGame(sql: Sql, a: CoachingActor, id: string) {
  cameraPermission(sql, a);
  if (a.staff || !a.personId) return;
  // The destination selects from the bounded list, even if a direct upload
  // could still finish for a game that has since fallen out of that list.
  const game = games(sql, a).find((g) => g.id === id);
  if (game && eligiblePlayer(sql, a, game, a.personId)) return game;
}

export function cameraOptions(
  sql: Sql,
  who: CoachingActor,
  env: Runtime,
): GoalieOptions {
  cameraPermission(sql, who);
  const { teamId, personId, staff } = who;
  const rows = games(sql, who);
  const choices = gameJerseys(
    sql,
    who,
    rows.map((g) => g.id),
  );
  const colors = teamMarks(sql, [teamId]).get(teamId)?.jerseyColors;
  const clips = sql
    .exec<{
      id: string;
      gameId: string;
      personId: string;
      offset: number;
      seconds: number;
      state: RunStatus;
      seen: number;
    }>(
      `WITH valid AS (${assignedNumbers()})
    SELECT j.id,j.game_id gameId,v.person_id personId,j.request->>'$.feeds[0].offset' offset,j.request->>'$.feeds[0].seconds' seconds,j.state,
      EXISTS(SELECT 1 FROM hone_clips c JOIN hone_reads r ON r.clip=c.id WHERE c.job=j.id AND r.jersey=v.number AND r.observed IS NOT NULL) seen
      FROM hone_jobs j JOIN games g ON g.id=j.game_id JOIN valid v ON v.job=j.id
      WHERE j.team_id=?1 AND j.request->>'$.goalieCamera' IS NOT NULL AND j.state<>'withdrawn'
        AND (?2 OR v.person_id=?3) AND v.goalie=1 AND ${linkedFixture}
      ORDER BY j.created DESC,j.id LIMIT 32`,
      teamId,
      Number(staff),
      personId ?? null,
    )
    .toArray();
  const visible = new Set(rows.map((g) => g.id));
  return {
    teamId,
    upload: allowances(sql, who, env).upload,
    ...(!staff && { self: personId }),
    ...(colors && { colors }),
    games: rows.map((g) => {
      const players = choices
        .get(g.id)
        ?.flatMap(({ player }) =>
          player.role === "goalie" && (staff || player.personId === personId)
            ? [player]
            : [],
        );
      return {
        id: g.id,
        opponent: gameTitle(g),
        startsAt: g.starts_at,
        endsAt: g.ends_at,
        rink: g.rink,
        kind: g.kind,
        side: fixtureSide(g),
        ...(players?.length && { players }),
      };
    }),
    clips: clips
      .filter((c) => visible.has(c.gameId))
      .map(({ seen, ...clip }) => ({ ...clip, reviewed: !!seen })),
  };
}

// Reconfirm the same player, team, clock and sweater at reservation. A net
// feed cannot add another player, choose a provider or request scouting.
export function cameraInput(sql: Sql, a: CoachingActor, raw: unknown): Camera {
  cameraPermission(sql, a);
  const input = raw as GoalieInput;
  expectVideo(
    input &&
      typeof input.gameId === "string" &&
      typeof input.personId === "string" &&
      (a.staff || input.personId === a.personId),
    "Choose your own goalie footage.",
  );
  const { gameId, offset, seconds, personId, number, expectedSide } = input;
  const g = games(sql, a, gameId, personId)[0];
  expectVideo(
    g && eligiblePlayer(sql, a, g, personId),
    "Choose a completed goalie game or practice.",
  );
  const duration = g.ends_at - g.starts_at;
  expectVideo(
    Number.isSafeInteger(offset) &&
      offset >= -1800 &&
      offset < duration &&
      Number.isSafeInteger(seconds) &&
      seconds > 0 &&
      seconds <= 14400 &&
      seconds + offset > 0 &&
      seconds + offset <= duration + 1800,
    "Check the clip start and duration.",
  );
  const practice = g.kind === "practice";
  expectVideo(
    Number.isInteger(number) &&
      number >= 0 &&
      number <= 99 &&
      (practice ? validColor(input.color) : input.color === undefined),
    "Check the goalie sweater.",
  );
  const colors = practice ? undefined : jerseyColors(input.colors);
  expectVideo(
    practice
      ? expectedSide === "home"
      : (expectedSide === "home" || expectedSide === "away") &&
          expectedSide === (fixtureSide(g) ?? expectedSide) &&
          resolvedOpponent(sql, g) &&
          colors &&
          Object.values(colors.home).sort().join() !==
            Object.values(colors.away).sort().join(),
    "Check both teams and jersey colors.",
  );
  const roster =
    jerseyRecords(sql, a.teamId, JSON.stringify([gameId])).get(gameId) ?? [];
  expectVideo(
    !roster.some(
      (r) =>
        r.other === personId ||
        (r.person === personId
          ? r.role !== "goalie" || (r.number !== null && r.number !== number)
          : r.number === number),
    ),
    "Check the goalie and jersey on the game sheet.",
  );
  const camera: Camera = {
    staff: a.staff,
    gameId,
    startsAt: g.starts_at,
    endsAt: g.ends_at,
    personId,
    offset,
    seconds,
    number,
    expectedSide,
    ...(practice ? { color: input.color } : { colors }),
  };
  // Even a team-only rink review with no sweater assignments fixes the side.
  const prior = sql
    .exec<{
      person_id: string | null;
      number: number | null;
      color: number | null;
      goalie: number | null;
      disputed: number | null;
      camera: string | null;
      start: number;
      end: number;
      side: string;
    }>(
      `SELECT n.person_id,n.number,n.color,n.goalie,n.disputed,j.request->>'$.goalieCamera' camera,j.our_side side,
      j.request->>'$.feeds[0].offset' start,(j.request->>'$.feeds[0].offset')+(j.request->>'$.feeds[0].seconds') end
     FROM hone_jobs j LEFT JOIN hone_numbers n ON n.job=j.id
     WHERE j.team_id=? AND j.game_id=? AND j.state IN('complete','reserved','running','uncertain')`,
      a.teamId,
      gameId,
    )
    .toArray();
  for (const p of prior) {
    const same = p.person_id === personId;
    const matching = p.number === number && p.color === (input.color ?? 0);
    expectVideo(
      p.side === expectedSide &&
        (same ? matching && p.goalie && !p.disputed : !matching),
      "Check the goalie and jersey on the existing review.",
    );
    expectVideo(
      !same || !p.camera || p.end <= offset || offset + seconds <= p.start,
      "A goalie clip already covers this time.",
    );
  }
  return camera;
}

export function remainingGames(now: number, own: boolean) {
  const date = gameDateTime(now, DEFAULT_TIMEZONE);
  return Math.max(
    1,
    Math.ceil(((date.daysInMonth - date.day + 1) / 7) * (own ? 1 : 3.5)),
  );
}

export function cameraBudget(
  a: CoachingActor,
  id: string,
  camera: Camera,
): BudgetRequest {
  const windows = cameraWindows(camera, camera.endsAt - camera.startsAt);
  return {
    teamId: a.teamId,
    jobId: id,
    fixtureId: JSON.stringify(["goalie", id]),
    level: "own",
    minutes: Math.ceil(camera.seconds / 60),
    downloads: 0,
    feeds: 1,
    gamesRemaining: remainingGames(a.now, true),
    screenWindows: windows,
    rankedClips: Math.min(12, windows),
  };
}

export function cameraRequest(
  sql: Sql,
  who: CoachingActor,
  id: unknown,
): { request: RunRequest; camera: Camera } | undefined {
  cameraPermission(sql, who);
  expectVideo(isMutationId(id));
  const row = sql
    .exec<{ camera: string; job: string | null }>(
      "SELECT goalie_camera camera,job FROM hone_uploads WHERE team_id=? AND owner=? AND id=? AND goalie_camera IS NOT NULL",
      who.teamId,
      who.userId,
      id,
    )
    .toArray()[0];
  expectVideo(row, "Upload unavailable.");
  const raw = row.camera;
  // A receipt outlives the browser, including an aborted response.
  if (row.job === id) return;
  const camera = cameraInput(sql, who, JSON.parse(raw));
  expectVideo(
    raw === JSON.stringify(camera),
    "This game changed. Choose the clip again.",
  );
  const {
    gameId,
    offset,
    seconds,
    personId,
    number,
    color,
    expectedSide,
    colors,
  } = camera;
  const goalie: NumberLink = {
    personId,
    number,
    goalie: true,
    ...(color !== undefined && { color }),
  };
  return {
    camera,
    request: {
      id,
      gameId,
      level: "own",
      assignment: { expectedSide, colors, numbers: [goalie] },
      feeds: [{ id, angle: "goalie", offset, seconds }],
    },
  };
}
