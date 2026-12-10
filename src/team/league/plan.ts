import { Temporal } from "@js-temporal/polyfill";
import type { Core } from "../../core/module";
import { warningFetches } from "../penalties";
import { ACTIVE_FROM, type ActiveLink, activeWhere, teamZone } from "./active";
import {
  type GameRef,
  type JobSpec,
  jobId,
  type LeagueSource,
  leagueSource,
  type Need,
  type SourceLink,
} from "./source";
import { DEFAULT_ZONE } from "./sources";
import type { JobPayload, PlanGate } from "./sync";

/**
 * When each need is due (design 2.1, 5.5). The engine owns the clock: league days and hours are read in the link's
 * zone, a need is asked of the source only when the cadence says it is due, and the source says which jobs it takes
 * and how each is named. Nothing here names a source.
 */

export const MINUTE_S = 60;
export const HOUR_S = 60 * MINUTE_S;
export const DAY_S = 24 * HOUR_S;
/** Pre-game checks and results are planned only for games inside this window, like posts (8.4). */
export const JOB_HORIZON = 2 * DAY_S;
/** The daily check keeps running while a game this recent has no final result. */
export const LATE_RESULT_DAYS = 14;
/** The early polls after a game's scheduled end, until a result is final. */
const POLL_AFTER = [30 * MINUTE_S, 90 * MINUTE_S, 3 * HOUR_S] as const;
export const CORRECTION_AFTER = 48 * HOUR_S;
const PRE_GAME = 6 * HOUR_S;
export const CHECK_HOUR = 6;
/** Probing for the next season starts this long before the current one's last game. */
const PROBE_BEFORE = 14 * DAY_S;
/** Weekly probes for this long after the last game; monthly after that. */
const PROBE_WEEKLY = 56 * DAY_S;
/** Games this far ahead get their opponent's logo and preview. */
const LOGO_HORIZON = 8 * DAY_S;
/** Sheets of games played before the link, fetched at class 0: the feed sheds the rest to later days. */
const SHEET_BACKFILL_DAY = 40;
/** The early check for a game's sheet after its final result, then the correction rounds. */
const SHEET_CORRECTIONS = [
  ["r12", 12 * HOUR_S],
  ["r48", CORRECTION_AFTER],
] as const;

/** The next instant after `now` at `hour`:00 in `zone`, on `weekday` (1 Monday) when given. */
export function nextLeagueTime(
  now: number,
  zone: string,
  hour: number,
  weekday?: number,
): number {
  let date = Temporal.Instant.fromEpochMilliseconds(now * 1000)
    .toZonedDateTimeISO(zone)
    .toPlainDate();
  for (;;) {
    const at =
      date.toZonedDateTime({
        timeZone: zone,
        plainTime: Temporal.PlainTime.from({ hour }),
      }).epochMilliseconds / 1000;
    if (at > now && (weekday === undefined || date.dayOfWeek === weekday))
      return at;
    date = date.add({ days: 1 });
  }
}

/** The date of an instant in `zone`, as `YYYY-MM-DD`. */
export const leagueDate = (at: number, zone: string) =>
  Temporal.Instant.fromEpochMilliseconds(at * 1000)
    .toZonedDateTimeISO(zone)
    .toPlainDate()
    .toString();

/** The link's planning is on: the one predicate planning and the day's reserve share. */
export const autoPlanned = (link: Pick<ActiveLink, "sync">) =>
  link.sync === "auto";

/** The need's link, as a source reads it. */
export const sourceLink = (link: ActiveLink): SourceLink => ({
  teamId: link.team_id,
  provider: link.provider,
  leagueRef: link.league_ref,
  seasonRef: link.season_ref,
  leagueTeamRef: link.league_team_ref,
});

type PlanGame = {
  id: string;
  starts_at: number;
  ends_at: number;
  status: string;
};

/** One job a source takes for a need, with its payload and whether robots.txt lets its page be read. */
type Resolved = {
  spec: JobSpec;
  payload: JobPayload;
  allowed: boolean;
};

/**
 * The state of one planning pass: the ids wanted, the states read, and the inserts. Ids are derived from what a job
 * is for, so planning twice adds nothing and a job that already ran is never planned again.
 */
