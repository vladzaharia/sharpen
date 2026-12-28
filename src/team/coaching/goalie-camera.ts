import { fixtureSide, jerseyColors } from "../../core/jerseys";
import { isMutationId } from "../../core/ledger";
import { goalieVideoCredits } from "../../credits/catalog";
import { creditBalance } from "../../credits/ledger";
import { iceEvents } from "../../stick-puck/film-calendar";
import { filmPeople } from "../film";
import type { GameRow } from "../games";
import { attendanceAgrees, seatOf } from "../smartmatch/evidence";
import { lineupSettings } from "../smartmatch/method";
import { teamMarks } from "../team-marks";
import type { BudgetRequest } from "./budget";
import { inSession } from "./camera-clock";
import { expectVideo } from "./evidence";
import { filmPlans } from "./film-limits";
import { checkForgotten } from "./forgotten";
import { gameJerseys, jerseyRecords, visiblePlayers } from "./game-jerseys";
import {
  goalieKind,
  iceCameras,
  listedCamera,
  UNCONFIRMED_GOALIE,
} from "./ice-camera";
import { iceReviewSql } from "./ice-sql";
import { assignedNumbers, linkedFixture, opponentSql } from "./identity";
import { validColor } from "./replay-print";
import { allowances, type Runtime } from "./resources";
import { cameraWindows } from "./screening";
import type {
  CameraSession,
  GoalieInput,
  GoalieOptions,
  NumberLink,
  RunRequest,
  RunStatus,
} from "./video-api";
import { runDetail, runDetailSql } from "./video-status";
import { type CoachingActor, gameTitle } from "./view";

type Sql = Pick<SqlStorage, "exec">;
export type Camera = GoalieInput & {
  session?: CameraSession;
  staff: boolean;
  startsAt: number;
  endsAt: number;
  /** Waits for a Captain: the goalie position is only the player's own answer. */
  held?: true;
};

