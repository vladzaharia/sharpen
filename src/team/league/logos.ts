import type { Core } from "../../core/module";
import {
  type LogoPorts,
  refreshLeagueLogo,
  TeamLogos,
} from "../../core/team-logos";
import { InputError } from "../../model";
import { effectiveScope } from "./jobs";

/** What the League tile of a team shows (design 11.4). "ready" has an image and no badge. */
export type LeagueLogoState =
  | "ready"
  | "no-link"
  | "no-image"
  | "pending"
  | "upload-only"
  | "failed"
  | "no-emoji";

/** The last emoji refresh of a team: the league image it was for, and why it did not finish. */
type Refresh = { hash: string; at: number; error?: "cap" | "failed" };
const refreshKey = (teamId: string) => `league-emoji:${teamId}`;
const RETRY_AFTER = 60 * 60_000;
const RETRY_COOLDOWN = 15 * 60;
const retryKey = (teamId: string) => `league-logo-retry:${teamId}`;

type LinkRef = {
  provider: string;
  league_ref: string;
  season_ref: string;
  league_team_ref: string;
};
const linkOf = (core: Core, teamId: string) =>
  core.storage.sql
    .exec<LinkRef>(
      "SELECT provider, league_ref, season_ref, league_team_ref FROM team_league_links WHERE team_id = ? AND conflict IS NULL ORDER BY confirmed_at DESC LIMIT 1",
      teamId,
    )
    .toArray()[0];

export function leagueLogoState(core: Core, teamId: string): LeagueLogoState {
  const sql = core.storage.sql;
  const link = linkOf(core, teamId);
  if (!link) return "no-link";
  const team = sql
    .exec<{ league_image: string | null; logo_emoji_id: string | null }>(
      "SELECT league_image, logo_emoji_id FROM teams WHERE id = ?",
      teamId,
    )
    .toArray()[0];
  if (team?.league_image) {
    const refresh = core.storage.kv.get<Refresh>(refreshKey(teamId));
    return refresh?.error === "cap" &&
      refresh.hash === team.league_image &&
      !team.logo_emoji_id
      ? "no-emoji"
      : "ready";
  }
  const plan = core.storage.kv.get<{ disallowed?: string[] }>("league-plan");
  if (
    effectiveScope(core, core.league?.fetch ?? "full") === "off" ||
    plan?.disallowed?.includes("logo")
  )
    return "upload-only";
  const file = sql
    .exec<{ logo_file: string | null }>(
      "SELECT logo_file FROM league_teams WHERE provider = ? AND league_ref = ? AND season_ref = ? AND league_team_ref = ?",
      link.provider,
      link.league_ref,
      link.season_ref,
      link.league_team_ref,
    )
    .toArray()[0]?.logo_file;
  if (!file) return "pending";
  const job = sql
    .exec<{ state: string; last_error: string | null }>(
      "SELECT state, last_error FROM league_jobs WHERE id = ?",
      `logo:${link.provider}:${link.league_ref}:${link.league_team_ref}:${file}`,
    )
    .toArray()[0];
  if (job?.state === "failed") return "failed";
  if (job?.state === "done") return "no-image";
  return "pending";
}

/** The state of every team that has a League tile. */
export function leagueLogoStates(core: Core): Record<string, LeagueLogoState> {
  const out: Record<string, LeagueLogoState> = {};
  for (const { id } of core.storage.sql
    .exec<{ id: string }>("SELECT id FROM teams")
    .toArray())
    out[id] = leagueLogoState(core, id);
  return out;
}