export function planner(
  core: Pick<Core, "storage">,
  now: number,
  gate: PlanGate,
  /** Gives a failed logo job its daily attempt. */
  revive: (id: string) => boolean,
) {
  const sql = core.storage.sql;
  const wanted = new Set<string>();
  const states = new Map<string, string>();
  const stateOf = (id: string) => {
    if (!states.has(id))
      states.set(
        id,
        sql
          .exec<{ state: string }>(
            "SELECT state FROM league_jobs WHERE id = ?",
            id,
          )
          .toArray()[0]?.state ?? "",
      );
    return states.get(id) ?? "";
  };
  // A failed ticker step also lets the chain, and the results CSV, go on.
  const settled = (id: string) =>
    ["done", "skipped", "failed"].includes(stateOf(id));
  /** When the league day began in `zone`, in milliseconds. */
  const dayStart = (zone: string) =>
    Temporal.Instant.fromEpochMilliseconds(now * 1000)
      .toZonedDateTimeISO(zone)
      .startOfDay().epochMilliseconds;
  // A job skipped on an earlier day (budget, robots) that may be sent again today is retried (5.5).
  const retry = (id: string, zone: string) => {
    sql.exec(
      "UPDATE league_jobs SET state = 'due', due_at = ?, request_key = NULL, last_error = NULL, updated_at = ? WHERE id = ? AND state = 'skipped' AND updated_at < ?",
      now,
      now,
      id,
      dayStart(zone) / 1000,
    );
    states.delete(id);
  };
  const add = (
    link: Pick<ActiveLink, "team_id">,
    id: string,
    kind: string,
    due: number,
    cls: number,
    payload: JobPayload,
  ) => {
    wanted.add(id);
    sql.exec(
      "INSERT OR IGNORE INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'due', ?)",
      id,
      link.team_id,
      kind,
      JSON.stringify(payload),
      due,
      cls,
      now,
    );
    states.delete(id);
  };
  return {
    sql,
    now,
    gate,
    wanted,
    stateOf,
    settled,
    dayStart,
    retry,
    add,
    revive,
    zoneOf: (link: ActiveLink) => teamZone(sql, link.team_id, link.provider),
  };
}
export type Planner = ReturnType<typeof planner>;

/** What the link's payload starts from. */
export const basePayload = (link: ActiveLink): JobPayload => ({
  provider: link.provider,
  leagueRef: link.league_ref,
  seasonRef: link.season_ref,
  leagueTeamRef: link.league_team_ref,
});

/** The jobs the source takes for a need, with robots.txt applied to the page each reads. */
const resolver =
  (p: Planner, source: LeagueSource, base: JobPayload) =>
  (need: Need): Resolved[] =>
    source.jobsFor(need, { scope: p.gate.scope }).map((spec) => {
      const payload = { ...base, ...spec.payload };
      return {
        spec,
        payload,
        allowed: !p.gate.disallowed.includes(
          source.pageOf({ kind: spec.kind, payload }).page,
        ),
      };
    });
const idOf = ({ spec }: Resolved, when?: string) =>
  jobId(spec.kind, spec.key, when, spec.part);

/**
 * Plans what a link needs, by the cadence, asking the source for the jobs of each need. A source with no job for a
 * need plans nothing for it. Returns false when the link is not planned beyond its confirmation (planning is off for
 * it, or it has no source), which also skips what the caller plans next from its games.
 */
