import type { Core } from "../../core/module";
import type { Env } from "../../env";
import { InputError } from "../../errors";
import { admit } from "./admission";
import { clipLocation, expectVideo, jobKey } from "./evidence";
import { runner, videoOptions, withdraw } from "./jobs";
import { clipPath, mediaPermission } from "./resources";
import { scheduledScout, scoutSchedule, scoutTeams } from "./scout";
import { receivedPart, uploadOperation } from "./uploads";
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
  return uploadOperation(storage, who, env, task.body);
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
    const paths = storage.transactionSync(() => withdraw(sql, who, body.id));
    if (paths.length) ctx.waitUntil(env.HONE_FILM.delete(paths));
    return { ok: true } as const;
  }
  if (body.action !== "quote" && body.action !== "run")
    throw new InputError("Choose a review.");
  const fixture = (
    body.request as { fixture?: import("./video-api").ScoutFixture } | undefined
  )?.fixture;
  if (fixture?.key !== undefined)
    expectVideo(
      scheduledScout(core, teamId, fixture, who.now),
      "Schedule changed. Choose the games again.",
    );
  const { dispatch, quote } = storage.transactionSync(() =>
    admit(
      sql,
      who,
      env,
      body.request,
      scoutTeams(sql, teamId, env),
      body.action === "run",
      body.ceiling,
    ),
  );
  if (dispatch) {
    const ticket = { guildId, teamId, id: dispatch.id };
    // Save the outbox wake before the external RPC. The durable ticket makes
    // a dropped acknowledgement safe and starts at most one container.
    await schedule();
    ctx.waitUntil(
      runner(env, ticket)
        .start(ticket)
        .catch(() => {}),
    );
  }
  return quote;
}
