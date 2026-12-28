import type { Core } from "../../core/module";
import type { Env } from "../../env";
import { InputError } from "../../errors";
import { admitCamera, answerGoalie } from "./admission";
import { clipLocation, clipStills, expectVideo, jobKey } from "./evidence";
import {
  cameraOptions,
  cameraPermission,
  playerCameraGame,
} from "./goalie-camera";
import { resolvedOpponent } from "./identity";
import {
  privateSession,
  runner,
  videoGames,
  videoOptions,
  withdraw,
} from "./jobs";
import { drainReplayCleanup, retryWithdrawal } from "./replay-cleanup";
import { replayLocation, showsHighlights } from "./replays";
import {
  allowances,
  clipPath,
  mediaPermission,
  type Runtime,
} from "./resources";
import { reviewOrder } from "./review-order";
import { scheduledScout, scoutSchedule, scoutTeams } from "./scout";
import type { StillAsk } from "./stills";
import { receivedPart, uploadOperation } from "./uploads";
import type { RunRequest, VideoDispatch } from "./video-api";
import { type CoachingActor, type HoneData, opponentFor } from "./view";

/** A read-only calendar shortcut. The destination still checks the current
 * viewer and resolves the requested game from its own refreshed options. */
export function eventAction(
  sql: SqlStorage,
  who: CoachingActor,
  env: Runtime,
  game: string,
): HoneData["eventAction"] {
  if (who.admin || who.review || who.readOnly || !game) return;
  try {
    if (!allowances(sql, who, env).upload) return;
    const row = who.staff
      ? videoGames(sql, who).find((g) => g.id === game)
      : playerCameraGame(sql, who, game);
    if (!row) return;
    const seconds = row.ends_at - row.starts_at;
    if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 180 * 60)
      return;
    if (!privateSession(row.kind) && !resolvedOpponent(sql, row)) return;
    return { game: row.id, section: who.staff ? "video" : "camera" };
  } catch {
    // An unavailable media service must not block existing reports.
    return;
  }
}

type Access = () => CoachingActor;
type Task = {
  env: Env;
  core: Core;
  access: Access;
  ctx: DurableObjectState;
  schedule: () => Promise<void>;
};
export type MediaAction =
  | { kind: "clip"; id: string }
  | { kind: "replay"; id: string }
  | { kind: "stills"; asks: StillAsk[] }
  | { kind: "upload"; body: Record<string, unknown> }
  | {
      kind: "goalie";
      body?: Record<string, unknown>;
      gameId?: string;
      sessionId?: string;
    }
  | { kind: "receipt" | "goalieReceipt"; id: string; part: R2UploadedPart };

type Launch = Pick<Task, "access" | "schedule"> & {
  ctx: Pick<DurableObjectState, "waitUntil">;
};
async function launch(
  { ctx, schedule }: Launch,
  env: Env,
  dispatch: VideoDispatch[],
) {
  if (!dispatch.length) return;
  // Reservations and durable tickets exist before the first runner starts.
  await schedule();
  for (const { id, guildId, teamId } of dispatch) {
    const ticket = { guildId, teamId, id };
    ctx.waitUntil(
      runner(env, ticket)
        .start(ticket)
        .catch(() => {}),
    );
  }
}