export function planLink(
  p: Planner,
  link: ActiveLink,
  source: LeagueSource | undefined,
): boolean {
  if (!source) return false;
  const { sql, now } = p;
  const zone = p.zoneOf(link);
  const sl = sourceLink(link);
  const base = basePayload(link);
  const date = (at: number) => leagueDate(at, zone);
  const next = (hour: number, weekday?: number, from = now) =>
    nextLeagueTime(from, zone, hour, weekday);
  const resolve = resolver(p, source, base);
  const put = (
    job: Resolved,
    when: string | undefined,
    due: number,
    retry = false,
  ) => {
    const id = idOf(job, when);
    if (retry) p.retry(id, zone);
    p.add(link, id, job.spec.kind, due, job.spec.cls, job.payload);
  };
  /** Plans every job of a need that may be read, due at `due`, named for `when`. */
  const plan = (
    need: Need,
    when: string | undefined,
    due: number,
    retry = false,
  ) => {
    for (const job of resolve(need))
      if (job.allowed) put(job, when, due, retry);
  };
  const schedule = (upcoming: boolean): Need => ({
    kind: "schedule",
    link: sl,
    window: "season",
    upcoming,
  });
  const roster: Need = { kind: "roster", link: sl };
  const confirmed = String(link.confirmed_at);

  // On confirming the link: the season at once, and its roster.
  plan({ kind: "season", link: sl }, confirmed, now, true);
  plan(roster, confirmed, now, true);
  if (!autoPlanned(link)) return false;

  // The next season: from 14 days before the last game, each Monday at 06:00, then monthly 8 weeks after it (5.5).
  const seasons = source.seasons;
  const probes = Array.from({ length: seasons?.probes ?? 0 }, (_, i) =>
    resolve({ kind: "season", link: sl, probe: i + 1 }).filter(
      (job) => job.allowed,
    ),
  ).flat();
  if (seasons && probes.length) {
    const span = sql
      .exec<{ last: number | null }>(
        "SELECT last_game_at AS last FROM league_seasons WHERE provider = ? AND league_ref = ? AND season_ref = ?",
        link.provider,
        link.league_ref,
        link.season_ref,
      )
      .toArray()[0];
    // A later season already started, or one this team is in, ends the probing.
    const later = sql
      .exec<{ season_ref: string }>(
        `SELECT n.season_ref FROM league_seasons n WHERE n.provider = ? AND n.league_ref = ?
           AND (n.started_at IS NOT NULL OR EXISTS (SELECT 1 FROM league_teams t WHERE t.provider = n.provider AND t.league_ref = n.league_ref AND t.season_ref = n.season_ref AND t.league_team_ref = ?))`,
        link.provider,
        link.league_ref,
        link.league_team_ref,
      )
      .toArray()
      .some(
        (row) => seasons.order(row.season_ref) > seasons.order(link.season_ref),
      );
    if (span?.last != null && !later && now >= span.last - PROBE_BEFORE) {
      let at = next(CHECK_HOUR, 1);
      if (now >= span.last + PROBE_WEEKLY)
        while (Number(date(at).slice(8)) > 7) at = next(CHECK_HOUR, 1, at);
      for (const job of probes) put(job, date(at), at);
    }
  }
  const games = sql
    .exec<PlanGame>(
      "SELECT id, starts_at, ends_at, status FROM games WHERE team_id = ? AND provider = ? AND league_ref = ? AND season_ref = ? AND archived_at IS NULL",
      link.team_id,
      link.provider,
      link.league_ref,
      link.season_ref,
    )
    .toArray();
  const future = games.some(
    (game) =>
      game.starts_at > now &&
      (game.status === "scheduled" || game.status === "postponed"),
  );
  const late = games.some(
    (game) =>
      game.status === "scheduled" &&
      game.starts_at <= now &&
      game.starts_at >= now - LATE_RESULT_DAYS * DAY_S,
  );
  if (future || late) {
    const at = next(CHECK_HOUR);
    plan(schedule(future), `d${date(at)}`, at);
  }
  if (future) {
    const at = next(CHECK_HOUR, 1);
    plan(roster, `w${date(at)}`, at);
  }
  // Logos: each team's file once (a 404 settles as "no image"), the own team's again weekly with a conditional request (5.5).
  const near = sql
    .exec<{ ref: string }>(
      "SELECT DISTINCT opponent_ref AS ref FROM games WHERE team_id = ? AND provider = ? AND league_ref = ? AND season_ref = ? AND archived_at IS NULL AND opponent_ref IS NOT NULL AND starts_at BETWEEN ? AND ?",
      link.team_id,
      link.provider,
      link.league_ref,
      link.season_ref,
      now - DAY_S,
      now + LOGO_HORIZON,
    )
    .toArray()
    .map((row) => row.ref);
  for (const ref of new Set([link.league_team_ref, ...near])) {
    const row = sql
      .exec<{ logo_file: string | null; logo_hash: string | null }>(
        "SELECT logo_file, logo_hash FROM league_teams WHERE provider = ? AND league_ref = ? AND season_ref = ? AND league_team_ref = ?",
        link.provider,
        link.league_ref,
        link.season_ref,
        ref,
      )
      .toArray()[0];
    if (!row?.logo_file) continue;
    const [job] = resolve({
      kind: "logo",
      link: sl,
      teamRef: ref,
      file: row.logo_file,
    }).filter((resolved) => resolved.allowed);
    if (!job) continue;
    const id = idOf(job);
    if (!row.logo_hash) {
      // A job that failed on an earlier day gets its one daily attempt.
      if (
        sql
          .exec(
            "SELECT 1 FROM league_jobs WHERE id = ? AND state = 'failed' AND updated_at < ?",
            id,
            p.dayStart(zone) / 1000,
          )
          .toArray().length
      )
        p.revive(id);
      p.retry(id, zone);
      put(job, undefined, now);
    } else if (ref === link.league_team_ref && future) {
      const at = next(CHECK_HOUR, 1);
      put(job, `w${date(at)}`, at);
    }
  }
  // A preview names both teams for a coming game that still lacks the opponent's id or a logo file.
  for (const game of sql
    .exec<{ id: string; game_ref: string }>(
      "SELECT g.id, g.game_ref FROM games g WHERE g.team_id = ? AND g.provider = ? AND g.league_ref = ? AND g.season_ref = ? AND g.archived_at IS NULL AND g.status IN ('scheduled', 'postponed') AND g.starts_at > ? AND g.starts_at <= ? AND g.game_ref IS NOT NULL AND (g.opponent_ref IS NULL OR NOT EXISTS (SELECT 1 FROM league_teams t WHERE t.provider = g.provider AND t.league_ref = g.league_ref AND t.season_ref = g.season_ref AND t.league_team_ref = g.opponent_ref AND t.logo_file IS NOT NULL))",
      link.team_id,
      link.provider,
      link.league_ref,
      link.season_ref,
      now,
      now + LOGO_HORIZON,
    )
    .toArray())
    plan(
      {
        kind: "preview",
        link: sl,
        game: { id: game.id, ref: game.game_ref },
      },
      undefined,
      now,
      true,
    );
  for (const game of games) {
    const ref: GameRef = {
      id: game.id,
      startsAt: game.starts_at,
      endsAt: game.ends_at,
    };
    if (
      game.status === "scheduled" &&
      game.starts_at > now &&
      game.starts_at <= now + JOB_HORIZON
    )
      for (const job of resolve(schedule(true)))
        if (job.allowed) {
          const id = idOf(job, `pre:${game.id}:${game.starts_at}`);
          // Inside the 6 hours already (a new or moved game): the apply that brought it is fresher.
          if (game.starts_at - PRE_GAME >= now)
            p.add(
              link,
              id,
              job.spec.kind,
              game.starts_at - PRE_GAME,
              job.spec.cls,
              job.payload,
            );
          else p.wanted.add(id);
        }
    if (
      (game.status !== "scheduled" && game.status !== "final") ||
      game.ends_at < now - 3 * DAY_S ||
      game.ends_at > now + JOB_HORIZON
    )
      continue;
    const results = (step: "poll" | "settle" | "correct", poll?: number) =>
      resolve({ kind: "results", link: sl, game: ref, step, poll })[0];
    const when = String(game.ends_at);
    const polls = POLL_AFTER.map((_, i) => results("poll", i + 1)).filter(
      (job): job is Resolved => job !== undefined,
    );
    const settle = results("settle");
    const correct = results("correct");
    // An edit of a game that just ended starts a new chain only when no other chain ran in the last day.
    const first = polls[0] ?? settle;
    if (
      first &&
      sql
        .exec(
          "SELECT 1 FROM league_jobs WHERE id LIKE ? AND id != ? AND state != 'due' AND updated_at >= ? LIMIT 1",
          jobId(first.spec.kind, first.spec.key, "%", first.spec.part),
          idOf(first, when),
          now - DAY_S,
        )
        .toArray().length
    )
      continue;
    const ids = polls.map((job) => idOf(job, when));
    for (const [i, job] of polls.entries())
      if (job.allowed) p.wanted.add(ids[i] as string);
    for (const job of [settle, correct])
      if (job?.allowed) p.wanted.add(idOf(job, when));
    if (
      game.status === "scheduled" &&
      game.ends_at >= now - DAY_S &&
      polls[0]?.allowed
    )
      for (const [i, job] of polls.entries()) {
        const id = ids[i] as string;
        if (!p.stateOf(id)) {
          if (i === 0 || p.settled(ids[i - 1] as string))
            put(job, when, game.ends_at + (POLL_AFTER[i] ?? 0));
          break;
        }
        if (!p.settled(id)) break;
      }
    // The settled pull once, when the polls show the game final or after the last of them; then +48 h for corrections.
    if (
      settle?.allowed &&
      (!polls.length || p.settled(ids[0] as string)) &&
      (game.status === "final" ||
        !polls.length ||
        p.settled(ids[ids.length - 1] as string))
    ) {
      put(settle, when, now);
      if (correct?.allowed && p.settled(idOf(settle, when)))
        put(correct, when, game.ends_at + CORRECTION_AFTER);
    }
  }
  return true;
}

