import type { Env } from "../../env";
import { InputError } from "../../errors";
import { sha256Hex } from "../../sha256";
import { lineupSettings } from "../smartmatch/method";
import { type BudgetConfig, budgetMonth, getBudget } from "./budget";
import { checkedConfig, providerRates } from "./budget-pricing";
import type { VideoUsage } from "./video-api";
import type { CoachingActor } from "./view";

type Sql = Pick<SqlStorage, "exec">;
export type Runtime = Pick<
  Env,
  | "HONE_VIDEO_POLICY"
  | "HONE_PROCESSING"
  | "HONE_LIVEBARN_TOKEN"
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

// The team grant and plan apply independently of optional recording rates.
// Never project a provider account balance onto a team or calendar month.
export function filmRates(
  env: Runtime,
  guild: string,
  team: string,
  now: number,
) {
  if (env.HONE_PROCESSING !== "on" || !env.HONE_OPENAI_API_KEY?.trim()) return;
  const month = budgetMonth(now);
  if (!env.HONE_VIDEO_POLICY?.trim()) return providerRates(team, month);
  try {
    const rules = JSON.parse(env.HONE_VIDEO_POLICY) as (BudgetConfig & {
      guildId: string;
    })[];
    const exact = rules.filter(
      (r) => r?.guildId === guild && r.teamId === team && r.month === month,
    );
    if (!exact.length) return providerRates(team, month);
    if (exact.length !== 1 || !exact[0]?.verified) return;
    return checkedConfig(exact[0], team, month);
  } catch {
    return;
  }
}

export const liveBarnAccess = (env: Runtime) =>
  !!(
    env.HONE_LIVEBARN_TOKEN?.trim() ||
    (env.HONE_LIVEBARN_EMAIL?.trim() && env.HONE_LIVEBARN_PASSWORD)
  );

export function allowances(sql: Sql, a: CoachingActor, env: Runtime) {
  const active = !a.review && lineupSettings(sql, a.teamId).honePlusEnabled;
  const config = active
    ? filmRates(env, a.guildId, a.teamId, a.now)
    : undefined;
  const budget = getBudget(sql, a.teamId, a.now, config);
  const { configured: enabled, remaining } = budget;
  const upload = enabled && (!remaining || remaining.footageMinutes > 0);
  const livebarn =
    upload &&
    liveBarnAccess(env) &&
    (!remaining ||
      (remaining.downloads > 0 && remaining.downloadMinutes >= 30));
  return { budget, enabled, upload, livebarn };
}

/** Only non-monetary usage belongs on a team surface. */
export function videoUsage(
  sql: Sql,
  a: CoachingActor,
  env: Runtime,
): VideoUsage {
  const { budget, enabled, upload, livebarn } = allowances(sql, a, env);
  const { teamId, month, spent, held, remaining } = budget;
  return {
    teamId,
    month,
    enabled,
    upload,
    livebarn,
    used: {
      footageMinutes: spent.footageMinutes + held.footageMinutes,
      downloadMinutes: spent.downloadMinutes + held.downloadMinutes,
      downloads: spent.downloads + held.downloads,
    },
    remaining,
  };
}

export function keyOf(guild: string, team: string) {
  return sha256Hex(new TextEncoder().encode(JSON.stringify([guild, team])));
}
export const uploadPath = (g: string, t: string, id: string) =>
  `source/${keyOf(g, t)}/${id}`;
export const clipPath = (g: string, t: string, job: string, id: string) =>
  `clips/${keyOf(g, t)}/${job}/${id}.mp4`;
export const stillsPath = (g: string, t: string, job: string, id: string) =>
  `clips/${keyOf(g, t)}/${job}/${id}.stills`;
export const cachePath = (g: string, t: string, job: string) =>
  `candidates/${keyOf(g, t)}/${job}/review.zip`;
