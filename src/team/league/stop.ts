import type { Core } from "../../core/module";
import { InputError } from "../../errors";
import { ACTIVE_FROM, activeLinks, activeWhere, teamSource } from "./active";
import { resolveSyncAlerts } from "./alerts";
import { leagueSource, stageKey } from "./source";
import { LEAGUE_SOURCE_IDS, sourceOf } from "./sources";
import {
  closeRow,
  jobStreakKey,
  type ReviewRow,
  syncNowKey,
  triedKey,
} from "./sync";

/** Stopping or switching a team's league source (design 3.3), and what is left to tell the feed afterwards. */

/** Jobs that read a page of the whole league: another active team that serves the league takes them over. */
export const LEAGUE_WIDE = [
  "logo",
  "suspensions",
  "restricted-list",
  "rules-file",
];
export const FORGET_KEY = "league-forget";
/**
 * Done jobs whose ids would be planned again: the import and roster of a link confirmation, the first suspensions run,
 * a season's logos and the sheet backfill. The pruner keeps them, and so does a stop, so choosing the same source again
 * does not run them twice (3.4).
 */
export const KEPT_DONE =
  "(id GLOB 'season-import:*' OR id GLOB 'suspensions:*:first:*' OR (id GLOB 'logo:*' AND id NOT GLOB 'logo:*:w[0-9][0-9][0-9][0-9]-*') OR (id GLOB 'roster:*' AND id NOT GLOB 'roster:*:w*') OR id GLOB 'sheet-backfill:*')";

/**
 * What the feed is still to be told: queued requests to drop, by source, and sources no team uses. After a failed call,
 * `tries` and `at` (ms) say when to try again, so the alarm backs off instead of firing at once.
 */
type Pending = {
  keys: Record<string, string[]>;
  off: string[];
  tries?: number;
  at?: number;
};
const RETRY_MS = 60_000;
const RETRY_MAX_MS = 6 * 60 * 60 * 1000;

/** Queues requests for the feed to drop after the commit: the path a source change and a job retirement share. */
export function queueForget(
  kv: Core["storage"]["kv"],
  provider: string,
  keys: string[],
  idle = false,
) {
  if (!keys.length && !idle) return;
  const pending = kv.get<Pending>(FORGET_KEY) ?? { keys: {}, off: [] };
  const list = pending.keys[provider] ?? [];
  for (const key of keys) if (!list.includes(key)) list.push(key);
  pending.keys[provider] = list;
  if (idle && !pending.off.includes(provider)) pending.off.push(provider);
  kv.put(FORGET_KEY, { keys: pending.keys, off: pending.off });
}

/** When the alarm is due for what the feed is still to be told; null when nothing is pending. */
export function forgetDue(core: Pick<Core, "storage">, nowMs: number) {
  const pending = core.storage.kv.get<Pending>(FORGET_KEY);
  return pending ? Math.max(pending.at ?? nowMs, nowMs) : null;
}

/**
 * A team stops reading its private link: the body the feed stored for it is let go, unless another team of the server
 * reads the same link. The key is worked out from the stored link, because a read that succeeded leaves no job holding
 * it. Call before the link is overwritten or cleared.
 */
export function dropLinkBody(core: Core, teamId: string, provider: string) {
  const { sql, kv } = core.storage;
  if (!core.league || !leagueSource(provider)?.guard) return;
  const stored = sql
    .exec<{ hash: string | null }>(
      "SELECT json_extract(link_json, '$.urlHash') AS hash FROM team_league_sources WHERE team_id = ? AND source = ?",
      teamId,
      provider,
    )
    .toArray()[0]?.hash;
  if (!stored) return;
  const shared = sql
    .exec(
      "SELECT 1 FROM team_league_sources WHERE team_id <> ? AND source = ? AND secret IS NOT NULL AND json_extract(link_json, '$.urlHash') = ? LIMIT 1",
      teamId,
      provider,
      stored,
    )
    .toArray().length;
  if (!shared)
    queueForget(kv, provider, [`${provider}:${core.league.guildId}:${stored}`]);
}

/**
 * A team's calendar link changed (replaced, or cleared): what was read through the old one is let go, so the new link
 * is read afresh. Its jobs and failure counts go, queued requests are dropped after the commit, and the calendar's own
 * time zone is adopted again on the first read of the new link. Call inside a transaction.
 */
