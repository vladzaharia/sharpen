import type { Env } from "../../env";
import { InputError } from "../../errors";
import { sha256Hex } from "../../sha256";
import { lineupSettings } from "../smartmatch/method";
import { scoutLimit } from "./auto-scout";
import { getBudget } from "./budget";
import type { VideoUsage } from "./video-api";
import type { CoachingActor } from "./view";

type Sql = Pick<SqlStorage, "exec">;
export type Runtime = Pick<
  Env,
  | "HONE_PROCESSING"
  | "HONE_LIVEBARN_EMAIL"
  | "HONE_LIVEBARN_PASSWORD"
  | "HONE_OPENAI_API_KEY"
>;

export function mediaPermission(sql: Sql, a: CoachingActor) {
  if (
    !a.staff ||
    a.admin ||
    a.review ||
    !lineupSettings(sql, a.teamId).honePlusEnabled
  )
    throw new InputError("Game film is unavailable.");
}

// The team grant and plan are checked apart from this. Never project a provider
// account balance onto a team or calendar month.
export const filmReady = (env: Runtime) =>
  env.HONE_PROCESSING === "on" && !!env.HONE_OPENAI_API_KEY?.trim();

export const liveBarnAccess = (env: Runtime) =>
  !!(env.HONE_LIVEBARN_EMAIL?.trim() && env.HONE_LIVEBARN_PASSWORD);

export function allowances(sql: Sql, a: CoachingActor, env: Runtime) {
  const active = !a.review && lineupSettings(sql, a.teamId).honePlusEnabled;
  const upload = active && filmReady(env);
  const livebarn = upload && liveBarnAccess(env);
  return { upload, livebarn };
}

/** Only non-monetary usage belongs on a team surface. */
export function videoUsage(
  sql: Sql,
  a: CoachingActor,
  env: Runtime,
): VideoUsage {
  const { upload, livebarn } = allowances(sql, a, env);
  const { teamId, month, spent, held } = getBudget(sql, a.teamId, a.now);
  // A reading of another team's game for its record is none of the team's own.
  const record = sql
    .exec<Record<"footageMinutes" | "downloadMinutes" | "downloads", number>>(
      `SELECT ${["footageMinutes", "downloadMinutes", "downloads"]
        .map(
          (k) =>
            `COALESCE(SUM(json_extract(COALESCE(actual,held),'$.${k}')),0) ${k}`,
        )
        .join()} FROM hone_budget_jobs
      WHERE team_id=? AND month=? AND fixture_id LIKE '["record",%'`,
      teamId,
      month,
    )
    .one();
  const scouting = sql
    .exec<{ games: number; minutes: number }>(
      "SELECT count(*) games,coalesce(sum(minutes),0) minutes FROM hone_scout_reads WHERE team_id=? AND month=?",
      teamId,
      month,
    )
    .one();
  return {
    teamId,
    month,
    enabled: upload,
    upload,
    livebarn,
    ...((livebarn || scouting.games > 0) && {
      scouting: { ...scouting, limit: scoutLimit.minutes },
    }),
    used: {
      footageMinutes:
        spent.footageMinutes + held.footageMinutes - record.footageMinutes,
      downloadMinutes:
        spent.downloadMinutes + held.downloadMinutes - record.downloadMinutes,
      downloads: spent.downloads + held.downloads - record.downloads,
    },
  };
}

export function keyOf(guild: string, team: string) {
  return sha256Hex(new TextEncoder().encode(JSON.stringify([guild, team])));
}
/** A held clip lies apart: what is under `source/` is deleted after a day. */
export const uploadPath = (g: string, t: string, id: string, held?: boolean) =>
  held ? `held/${keyOf(g, t)}/${id}` : `source/${keyOf(g, t)}/${id}`;
export const clipPath = (g: string, t: string, job: string, id: string) =>
  `clips/${keyOf(g, t)}/${job}/${id}.mp4`;
export const stillsPath = (g: string, t: string, job: string, id: string) =>
  `clips/${keyOf(g, t)}/${job}/${id}.stills`;
export const cachePath = (g: string, t: string, job: string) =>
  `candidates/${keyOf(g, t)}/${job}/review.zip`;