export async function mediaOperation(
  storage: DurableObjectStorage,
  env: Env,
  who: CoachingActor,
  task: MediaAction,
  context?: Launch,
) {
  const sql = storage.sql;
  expectVideo(!who.review && !who.admin, "Game film is unavailable.");
  if (task.kind === "replay") {
    const replay = replayLocation(sql, who, task.id, () =>
      opponentFor(sql, who.teamId, who.now),
    );
    expectVideo(replay, "Replay unavailable.");
    return { replay } as const;
  }
  if (task.kind === "stills") {
    const rival = () => opponentFor(sql, who.teamId, who.now);
    const clips = task.asks.filter((a) => !a.game);
    const games = new Map<string, StillAsk[]>();
    for (const ask of task.asks)
      if (ask.game)
        games.set(ask.source, [...(games.get(ask.source) ?? []), ask]);
    return {
      stills: {
        clips: clips.length
          ? clipStills(sql, who, who.now, rival(), clips)
          : [],
        games: [...games].flatMap(([id, asks]) => {
          const replay = replayLocation(sql, who, id, rival);
          return replay && showsHighlights(replay) ? [{ asks, replay }] : [];
        }),
      },
    } as const;
  }
  if (task.kind === "clip") {
    const { teamId, personId, staff, now } = who;
    const item =
      jobKey(task.id) &&
      clipLocation(
        sql,
        teamId,
        now,
        personId,
        staff,
        opponentFor(sql, teamId, now),
        task.id,
      );
    expectVideo(item, "Clip unavailable.");
    return {
      key: clipPath(who.guildId, teamId, item.job, item.source),
    } as const;
  }
  const camera = task.kind === "goalie" || task.kind === "goalieReceipt";
  if (camera) cameraPermission(sql, who);
  else mediaPermission(sql, who);
  if (task.kind === "receipt" || task.kind === "goalieReceipt") {
    receivedPart(sql, who, task.id, task.part, camera);
    return { ok: true } as const;
  }
  if (task.kind === "goalie" && !task.body)
    return cameraOptions(storage, who, env, task);
  expectVideo("body" in task && task.body);
  const body = task.body;
  // The operator's active policy is the only source of upload rates.
  expectVideo(!Object.hasOwn(body, "ceiling"), "Refresh before uploading.");
  const finish = camera && body.action === "finish";
  if (finish) expectVideo(context);
  const reply = await uploadOperation(storage, who, env, body, camera);
  if (finish && context) {
    // The R2 write may span a membership or roster change.
    const current = context.access();
    expectVideo(
      current.teamId === who.teamId &&
        current.userId === who.userId &&
        current.staff === who.staff,
    );
    const dispatch = storage.transactionSync(() =>
      admitCamera(storage, current, env, body.id),
    );
    if (dispatch) await launch(context, env, [dispatch]);
  }
  if ("chunk" in reply) return { id: reply.id, chunk: reply.chunk };
  return reply;
}
export async function videoOperation(
  { core, access, ctx, env, schedule }: Task,
  body?: Record<string, unknown>,
  opponent?: string,
  count?: number,
) {
  const { storage } = ctx;
  const { sql } = storage;
  const who = access();
  const { guildId, teamId } = who;
  mediaPermission(sql, who);
  if (!body) {
    if (!opponent) return videoOptions(sql, who, env);
    const result = await scoutSchedule(
      core,
      teamId,
      opponent,
      count ?? 3,
      who.now,
    );
    mediaPermission(sql, access());
    return result;
  }
  if (body.action === "withdraw") {
    storage.transactionSync(() => {
      // The state change also enqueues the job scopes, including upgrades.
      if (!withdraw(sql, who, body.id).length)
        retryWithdrawal(sql, teamId, body.id);
    });
    await schedule();
    ctx.waitUntil(
      drainReplayCleanup(storage, env.HONE_FILM, guildId).then(schedule),
    );
    return { ok: true } as const;
  }
  if (body.action === "goalie") {
    const { dispatch, discard } = storage.transactionSync(() =>
      answerGoalie(storage, who, env, body.id, body.yes),
    );
    // The R2 lifecycle deletes what this delete leaves behind.
    if (discard) await env.HONE_FILM.delete(discard).catch(() => {});
    if (dispatch) await launch({ ctx, schedule, access }, env, [dispatch]);
    return { ok: true } as const;
  }
  if (body.action === "goalie") {
    const { dispatch, discard } = storage.transactionSync(() =>
      answerGoalie(storage, who, env, body.id, body.yes),
    );
    // The R2 lifecycle deletes what this delete leaves behind.
    if (discard) await env.HONE_FILM.delete(discard).catch(() => {});
    if (dispatch) await launch({ ctx, schedule, access }, env, [dispatch]);
    return { ok: true } as const;
  }
  if (body.action !== "preview" && body.action !== "run")
    throw new InputError("Choose a review.");
  const requests = body.requests;
  expectVideo(
    Array.isArray(requests) &&
      requests.length <= 10 &&
      !Object.hasOwn(body, "ceiling"),
  );
  if (body.action === "run")
    expectVideo(
      typeof body.confirmation === "string",
      "Check the video first.",
    );
  const fixtures = (requests as RunRequest[]).map((request) => {
    const fixture = request?.fixture;
    if (fixture?.key === undefined) return undefined;
    const game = scheduledScout(core, teamId, fixture, who.now);
    expectVideo(game, "Schedule changed. Choose the games again.");
    return game;
  });
  const { dispatch, result } = storage.transactionSync(() =>
    reviewOrder(
      storage,
      who,
      env,
      scoutTeams(sql, teamId, env),
      requests,
      body.action === "run" ? body.confirmation : undefined,
      fixtures,
    ),
  );
  await launch({ ctx, schedule, access }, env, dispatch);
  return result;
}
