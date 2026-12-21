import type { Core } from "../../core/module";
import { InputError } from "../../errors";
import { effectiveScope } from "../league/jobs";
import type { FeedResponse } from "../league/provider";
import { jobId, leagueSource, type SourceJob } from "../league/source";
import { gameSettings } from "../settings";
import {
  type Final,
  finalRows,
  type ScoutGame,
  scoutGames,
} from "./scout-games";
import { scoutOptions } from "./scout-teams";

export type { ScoutGame } from "./scout-games";
export { type ScoutTeam, scoutTeams } from "./scout-teams";

export type ScoutSchedule = { pending: boolean; games: ScoutGame[] };
const refusals = {
  count: "Choose 1 to 10 games.",
  opponent: "Opponent unavailable.",
  unavailable: "Schedule unavailable.",
  feed: "Couldn’t read the schedule.",
};

export class ScoutError extends InputError {
  constructor(readonly code: keyof typeof refusals) {
    super(refusals[code]);
    this.name = "ScoutError";
  }
}

type Target = { teamId: string; opponentId: string; stamp: string };
type Waiting = {
  job: SourceJob;
  until: number;
  ttl: number;
  targets: Target[];
};
type Cached = { stamp: string; until: number; games: Final[] | null };
const requestKey = (key: string) => `hone-scout:waiting:${key}`;
const cacheKey = ({ teamId, opponentId }: Target) =>
  `hone-scout:games:${JSON.stringify([teamId, opponentId])}`;
const pending = (): ScoutSchedule => ({ pending: true, games: [] });

// Each Workshop owns its pending reads. Bind both the response and reuse to
// the actual team, season, source, link and timing settings that requested it.
function selection(core: Core, teamId: string, opponentId: string) {
  const {
    league,
    storage: { sql },
  } = core;
  const team = scoutOptions(sql, teamId, core.env).get(opponentId);
  if (!team) throw new ScoutError("opponent");
  if (!team.link) return null;
  const link = team.link;
  const source = leagueSource(link.provider);
  if (!source || !league?.guildId) throw new ScoutError("unavailable");
  const scope = effectiveScope(core, league.fetch);
  const minutes = gameSettings(sql, teamId).game_minutes;
  if (
    scope === "off" ||
    !Number.isSafeInteger(minutes) ||
    minutes < 15 ||
    minutes > 240
  )
    throw new ScoutError("unavailable");
  const stamp = JSON.stringify([
    league.guildId,
    link,
    source.parserVersion,
    minutes,
    team.name,
  ]);
  return {
    source,
    league,
    scope,
    link,
    name: team.name,
    minutes,
    target: { teamId, opponentId, stamp },
  };
}

function save(
  core: Core,
  target: Target,
  until: number,
  games: Final[] | null,
) {
  core.storage.kv.put(cacheKey(target), {
    stamp: target.stamp,
    until,
    games,
  } satisfies Cached);
}

function cached(
  core: Core,
  selected: NonNullable<ReturnType<typeof selection>>,
  now: number,
  count: number,
) {
  const { target } = selected;
  const item = core.storage.kv.get<Cached>(cacheKey(target));
  if (!item || item.stamp !== target.stamp || item.until <= now) return;
  if (!item.games) throw new ScoutError("feed");
  return {
    pending: false,
    games: scoutGames(core, selected, item.games, now, count),
  };
}

/** A schedule key is only evidence when the exact fixture is still in the
 * checked, team-scoped schedule, including the current rink window. */
export function scheduledScout(
  core: Core,
  teamId: string,
  f: {
    key?: string;
    home: string;
    away: string;
    startsAt: number;
    minutes: number;
  },
  now: number,
) {
  if (
    typeof f.key !== "string" ||
    !f.key ||
    f.key.length > 320 ||
    typeof f.home !== "string" ||
    typeof f.away !== "string"
  )
    return false;
  let game: ScoutGame | undefined;
  for (const opponent of [f.home, f.away]) {
    const selected = selection(core, teamId, opponent);
    if (!selected) continue;
    const g = cached(core, selected, now, 10)?.games.find(
      (x) => x.key === f.key,
    );
    if (!g) continue;
    if (
      g.home !== f.home ||
      g.away !== f.away ||
      g.startsAt !== f.startsAt ||
      g.minutes !== f.minutes ||
      (game &&
        (game.rink !== g.rink ||
          game.venue !== g.venue ||
          game.surface !== g.surface))
    )
      return false;
    game = g;
  }
  return game ?? false;
}

