import type { Core } from "../../core/module";
import { ACTIVE_FROM, activeWhere, teamZone } from "./active";
import { createAlert } from "./alerts";
import { idOf, leagueDate, type Planner, resolver } from "./plan";
import type { FeedResponse } from "./provider";
import { leagueSource, type SourceLink } from "./source";
import { sha256Hex } from "./util";

/** The week's date (its Monday) in the league's zone: a job id carries it, so planning twice in a week adds nothing. */
function weekOf(now: number, zone: string): string {
  const day = leagueDate(now, zone);
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

/** Where a league's changed file is remembered, for the rules page and the alert. */
export const fileChangedKey = (setId: string) => `rules-file-changed:${setId}`;

type PublishedSet = {
  id: string;
  source_url: string;
  source_sha256: string;
};

const publishedSets = (
  sql: Pick<SqlStorage, "exec">,
  provider: string,
  leagueRef: string,
) =>
  sql
    .exec<PublishedSet>(
      "SELECT id, source_url, source_sha256 FROM rule_sets WHERE authority = 'league' AND state = 'published' AND provider = ? AND league_ref = ?",
      provider,
      leagueRef,
    )
    .toArray();

/**
 * The league's published rules file (5.5), league-wide: one conditional read a week for each league a team follows,
 * from the address its published rules were read from. The source says whether it takes the job; robots.txt and the
 * shared budget apply as to every page.
 */
export function planRulesFile(core: Core, p: Planner) {
  const { sql, now } = p;
  for (const league of sql
    .exec<{
      provider: string;
      league_ref: string;
      team_id: string;
      season_ref: string;
    }>(
      `SELECT l.provider, l.league_ref, MIN(l.team_id) AS team_id, MAX(l.season_ref) AS season_ref FROM ${ACTIVE_FROM}
          WHERE ${activeWhere(core.env)} AND l.sync = 'auto' GROUP BY l.provider, l.league_ref`,
    )
    .toArray()) {
    const source = leagueSource(league.provider);
    const set = publishedSets(sql, league.provider, league.league_ref)[0];
    if (!source || !set) continue;
    const link: SourceLink = {
      teamId: league.team_id,
      provider: league.provider,
      leagueRef: league.league_ref,
      seasonRef: league.season_ref,
      leagueTeamRef: "",
    };
    const resolve = resolver(p, source, {
      provider: link.provider,
      leagueRef: link.leagueRef,
      seasonRef: link.seasonRef,
      leagueTeamRef: link.leagueTeamRef,
    });
    const zone = teamZone(sql, league.team_id, league.provider);
    const week = `w${weekOf(now, zone)}`;
    for (const job of resolve({ kind: "rules", link, url: set.source_url })) {
      if (!job.allowed) continue;
      p.add(
        { team_id: league.team_id },
        idOf(job, week),
        job.spec.kind,
        now,
        job.spec.cls,
        job.payload,
      );
    }
  }
}

/**
 * The league's rules file, read: a file that differs from the one the published rules came from is remembered and told
 * once to the Alerts channel; the same file again clears it. Runs inside the job's transaction, and again on a
 * duplicate delivery to the same result.
 */
export function rulesFileResponse(
  core: Core,
  provider: string,
  leagueRef: string,
  response: FeedResponse,
  now: number,
): { changed: boolean } {
  if (response.status !== 200) return { changed: false };
  const bytes = Uint8Array.from(response.body, (c) => c.charCodeAt(0) & 0xff);
  if (!bytes.length) return { changed: false };
  const hash = sha256Hex(bytes);
  let changed = false;
  for (const set of publishedSets(core.storage.sql, provider, leagueRef)) {
    const key = fileChangedKey(set.id);
    if (hash === set.source_sha256) {
      core.storage.kv.delete(key);
      continue;
    }
    changed = true;
    core.storage.kv.put(key, hash);
    createAlert(
      core,
      `league:rules:${set.id}:${hash.slice(0, 12)}`,
      `rules:${set.id}`,
      now,
    );
  }
  return { changed };
}