/** Retry after a failed fetch: the logo job is due again. At most once in 15 minutes for a team. */
export function retryLogo(core: Core, teamId: string, now: number): void {
  if (leagueLogoState(core, teamId) !== "failed")
    throw new InputError("Nothing to retry.");
  const last = core.storage.kv.get<number>(retryKey(teamId)) ?? 0;
  if (now - last < RETRY_COOLDOWN)
    throw new InputError("Try again in a few minutes.");
  core.storage.transactionSync(() => {
    core.storage.kv.put(retryKey(teamId), now);
    for (const row of core.storage.sql
      .exec<{ id: string; payload: string }>(
        "SELECT id, payload FROM league_jobs WHERE team_id = ? AND kind = 'logo' AND state = 'failed'",
        teamId,
      )
      .toArray()) {
      const payload = JSON.parse(row.payload) as { seasonRef?: string };
      core.storage.kv.delete(`league-fail:${teamId}:${payload.seasonRef}:logo`);
      core.storage.sql.exec(
        "UPDATE league_jobs SET state = 'due', attempts = 0, due_at = ?, last_error = NULL, request_key = NULL, updated_at = ? WHERE id = ?",
        now,
        now,
        row.id,
      );
    }
  });
}

type Pending = { id: string; name: string; hash: string };
/** Teams on the league source whose league image has no emoji yet, or whose last try is old enough to repeat. */
function pending(core: Core, nowMs: number): Pending[] {
  return core.storage.sql
    .exec<{ id: string; name: string; league_image: string }>(
      "SELECT id, name, league_image FROM teams WHERE league_image IS NOT NULL AND (logo_source = 'league' OR (logo_source = 'upload' AND upload_image IS NULL AND logo_emoji_id IS NULL))",
    )
    .toArray()
    .filter((team) => {
      const done = core.storage.kv.get<Refresh>(refreshKey(team.id));
      if (!done || done.hash !== team.league_image) return true;
      return Boolean(done.error) && nowMs - done.at >= RETRY_AFTER;
    })
    .map((team) => ({ id: team.id, name: team.name, hash: team.league_image }));
}

/** When the alarm must run for a pending logo emoji. */
export function leagueLogoWake(core: Core, nowMs = Date.now()): number[] {
  if (!core.env || !core.league) return [];
  const times: number[] = [];
  for (const team of core.storage.sql
    .exec<{ id: string; league_image: string }>(
      "SELECT id, league_image FROM teams WHERE league_image IS NOT NULL AND (logo_source = 'league' OR (logo_source = 'upload' AND upload_image IS NULL AND logo_emoji_id IS NULL))",
    )
    .toArray()) {
    const done = core.storage.kv.get<Refresh>(refreshKey(team.id));
    if (!done || done.hash !== team.league_image) times.push(nowMs);
    else if (done.error) times.push(done.at + RETRY_AFTER);
  }
  return times;
}

/**
 * After a sync: each team on the league source gets its league image as an
 * emoji (design 5.3). A refusal at the per-server cap is recorded and shows as
 * "Not in Discord"; it is tried again an hour later.
 */
export async function syncLeagueLogos(core: Core, nowMs = Date.now()) {
  const { env, league } = core;
  if (!env || !league) return;
  const logos = new TeamLogos(core.storage.sql);
  const ports: LogoPorts = {
    state: async (teamId) => logos.state(teamId),
    store: async (hash, bytes, mime) => logos.store(hash, bytes, mime, nowMs),
    image: async (hash) => logos.image(hash),
    leagueImage: async (hash) => {
      for (const provider of ["khl"]) {
        const image = await league.feed(provider).image(hash);
        if (image) return { bytes: image.bytes, mime: image.mime as string };
      }
      return null;
    },
    used: async () => logos.used(),
    commit: async (teamId, expect, next) =>
      core.storage.transactionSync(() =>
        logos.commit(teamId, expect, next, nowMs),
      ),
  };
  for (const team of pending(core, nowMs)) {
    let error: Refresh["error"];
    try {
      await refreshLeagueLogo(env, league.guildId, ports, team.id, team.name);
    } catch (caught) {
      error =
        caught instanceof InputError && /limit/.test(caught.message)
          ? "cap"
          : "failed";
      console.error(
        JSON.stringify({
          event: "league_logo_emoji_failed",
          team: team.id,
          error: caught instanceof Error ? caught.message : String(caught),
        }),
      );
    }
    core.storage.kv.put(refreshKey(team.id), {
      hash: team.hash,
      at: nowMs,
      ...(error ? { error } : {}),
    } satisfies Refresh);
  }
}
