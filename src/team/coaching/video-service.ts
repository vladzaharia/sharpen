import type { Core } from "../../core/module";
import type { Env } from "../../env";
import { InputError } from "../../errors";
import { clipLocation, expectVideo, jobKey } from "./evidence";
import { runner, videoOptions, withdraw } from "./jobs";
import { drainReplayCleanup, retryWithdrawal } from "./replay-cleanup";
import { replayLocation } from "./replays";
import { clipPath, mediaPermission } from "./resources";
import { reviewOrder } from "./review-order";
import { scheduledScout, scoutSchedule, scoutTeams } from "./scout";
import { receivedPart, uploadOperation } from "./uploads";
import type { RunRequest } from "./video-api";
import { type CoachingActor, opponentFor } from "./view";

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
  | { kind: "upload"; body: Record<string, unknown> }
  | { kind: "receipt"; id: string; part: R2UploadedPart };
export async function mediaOperation(
  storage: DurableObjectStorage,
  env: Env,
  who: CoachingActor,
  task: MediaAction,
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
  mediaPermission(sql, who);
  if (task.kind === "receipt") {
    receivedPart(sql, who, task.id, task.part);
    return { ok: true } as const;
  }
  // The operator's active policy is the only source of upload rates.
  expectVideo(
    !Object.hasOwn(task.body, "ceiling"),
    "Refresh before uploading.",
  );
  const reply = await uploadOperation(storage, who, env, task.body);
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
  if (dispatch.length) {
    // All reservations and durable tickets exist before the first runner starts.
    await schedule();
    for (const { id } of dispatch) {
      const ticket = { guildId, teamId, id };
      ctx.waitUntil(
        runner(env, ticket)
          .start(ticket)
          .catch(() => {}),
      );
    }
  }
  return result;
}
