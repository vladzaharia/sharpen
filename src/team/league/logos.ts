import type { Core } from "../../core/module";
import {
  type LogoPorts,
  refreshLeagueLogo,
  releaseLogo,
  reserveLogo,
  TeamLogos,
} from "../../core/team-logos";
import { InputError } from "../../model";
import { activeLinks } from "./active";
import { effectiveScope } from "./jobs";
import { offers, teamOffers } from "./offer";
import { leagueSource } from "./source";
import { LEAGUE_SOURCE_IDS } from "./sources";
import { reviveLogo } from "./sync";

/** What the League tile of a team shows (design 11.4). "ready" has an image and no badge. */
export type LeagueLogoState =
  | "ready"
  | "no-link"
  | "no-image"
  | "fetch"
  | "pending"
  | "retrying"
  | "upload-only"
  | "failed"
  | "no-emoji";

/** The last emoji refresh of a team: the league image it was for, and why it did not finish. */
type Refresh = { hash: string; at: number; error?: "cap" | "failed" };
const refreshKey = (teamId: string) => `league-emoji:${teamId}`;
const RETRY_AFTER = 60 * 60_000;
const RETRY_COOLDOWN = 15 * 60;
const retryKey = (teamId: string) => `league-logo-retry:${teamId}`;

function target(core: Core, teamId: string) {
  const link = activeLinks(core, teamId).sort(
    (a, b) => b.confirmed_at - a.confirmed_at,
  )[0];
  if (!link) return;
  const {
    provider,
    league_ref: leagueRef,
    season_ref: seasonRef,
    league_team_ref: leagueTeamRef,
  } = link;
  const file = core.storage.sql
    .exec<{ logo_file: string | null }>(
      "SELECT logo_file FROM league_teams WHERE provider=? AND league_ref=? AND season_ref=? AND league_team_ref=?",
      provider,
      leagueRef,
      seasonRef,
      leagueTeamRef,
    )
    .toArray()[0]?.logo_file;
  const id = file
    ? `logo:${provider}:${leagueRef}:${leagueTeamRef}:${file}`
    : `logo-directory:${provider}:${leagueRef}:${seasonRef}:${leagueTeamRef}`;
  return {
    id,
    link,
    file,
    payload: {
      provider,
      leagueRef,
      seasonRef,
      leagueTeamRef,
      ...(file ? { file } : {}),
    },
  };
}

export function leagueLogoState(core: Core, teamId: string): LeagueLogoState {
  const sql = core.storage.sql;
  const logo = target(core, teamId);
  if (!logo) return "no-link";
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
  if (
    !logo.file &&
    (!leagueSource(logo.link.provider)?.directory ||
      plan?.disallowed?.includes("directory"))
  )
    return "no-image";
  const job = sql
    .exec<{ state: string; last_error: string | null }>(
      "SELECT state,last_error FROM league_jobs WHERE id=?",
      logo.id,
    )
    .toArray()[0];
  if (job?.state === "failed") return "failed";
  if (job?.state === "done" || job?.state === "skipped") return "no-image";
  if (job?.state === "due" && job.last_error) return "retrying";
  if (job) return "pending";
  return logo.link.sync === "auto" ? "fetch" : "no-image";
}

/** The state of every team that has a League tile. */
export function leagueLogoStates(core: Core): Record<string, LeagueLogoState> {
  const out: Record<string, LeagueLogoState> = {};
  // Only a team whose source offers logos has a League tile.
  for (const [id, offer] of teamOffers(core))
    if (offers(offer, "logos")) out[id] = leagueLogoState(core, id);
  return out;
}

/** Try again after a failed fetch: each failed logo job gets one more attempt. At most once in 15 minutes for a team, and once a day for a file, the planner's daily attempt included. */
export function retryLogo(core: Core, teamId: string, now: number): void {
  const state = leagueLogoState(core, teamId);
  const logo = target(core, teamId);
  if (
    !logo ||
    (state !== "failed" && state !== "fetch") ||
    !offers(teamOffers(core, teamId).get(teamId), "logos")
  )
    throw new InputError("Nothing to retry.");
  const last = core.storage.kv.get<number>(retryKey(teamId)) ?? 0;
  if (now - last < RETRY_COOLDOWN)
    throw new InputError("Try again in a few minutes.");
  core.storage.transactionSync(() => {
    if (state === "fetch") {
      core.storage.sql.exec(
        "INSERT INTO league_jobs(id,team_id,kind,payload,due_at,cls,updated_at) VALUES (?,?,'logo',?,?,1,?)",
        logo.id,
        teamId,
        JSON.stringify(logo.payload),
        now,
        now,
      );
      return;
    }
    if (!reviveLogo(core, logo.id, now))
      throw new InputError("Try again tomorrow.");
    core.storage.kv.put(retryKey(teamId), now);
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
export function leagueLogoWake(
  core: Pick<Core, "storage">,
  nowMs = Date.now(),
): number[] {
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

/** The logo calls for work the Workshop does itself, with no person asking. */
export function coreLogoPorts(
  core: Core & { league: NonNullable<Core["league"]> },
  nowMs: number,
): LogoPorts {
  const { league } = core;
  const logos = new TeamLogos(core.storage.sql);
  return {
    state: async (teamId) => logos.state(teamId),
    store: async (hash, bytes, mime) => logos.store(hash, bytes, mime, nowMs),
    image: async (hash) => logos.image(hash),
    leagueImage: async (hash) => {
      for (const provider of LEAGUE_SOURCE_IDS) {
        const image = await league.feed(provider).image(hash);
        if (image) return { bytes: image.bytes, mime: image.mime as string };
      }
      return null;
    },
    used: async () => logos.used(),
    reserve: async () => reserveLogo(core.storage.kv),
    release: async (id, created) => releaseLogo(core.storage.kv, id, created),
    commit: async (teamId, expect, next) =>
      core.storage.transactionSync(() =>
        logos.commit(teamId, expect, next, nowMs),
      ),
  };
}

/**
 * After a sync: each team on the league source gets its league image as an
 * emoji (design 5.3). A refusal at the per-server cap is recorded and shows as
 * "Not in Discord"; it is tried again an hour later.
 */
export async function syncLeagueLogos(core: Core, nowMs = Date.now()) {
  const { env, league } = core;
  if (!env || !league) return;
  const ports = coreLogoPorts({ ...core, league }, nowMs);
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