/** How long a held clip waits for a Captain. */
export const HELD_FOR = 7 * 86400;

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
function games(
  sql: Sql,
  a: CoachingActor,
  game?: string,
  target?: string,
  // Their own word counts as well, for a clip that will wait for a Captain.
  claimed?: boolean,
) {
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
      AND (g.kind='practice' OR (${opponentSql}) IS NOT NULL)
      AND ${attendanceAgrees} ORDER BY g.starts_at DESC,g.id LIMIT 80`,
      teamId,
      person,
      game ?? null,
      now,
      now - 180 * 86400,
    )
    .toArray();
  if (!person || !rows.length) return rows;
  const kind = goalieKind(sql, person, teamId);
  const usual = kind === "confirmed" || (claimed && kind === "self");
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
  const game = games(sql, a, undefined, undefined, true).find(
    (g) => g.id === id,
  );
  if (game && eligiblePlayer(sql, a, game, a.personId)) return game;
}

export function cameraDates(sql: Sql, who: CoachingActor, env?: Runtime) {
  if (
    !env ||
    who.admin ||
    who.review ||
    who.readOnly ||
    (!who.staff && !who.personId) ||
    !allowances(sql, who, env).upload
  )
    return [];
  return games(sql, who, undefined, undefined, !who.staff);
}

export function cameraOptions(
  storage: DurableObjectStorage,
  who: CoachingActor,
  env: Runtime,
  { gameId, sessionId }: { gameId?: string; sessionId?: string } = {},
): GoalieOptions {
  const { sql } = storage;
  cameraPermission(sql, who);
  const { teamId, personId, staff } = who;
  const { upload } = allowances(sql, who, env);
  const ice = sessionId !== undefined;
  expectVideo(!ice || gameId === undefined, "Choose one session.");
  const camera = ice
    ? iceCameras(
        sql,
        who,
        iceEvents({ storage }, who.userId, who.now),
        upload,
      ).get(sessionId)
    : undefined;
  const rows = ice
    ? []
    : games(sql, who, gameId, undefined, !staff).filter(
        (g) =>
          gameId === undefined ||
          staff ||
          (personId && eligiblePlayer(sql, who, g, personId)),
      );
  if (
    upload &&
    !staff &&
    personId &&
    (ice ? !camera : !rows.length) &&
    goalieKind(sql, personId, teamId) === "self"
  )
    expectVideo(false, UNCONFIRMED_GOALIE);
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
      waiting: number;
      partial: number;
      seen: number;
    }>(
      `WITH valid AS (${assignedNumbers()})
    SELECT j.id,coalesce(j.game_id,${iceReviewSql}) gameId,v.person_id personId,j.request->>'$.feeds[0].offset' offset,j.request->>'$.feeds[0].seconds' seconds,j.state,${runDetailSql},
      EXISTS(SELECT 1 FROM hone_clips c JOIN hone_reads r ON r.clip=c.id WHERE c.job=j.id AND r.jersey=v.number AND r.observed IS NOT NULL) seen
      FROM hone_jobs j LEFT JOIN games g ON g.id=j.game_id JOIN valid v ON v.job=j.id
      WHERE j.team_id=?1 AND j.request->>'$.goalieCamera' IS NOT NULL AND j.state<>'withdrawn'
        AND (?2 OR v.person_id=?3) AND v.goalie=1 AND ${linkedFixture}
        AND ((?4 IS NULL AND j.game_id IS NOT NULL AND (?5 IS NULL OR j.game_id=?5))
          OR (j.game_id IS NULL AND j.request->>'$.cameraSession.id'=?4))
      ORDER BY j.created DESC,j.id LIMIT 32`,
      teamId,
      Number(staff),
      personId ?? null,
      sessionId ?? null,
      gameId ?? null,
    )
    .toArray();
  const visible = new Set(rows.map((g) => g.id));
  const held =
    !staff && !ice
      ? heldRows(sql, teamId, who.now - 2 * HELD_FOR, who.userId).flatMap(
          ({ id, held, created, camera }) =>
            camera.gameId && visible.has(camera.gameId)
              ? [
                  {
                    id,
                    gameId: camera.gameId,
                    offset: camera.offset,
                    seconds: camera.seconds,
                    state:
                      held === "waiting" && created >= who.now - HELD_FOR
                        ? ("waiting" as const)
                        : ("no" as const),
                  },
                ]
              : [],
        )
      : [];
  return {
    teamId,
    upload: ice
      ? !!camera?.upload
      : upload && (gameId === undefined || rows.length === 1),
    ...(camera && { session: camera.session }),
    ...(held.length && { held }),
    ...(!staff && { self: personId }),
    ...(!ice && colors && { colors }),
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
      .filter((c) => (ice ? !!camera : visible.has(c.gameId)))
      .map(({ seen, waiting, partial, ...clip }) => ({
        ...clip,
        ...runDetail({ waiting, partial }),
        reviewed: !!seen,
      })),
  };
}

// Reconfirm the same player, team, clock and sweater at reservation. A net
// feed cannot add another player, choose a provider or request scouting.
export function cameraInput(
  storage: DurableObjectStorage,
  a: CoachingActor,
  raw: unknown,
): Camera {
  const { sql } = storage;
  cameraPermission(sql, a);
  const input = raw as GoalieInput;
  expectVideo(
    input &&
      ((typeof input.gameId === "string" && input.sessionId === undefined) ||
        (typeof input.sessionId === "string" &&
          /^[a-f0-9]{32}$/.test(input.sessionId) &&
          input.gameId === undefined)) &&
      typeof input.personId === "string" &&
      (a.staff || input.personId === a.personId),
    "Choose your own goalie footage.",
  );
  const { gameId, sessionId, offset, seconds, personId, number, expectedSide } =
    input;
  const session = sessionId
    ? listedCamera(storage, a, sessionId, personId)
    : undefined;
  let g = gameId ? games(sql, a, gameId, personId)[0] : undefined;
  // A game whose only proof of the position is the player's own answer.
  let held = false;
  if (
    !session &&
    !g &&
    !a.staff &&
    goalieKind(sql, personId, a.teamId) === "self"
  ) {
    g = gameId ? games(sql, a, gameId, personId, true)[0] : undefined;
    held = !!g;
    expectVideo(held, UNCONFIRMED_GOALIE);
  }
  expectVideo(
    session || (g && eligiblePlayer(sql, a, g, personId)),
    "Choose a completed goalie session.",
  );
  const source = session
    ? {
        sessionId: session.id,
        session,
        startsAt: session.startsAt,
        endsAt: session.endsAt,
      }
    : g && { gameId: g.id, startsAt: g.starts_at, endsAt: g.ends_at };
  expectVideo(source);
  const { startsAt, endsAt } = source;
  const duration = endsAt - startsAt;
  expectVideo(
    (input.syncMs === undefined ||
      (Number.isSafeInteger(input.syncMs) && Math.abs(input.syncMs) <= 500)) &&
      Number.isSafeInteger(offset) &&
      inSession(offset, seconds, duration) &&
      inSession(offset + (input.syncMs ?? 0) / 1000, seconds, duration),
    "Check the clip start and duration.",
  );
  const practice = !!session || g?.kind === "practice";
  expectVideo(
    Number.isInteger(number) &&
      number >= 0 &&
      number <= 99 &&
      (practice ? validColor(input.color) : input.color === undefined),
    "Check the goalie sweater.",
  );
  checkForgotten(sql, a.userId, [{ personId, number }]);
  const colors = practice ? undefined : jerseyColors(input.colors);
  expectVideo(
    practice
      ? expectedSide === "home"
      : g &&
          (expectedSide === "home" || expectedSide === "away") &&
          expectedSide === (fixtureSide(g) ?? expectedSide) &&
          colors &&
          Object.values(colors.home).sort().join() !==
            Object.values(colors.away).sort().join(),
    "Check both teams and jersey colors.",
  );
  const roster = gameId
    ? (jerseyRecords(sql, a.teamId, JSON.stringify([gameId])).get(gameId) ?? [])
    : [];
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
    ...source,
    ...(input.syncMs && { syncMs: input.syncMs }),
    personId,
    offset,
    seconds,
    number,
    expectedSide,
    ...(practice ? { color: input.color } : { colors }),
    ...(held && { held: true as const }),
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
     WHERE j.team_id=? AND (j.game_id=? OR (j.game_id IS NULL AND j.request->>'$.cameraSession.id'=?))
       AND j.state IN('complete','reserved','running','uncertain')`,
      a.teamId,
      gameId ?? null,
      sessionId ?? null,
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
    profile: filmPlans.skills.profile,
    screenWindows: windows,
    rankedClips: Math.min(12, windows),
  };
}