/** The server's backfill for today: the jobs waiting or already tried since the league day began (at most 40 a day). */
export function sheetBackfill(p: Planner) {
  const { sql } = p;
  const today = p.dayStart(DEFAULT_ZONE);
  let used = sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM league_jobs WHERE kind = 'sheet-backfill' AND (state IN ('due', 'waiting') OR updated_at >= ?)",
      today / 1000,
    )
    .one().n;
  return {
    /** Takes one request of the day's budget; false when it is spent. */
    take: () => {
      if (used >= SHEET_BACKFILL_DAY) return false;
      used++;
      return true;
    },
    tried: (id: string) =>
      sql
        .exec(
          "SELECT 1 FROM league_jobs WHERE id = ? AND updated_at >= ?",
          id,
          today / 1000,
        )
        .toArray().length > 0,
  };
}

/**
 * Game sheets (5.7): at the final result, again at 12 h and 48 h, then daily for 14 days while none is in. The source
 * says which pages each round reads. A sheet is planned whole: when a page of its final round is out of scope or
 * barred by robots.txt, none of its rounds are.
 */
export function planSheets(
  p: Planner,
  link: ActiveLink,
  source: LeagueSource,
  backfill: ReturnType<typeof sheetBackfill>,
) {
  const { sql, now } = p;
  const zone = p.zoneOf(link);
  const sl = sourceLink(link);
  const resolve = resolver(p, source, basePayload(link));
  const confirmed = String(link.confirmed_at);
  const finals = sql
    .exec<{ id: string; game_ref: string; ends_at: number }>(
      "SELECT id, game_ref, ends_at FROM games WHERE team_id = ? AND provider = ? AND league_ref = ? AND season_ref = ? AND archived_at IS NULL AND status = 'final' AND game_ref IS NOT NULL ORDER BY ends_at DESC",
      link.team_id,
      link.provider,
      link.league_ref,
      link.season_ref,
    )
    .toArray();
  const fetched = (ref: string) =>
    sql
      .exec(
        "SELECT 1 FROM game_player_stats WHERE provider = ? AND league_ref = ? AND game_ref = ? AND source = 'league' LIMIT 1",
        link.provider,
        link.league_ref,
        ref,
      )
      .toArray().length > 0;
  for (const game of finals) {
    const ref: GameRef = { id: game.id, ref: game.game_ref };
    const jobsOf = (name: string) =>
      resolve({ kind: "sheet", link: sl, game: ref, round: name });
    const round = (name: string) => jobsOf(name).filter((job) => job.allowed);
    const final = jobsOf("final");
    if (!final.length || !final.every((job) => job.allowed)) continue;
    if (game.ends_at <= link.confirmed_at) {
      // Games played before the link, oldest season first and the newest game first within it: at most 40 sheet
      // requests a day for the server, at class 0. A settled page, or a game whose league sheet is in, is never asked for again.
      if (fetched(game.game_ref)) continue;
      for (const job of round("backfill")) {
        const id = idOf(job, confirmed);
        const state = p.stateOf(id);
        if (state === "done" || state === "failed") continue;
        const counted =
          state === "due" ||
          state === "waiting" ||
          (state === "skipped" && backfill.tried(id));
        if (!counted) {
          if (!backfill.take()) continue;
          p.retry(id, zone);
        }
        p.add(link, id, job.spec.kind, now, job.spec.cls, job.payload);
      }
      continue;
    }
    if (game.ends_at < now - LATE_RESULT_DAYS * DAY_S) continue;
    const put = (job: Resolved, when: string, due: number, retry = false) => {
      const id = idOf(job, when);
      if (retry) p.retry(id, zone);
      p.add(link, id, job.spec.kind, due, job.spec.cls, job.payload);
    };
    for (const job of final) put(job, "final", now, true);
    for (const [name, after] of SHEET_CORRECTIONS)
      for (const job of round(name)) put(job, name, game.ends_at + after);
    // A sheet published after 48 h is still picked up: the daily check runs until one is in.
    const last = round("r48")[0];
    if (
      last &&
      p.settled(idOf(last, "r48")) &&
      !fetched(game.game_ref) &&
      // A league sheet held against an upload is waiting for a person, not for another fetch.
      !sql
        .exec(
          "SELECT 1 FROM league_review WHERE kind = 'sheet' AND game_id = ? AND decision IS NULL LIMIT 1",
          game.id,
        )
        .toArray().length
    ) {
      const at = nextLeagueTime(now, zone, CHECK_HOUR);
      if (at < game.ends_at + LATE_RESULT_DAYS * DAY_S) {
        const name = `late-${leagueDate(at, zone)}`;
        for (const job of round(name)) put(job, name, at);
      }
    }
  }
}

