import type { Core } from "../../core/module";
import { mondayOf } from "../../local-time";
import { sha256Hex } from "../../sha256";
import { teamZone } from "./active";
import { idOf, leagueDate, type Planner, resolver } from "./plan";
import type { FeedResponse } from "./provider";
import { leagueSource, type SourceLink } from "./source";

/** Where a league's changed file is remembered, for the rules page's notice. */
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
export function planRulesFile(p: Planner, leagues: SourceLink[]) {
  const { sql, now } = p;
  for (const link of leagues) {
    const source = leagueSource(link.provider);
    const set = publishedSets(sql, link.provider, link.leagueRef)[0];
    if (!source || !set) continue;
    const resolve = resolver(p, source);
    const zone = teamZone(sql, link.teamId, link.provider);
    const week = `w${mondayOf(leagueDate(now, zone))}`;
    for (const job of resolve({ kind: "rules", link, url: set.source_url })) {
      if (!job.allowed) continue;
      p.add(
        { team_id: link.teamId },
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
 * for the rules page's notice; the same file again clears it. Runs inside the job's transaction, and again on a
 * duplicate delivery to the same result.
 */
export function rulesFileResponse(
  core: Core,
  provider: string,
  leagueRef: string,
  response: FeedResponse,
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
  }
  return { changed };
}