export function cameraRequest(
  storage: DurableObjectStorage,
  who: CoachingActor,
  id: unknown,
): { request: RunRequest; camera: Camera } | undefined {
  const { sql } = storage;
  cameraPermission(sql, who);
  expectVideo(isMutationId(id));
  const row = sql
    .exec<{ camera: string; job: string | null; held: string | null }>(
      "SELECT goalie_camera camera,job,held FROM hone_uploads WHERE team_id=? AND owner=? AND id=? AND goalie_camera IS NOT NULL",
      who.teamId,
      who.userId,
      id,
    )
    .toArray()[0];
  expectVideo(row, "Upload unavailable.");
  const raw = row.camera;
  // A receipt outlives the browser, including an aborted response.
  // A held clip has no job and no budget until a Captain says yes.
  if (row.job === id || (row.held && row.held !== "yes")) return;
  const camera = cameraInput(storage, who, JSON.parse(raw));
  expectVideo(
    raw === JSON.stringify(camera),
    "This session changed. Choose the clip again.",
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
      feeds: [
        {
          id,
          angle: "goalie",
          offset,
          seconds,
          ...(row.held && { held: true as const }),
        },
      ],
    },
  };
}

/** What waits for a Captain, or with `owner` also what was refused them, newest first. */
function heldRows(sql: Sql, teamId: string, since: number, owner?: string) {
  return sql
    .exec<{ id: string; held: string; created: number; camera: string }>(
      `SELECT id,held,created,goalie_camera camera FROM hone_uploads
       WHERE team_id=?1 AND (?2 IS NULL OR owner=?2) AND (held='waiting' OR (held='no' AND ?2 IS NOT NULL))
         AND completed IS NOT NULL AND created>=?3 ORDER BY created DESC,id LIMIT 24`,
      teamId,
      owner ?? null,
      since,
    )
    .toArray()
    .map((row) => ({ ...row, camera: JSON.parse(row.camera) as Camera }));
}

/** What a Captain or an Alternate is asked: who was in goal. */
export function goalieAsks(sql: Sql, a: CoachingActor) {
  if (!a.staff || a.admin || a.review || a.readOnly) return [];
  const rows = heldRows(sql, a.teamId, a.now - HELD_FOR).filter(
    (row) => row.held === "waiting" && row.camera.personId,
  );
  if (!rows.length) return [];
  const seen = visiblePlayers(
    sql,
    a.userId,
    rows.map((row) => row.camera.personId),
  );
  const left = Math.max(
    0,
    creditBalance(sql, { teamId: a.teamId, userId: null }, a.now).available,
  );
  const { name: team } = sql
    .exec<{ name: string }>("SELECT name FROM teams WHERE id=?", a.teamId)
    .one();
  return rows.flatMap(({ id, camera }) => {
    // A game that is gone is not asked about.
    const [game] = sql
      .exec<{ kind: string; opponent: string; startsAt: number }>(
        `SELECT kind,opponent,starts_at startsAt FROM games
         WHERE id=? AND team_id=? AND archived_at IS NULL AND status IN ('final','scheduled')`,
        camera.gameId,
        a.teamId,
      )
      .toArray();
    if (!game) return [];
    const [person] = sql
      .exec<{ name: string }>(
        "SELECT name FROM people WHERE id=?",
        camera.personId,
      )
      .toArray();
    if (!person || !seen.has(camera.personId)) return [];
    const credits = goalieVideoCredits(camera.seconds);
    return [
      {
        id,
        name: person.name,
        number: camera.number,
        seconds: camera.seconds,
        credits,
        left,
        team,
        game: game.opponent.trim() ? `vs ${gameTitle(game)}` : gameTitle(game),
        startsAt: game.startsAt,
      },
    ];
  });
}