export function resetLinkRead(core: Core, teamId: string, provider: string) {
  const { sql, kv } = core.storage;
  const keys: string[] = [];
  for (const row of sql
    .exec<{ id: string; request_key: string | null }>(
      "SELECT id, request_key FROM league_jobs WHERE team_id = ? AND json_extract(payload, '$.provider') = ?",
      teamId,
      provider,
    )
    .toArray()) {
    if (row.request_key) keys.push(row.request_key);
    kv.delete(jobStreakKey(row.id));
    kv.delete(triedKey(row.id));
  }
  sql.exec(
    "DELETE FROM league_jobs WHERE team_id = ? AND json_extract(payload, '$.provider') = ?",
    teamId,
    provider,
  );
  for (const [key] of kv.list({ prefix: `league-fail:${teamId}:` }))
    kv.delete(key);
  kv.delete(syncNowKey(teamId));
  kv.delete(`league-zone-first:${teamId}`);
  queueForget(kv, provider, keys);
}

type JobRow = {
  id: string;
  kind: string;
  state: string;
  request_key: string | null;
  payload: string;
  kept: number;
};

/**
 * Sets a team's source: a registered source id, or `none` to stop syncing. A change from one source to another or to
 * none ends the old source's work for the team in one transaction (reassigning or deleting its jobs, clearing its
 * memory, resolving its alerts, closing its reviews); choosing a source for a team that has none only records it, so
 * its kept links are active again (3.4). The same choice again changes nothing. The feed is told by `settleFeed`.
 */
export function setTeamSource(
  core: Core,
  teamId: string,
  source: string,
  by: string,
  now: number,
  inherited = false,
): boolean {
  if (source !== "none" && !sourceOf(source))
    throw new InputError("Choose a league.");
  return core.storage.transactionSync(() => {
    const sql = core.storage.sql;
    if (!sql.exec("SELECT 1 FROM teams WHERE id = ?", teamId).toArray().length)
      throw new InputError("Team not found.");
    const before = teamSource(sql, teamId) ?? "none";
    if (before === source) {
      const previous = sql
        .exec<{ inherited: number }>(
          "SELECT inherited FROM team_league_sources WHERE team_id=?",
          teamId,
        )
        .toArray()[0];
      if ((previous?.inherited ?? 1) === Number(inherited)) return false;
      sql.exec(
        `INSERT INTO team_league_sources(team_id,source,set_by,set_at,inherited) VALUES (?,?,?,?,?)
       ON CONFLICT(team_id) DO UPDATE SET inherited=excluded.inherited,set_by=excluded.set_by,set_at=excluded.set_at`,
        teamId,
        source,
        by,
        now,
        Number(inherited),
      );
      return true;
    }
    // 1. The new row. A calendar's secret goes; its link stays (3.4).
    sql.exec(
      `INSERT INTO team_league_sources (team_id, source, set_by, set_at,inherited) VALUES (?, ?, ?, ?,?)
       ON CONFLICT(team_id) DO UPDATE SET source = excluded.source,inherited=excluded.inherited, secret = NULL, secret_iv = NULL, set_by = excluded.set_by, set_at = excluded.set_at`,
      teamId,
      source,
      by,
      now,
      Number(inherited),
    );
    if (before === "none") return true;
    dropLinkBody(core, teamId, before);
    const kv = core.storage.kv;
    const pending: Pending = kv.get<Pending>(FORGET_KEY) ?? {
      keys: {},
      off: [],
    };
    // 2. Jobs: a league-wide one another active team serves is reassigned as it is; the rest go.
    const others = activeLinks(core).filter((link) => link.team_id !== teamId);
    const gone: string[] = [];
    const sent: { provider: string; key: string }[] = [];
    for (const row of sql
      .exec<JobRow>(
        `SELECT id, kind, state, request_key, payload, state = 'done' AND ${KEPT_DONE} AS kept FROM league_jobs WHERE team_id = ?`,
        teamId,
      )
      .toArray()) {
      const payload = JSON.parse(row.payload) as {
        provider: string;
        leagueRef: string;
      };
      const heir = LEAGUE_WIDE.includes(row.kind)
        ? others.find(
            (link) =>
              link.provider === payload.provider &&
              link.league_ref === payload.leagueRef,
          )
        : undefined;
      if (heir) {
        sql.exec(
          "UPDATE league_jobs SET team_id = ? WHERE id = ?",
          heir.team_id,
          row.id,
        );
        continue;
      }
      if (row.kept) continue;
      sql.exec("DELETE FROM league_jobs WHERE id = ?", row.id);
      gone.push(row.id);
      if (row.state === "waiting" && row.request_key)
        sent.push({ provider: payload.provider, key: row.request_key });
    }
    // 3. What the jobs and the team remembered.
    for (const [key] of kv.list({ prefix: `league-fail:${teamId}:` }))
      kv.delete(key);
    for (const id of gone) {
      kv.delete(jobStreakKey(id));
      kv.delete(triedKey(id));
    }
    kv.delete(syncNowKey(teamId));
    for (const game of sql
      .exec<{ provider: string; league_ref: string; game_ref: string }>(
        "SELECT DISTINCT provider, league_ref, game_ref FROM games WHERE team_id = ? AND provider IS NOT NULL AND game_ref IS NOT NULL",
        teamId,
      )
      .toArray()) {
      const key = stageKey(game.provider, game.league_ref, game.game_ref);
      const shared = sql
        .exec(
          `SELECT 1 FROM games g WHERE g.provider = ? AND g.league_ref = ? AND g.game_ref = ? AND g.team_id <> ?
             AND EXISTS (SELECT 1 FROM ${ACTIVE_FROM} WHERE l.team_id = g.team_id AND l.provider = g.provider AND l.league_ref = g.league_ref AND l.season_ref = g.season_ref AND ${activeWhere(core.env)}) LIMIT 1`,
          game.provider,
          game.league_ref,
          game.game_ref,
          teamId,
        )
        .toArray().length;
      if (key && !shared) kv.delete(key);
    }
    // 4. The team's failed-sync alert is over; so is the source's stopped alert when no team uses it now. Only a
    // registered source has a feed to tell.
    const idle = [before].filter(
      (provider) =>
        sourceOf(provider) &&
        !activeLinks(core).some((link) => link.provider === provider),
    );
    resolveSyncAlerts(core, teamId, idle);
    // 5. Its open reviews close as a source change, never as "keep", so a later league value is raised again.
    for (const row of sql
      .exec<ReviewRow>(
        "SELECT * FROM league_review WHERE team_id = ? AND decision IS NULL",
        teamId,
      )
      .toArray())
      closeRow({ sql, now }, row, "source-change");
    // 6. For after the commit: the feed drops the requests nothing waits for, and a source no team uses is told so.
    for (const { provider, key } of sent) {
      const keys = pending.keys[provider] ?? [];
      if (!keys.includes(key)) keys.push(key);
      pending.keys[provider] = keys;
    }
    for (const provider of idle)
      if (!pending.off.includes(provider)) pending.off.push(provider);
    if (Object.keys(pending.keys).length || pending.off.length)
      kv.put(FORGET_KEY, { keys: pending.keys, off: pending.off });
    return true;
  });
}