/** Staff authorization belongs to the caller. A poll reuses the outstanding
 * public season read. No player pages, calendar secrets or paid work. */
export async function scoutSchedule(
  core: Core,
  teamId: string,
  opponentId: string,
  count: number,
  now: number,
): Promise<ScoutSchedule> {
  if (!Number.isInteger(count) || count < 1 || count > 10)
    throw new ScoutError("count");
  if (!Number.isSafeInteger(now) || now <= 0)
    throw new ScoutError("unavailable");
  const selected = selection(core, teamId, opponentId);
  if (!selected) return { pending: false, games: [] };
  const { link, league, source, target } = selected;
  const hit = cached(core, selected, now, count);
  if (hit) return hit;
  const specs = source.jobsFor(
    { kind: "schedule", link, window: "season", upcoming: false },
    { scope: "schedule" },
  );
  const spec = specs[0];
  if (!spec || specs.length !== 1) throw new ScoutError("unavailable");
  const { provider, leagueRef, seasonRef, leagueTeamRef } = link;
  const job: SourceJob = {
    id: jobId("hone-scout", crypto.randomUUID()),
    kind: spec.kind,
    payload: { provider, leagueRef, seasonRef, leagueTeamRef, ...spec.payload },
  };
  const request = await source.request(job, {
    scope: "schedule",
    guildId: league.guildId,
    secret: async () => null,
  });
  if (!request || !source.feed.schedule.includes(request.page))
    throw new ScoutError("unavailable");
  // request() may yield. Recheck the gate and collapse simultaneous reads
  // before recording the claim and asking the normal rate-limited feed.
  const current = selection(core, teamId, opponentId);
  if (current?.target.stamp !== target.stamp) throw new ScoutError("opponent");
  const ready = cached(core, current, now, count);
  if (ready) return ready;
  const kv = core.storage.kv;
  const key = requestKey(request.key);
  const waiting = kv.get<Waiting>(key);
  if (waiting && waiting.until > now) {
    if (!waiting.targets.some((t) => t.stamp === target.stamp)) {
      waiting.targets.push(target);
      kv.put(key, waiting);
    }
    return pending();
  }
  kv.put(key, {
    job,
    until: now + 300,
    ttl: request.ttlMs / 1000,
    targets: [target],
  } satisfies Waiting);
  try {
    await league
      .feed(provider)
      .request(
        league.guildId,
        job.id,
        { ...request, cls: spec.cls },
        current.scope,
      );
  } catch {
    const failed = kv.get<Waiting>(key);
    if (failed?.job.id === job.id) {
      kv.delete(key);
      for (const t of failed.targets) save(core, t, now + 60, null);
    }
    throw new ScoutError("feed");
  }
  return pending();
}

/** Run alongside leagueJobResponse in the Workshop transaction. The feed
 * may deliver a shared page using an ordinary league job's ID. */
export function scoutResponse(
  core: Core,
  id: string,
  response: FeedResponse,
  now = Math.floor(Date.now() / 1000),
): void {
  const { kv } = core.storage;
  const key = requestKey(response.key);
  const waiting = kv.get<Waiting>(key);
  if (!waiting || (id.startsWith("hone-scout:") && id !== waiting.job.id))
    return;
  kv.delete(key);
  if (waiting.until <= now) return;
  for (const target of waiting.targets) {
    let selected: ReturnType<typeof selection>;
    try {
      selected = selection(core, target.teamId, target.opponentId);
    } catch (error) {
      if (error instanceof InputError) continue;
      throw error;
    }
    if (!selected || selected.target.stamp !== target.stamp) continue;
    const { source, link } = selected;
    const until =
      Math.min(now, Math.floor(response.fetchedAt / 1000)) + waiting.ttl;
    if (
      response.status !== 200 ||
      response.refused ||
      !Number.isFinite(until) ||
      until <= now
    ) {
      save(core, target, now + 60, null);
      continue;
    }
    try {
      const { batch } = source.parse(waiting.job, response, {
        link,
        stage: { get: () => undefined },
      });
      if (
        !batch?.games ||
        batch.coverage.season !== link.seasonRef ||
        (batch.coverage.team !== undefined &&
          batch.coverage.team !== link.leagueTeamRef)
      )
        throw new ScoutError("feed");
      save(core, target, until, finalRows(link, batch.games));
    } catch {
      save(core, target, now + 60, null);
    }
  }
}