/**
 * The league's suspensions list (5.5), league-wide: daily at 06:00 while a linked season has games; the first run
 * reads further back at class 0. The source says which pages a read takes; this decides when each is read.
 */
export function planSuspensions(core: Core, p: Planner) {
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
    const active = sql
      .exec(
        `SELECT 1 FROM games g WHERE g.provider = ? AND g.league_ref = ? AND g.archived_at IS NULL
             AND EXISTS (SELECT 1 FROM ${ACTIVE_FROM} WHERE l.team_id = g.team_id AND l.provider = g.provider AND l.league_ref = g.league_ref AND l.season_ref = g.season_ref AND ${activeWhere(core.env)})
           LIMIT 1`,
        league.provider,
        league.league_ref,
      )
      .toArray().length;
    const source = leagueSource(league.provider);
    if (!active || !source) continue;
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
    const read = (
      run: "first" | "daily" | "warning",
      round: string,
      page = 1,
    ) =>
      resolve({ kind: "suspensions", link, run, round, page }).filter(
        (job) => job.allowed,
      );
    const [probe] = read("first", "first");
    // No job for the list: the scope or the source leaves it out, or its page is barred.
    if (!probe) continue;
    const base = jobId(probe.spec.kind, probe.spec.key);
    const plan = (
      run: "first" | "daily" | "warning",
      round: string,
      when: string,
      due: number,
      page = 1,
    ) => {
      for (const job of read(run, round, page))
        p.add(
          { team_id: league.team_id },
          idOf(job, when),
          job.spec.kind,
          due,
          job.spec.cls,
          job.payload,
        );
    };
    const stored = sql
      .exec(
        "SELECT 1 FROM league_suspension_rows WHERE provider = ? AND league_ref = ? LIMIT 1",
        league.provider,
        league.league_ref,
      )
      .toArray().length;
    const zone = teamZone(sql, league.team_id, league.provider);
    const at = nextLeagueTime(now, zone, CHECK_HOUR);
    // The first run is its jobs: a page that was refused or failed is read again where it stopped, never from page 1.
    const first = sql
      .exec<{ id: string; state: string; updated_at: number; page: number }>(
        "SELECT id, state, updated_at, COALESCE(json_extract(payload, '$.pageNumber'), 1) AS page FROM league_jobs WHERE id GLOB ?",
        `${base}:first:*`,
      )
      .toArray();
    const running = first.filter((job) =>
      ["due", "waiting"].includes(job.state),
    );
    for (const job of running) p.wanted.add(job.id);
    const stopped = first.filter((job) =>
      ["skipped", "failed"].includes(job.state),
    );
    if (!first.length && !stored) plan("first", "first", "first", now);
    else if (!running.length && stopped.length) {
      const next =
        Math.max(
          0,
          ...first.filter((job) => job.state === "done").map((job) => job.page),
        ) + 1;
      const failed = stopped.some((job) => job.state === "failed");
      // Refused by the budget: asked again in an hour. Failed five times: once more at the next daily time, with a fresh count.
      const due = failed
        ? at
        : Math.max(
            now,
            Math.max(...stopped.map((job) => job.updated_at)) + HOUR_S,
          );
      sql.exec(
        "DELETE FROM league_jobs WHERE id GLOB ? AND state IN ('skipped','failed')",
        `${base}:first:*`,
      );
      if (failed)
        core.storage.kv.delete(
          `league-fail:${league.team_id}:${league.season_ref}:suspensions`,
        );
      plan("first", "first", "first", due, next);
    }
    // The daily run waits for the first page of the first run.
    if (first.some((job) => job.state === "done") || stored) {
      const day = `d${leagueDate(at, zone)}`;
      plan("daily", day, day, at);
      // An early warning is answered by the league's list: one more read of its first page, 2 h after the warning opened (18.6).
      for (const warning of warningFetches(
        sql,
        league.provider,
        league.league_ref,
      ))
        plan(
          "warning",
          "warn",
          `w:${warning.game}:${warning.at}`,
          Math.max(now, warning.at),
        );
    }
  }
}