/**
 * Tells the feed what a stop left (step 6): drops the queued requests no waiting job still wants and sets a source no
 * team uses to off. Run after the stop and at every league tick, so a restart between the commit and the call loses
 * nothing; the feed's own calls are safe to repeat. It never throws for the feed: a failed call stays pending and is
 * tried again with backoff. An id that is not a registered source has no feed and is dropped.
 */
export async function settleFeed(core: Core, nowMs = Date.now()) {
  const league = core.league;
  const sql = core.storage.sql;
  const pending = core.storage.kv.get<Pending>(FORGET_KEY);
  if (!league || !pending) return;
  if ((pending.at ?? 0) > nowMs) return;
  const done: Pending = { keys: {}, off: [] };
  const active = new Set(activeLinks(core).map((link) => link.provider));
  let failed = false;
  for (const provider of LEAGUE_SOURCE_IDS) {
    try {
      await tell(provider);
    } catch (error) {
      failed = true;
      console.warn(
        JSON.stringify({
          event: "league_forget_failed",
          provider,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }
  async function tell(provider: string) {
    if (!league || !pending) return;
    const wanted = (pending.keys[provider] ?? []).filter(
      (key) =>
        !sql
          .exec(
            "SELECT 1 FROM league_jobs WHERE state = 'waiting' AND request_key = ? LIMIT 1",
            key,
          )
          .toArray().length,
    );
    if (wanted.length)
      await league.feed(provider).forget(league.guildId, wanted);
    done.keys[provider] = pending.keys[provider] ?? [];
    if (pending.off.includes(provider)) {
      if (!active.has(provider))
        await league.feed(provider).scope(league.guildId, "off");
      done.off.push(provider);
    }
  }
  // A stop that came while the feed was asked is kept for the next call.
  const known = (provider: string) => !!sourceOf(provider);
  const rest = core.storage.kv.get<Pending>(FORGET_KEY) ?? pending;
  const keys: Record<string, string[]> = {};
  for (const [provider, list] of Object.entries(rest.keys)) {
    const left = list.filter((key) => !done.keys[provider]?.includes(key));
    if (left.length && known(provider)) keys[provider] = left;
  }
  const off = rest.off.filter(
    (provider) => !done.off.includes(provider) && known(provider),
  );
  const tries = failed ? (rest.tries ?? 0) + 1 : 0;
  if (Object.keys(keys).length || off.length)
    core.storage.kv.put(FORGET_KEY, {
      keys,
      off,
      ...(failed
        ? {
            tries,
            at: nowMs + Math.min(RETRY_MS * 2 ** (tries - 1), RETRY_MAX_MS),
          }
        : {}),
    } satisfies Pending);
  else core.storage.kv.delete(FORGET_KEY);
}
