import { RINK_GAMES_OFF, RINK_LOOK_AGAIN } from "../../copy";
import type { Core } from "../../core/module";
import { InputError } from "../../errors";
import { rinkSource, SEATTLE } from "../../stick-puck/packs";
import {
  type GamesLookup,
  SESSION_KINDS,
  type TeamCandidate,
} from "../../stick-puck/types";
import { teamBroken, teamOn } from "../discord";
import { applyRinkEvents } from "./events";

/**
 * A team's link to its rink schedule (league cadence design 4.1): the manager looks the team up at a company,
 * confirms one candidate, and the Workshop tells the rink feed. The feed fetches games for a company only while
 * some server has a team registered, so nothing is fetched before a confirm. Every write is one transaction in the
 * Workshop; telling the feed happens after it and is repeated by `settleRinks` until it has been done, so a restart
 * between the commit and the call loses nothing.
 */
type Sql = Pick<SqlStorage, "exec">;

export const RINK_PACK = SEATTLE.id;
/** A looked-up list is good for this long, as the feed keeps its own answer. */
const LOOKUP_SECONDS = 24 * 3600;
/** A match the feed made on its own (a single hit registers it) is let go after this long without a confirm. */
const ASKED_SECONDS = 3600;
/** The read and the apply run at most this often. */
const SYNC_MS = 10 * 60_000;
const RETRY_MS = 60_000;
const READ_BACK = 86400;
const READ_AHEAD = 15 * 86400;

const LOOKUP = (teamId: string, company: string) =>
  `rink-lookup:${teamId}:${company}`;
const FORGET = "rink-forget";
const ASKED = "rink-asked";
const SYNCED = "rink-synced";
/** What the last settle found `wanted` to be, for `rinkWake`, which has no environment to ask. */
const ON = "rink-on";
const CHECKED = "rink-checked";
const RETRY = "rink-retry";

type Key = { company: string; teamId: number };
type Lookup = { at: number; candidates: TeamCandidate[] };
type LinkRow = {
  team_id: string;
  company: string;
  rink_team_id: number;
  name: string;
  season: string;
  confirmed_by: string;
  confirmed_at: number;
  told_at: number | null;
};

/** The switch: on only when `RINK_GAMES` is exactly "on". */
export const rinkGamesOn = (env?: { RINK_GAMES?: string }) =>
  env?.RINK_GAMES === "on";

/** The DaySmart companies the pack lists: where a team's rink schedule can be found. */
export const rinkCompanies = (): string[] => {
  const found = new Set<string>();
  for (const rink of SEATTLE.rinks)
    for (const kind of SESSION_KINDS) {
      const source = rinkSource(rink, kind);
      if (source?.adapter === "daysmart") found.add(source.company);
    }
  return [...found];
};

const tableReady = (sql: Sql) =>
  sql
    .exec(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'team_rink_teams'",
    )
    .toArray().length > 0;

/** Rink schedules work for this server now: the switch is on and Teams is on and whole. */
const wanted = (core: Core) =>
  rinkGamesOn(core.env) && teamOn(core) && !teamBroken(core);

const links = (sql: Sql, teamId?: string) =>
  sql
    .exec<LinkRow>(
      `SELECT * FROM team_rink_teams${teamId ? " WHERE team_id = ?" : ""} ORDER BY team_id, company, rink_team_id`,
      ...(teamId ? [teamId] : []),
    )
    .toArray();

function need(core: Core, teamId: string, company?: string) {
  if (!rinkGamesOn(core.env)) throw new InputError(RINK_GAMES_OFF);
  const sql = core.storage.sql;
  if (!sql.exec("SELECT 1 FROM teams WHERE id = ?", teamId).toArray().length)
    throw new InputError("Team not found.");
  if (company !== undefined && !rinkCompanies().includes(company))
    throw new InputError("Choose a rink.");
}

/**
 * Asks the feed for the rink teams that match a team's name at a company, and keeps the answer for the confirm.
 * It is the only way to a confirm: a team id the feed did not offer is refused. A single match also registers
 * itself at the feed (the port's `games`), so it is noted and let go again unless it is confirmed within the hour.
 */
export async function lookupRinkTeam(
  core: Core,
  query: {
    serverId: string;
    teamId: string;
    company: string;
    seasonHint?: string;
  },
  now: number,
): Promise<GamesLookup> {
  need(core, query.teamId, query.company);
  const name = core.storage.sql
    .exec<{ name: string }>("SELECT name FROM teams WHERE id = ?", query.teamId)
    .one().name;
  if (!core.rinks) throw new InputError(RINK_GAMES_OFF);
  const answer = await core.rinks.feed(RINK_PACK).games({
    serverId: query.serverId,
    company: query.company,
    teamName: name,
    ...(query.seasonHint ? { seasonHint: query.seasonHint } : {}),
  });
  const kv = core.storage.kv;
  const key = LOOKUP(query.teamId, query.company);
  if (answer.status === "matched" || answer.status === "candidates") {
    const candidates =
      answer.status === "matched" ? [answer.team] : answer.candidates;
    kv.put<Lookup>(key, { at: now, candidates });
    if (answer.status === "matched") {
      const asked = kv.get<(Key & { at: number })[]>(ASKED) ?? [];
      kv.put(ASKED, [
        ...asked.filter(
          (item) =>
            item.company !== query.company || item.teamId !== answer.team.id,
        ),
        { company: query.company, teamId: answer.team.id, at: now },
      ]);
    }
  } else kv.delete(key);
  return answer;
}

/** What `lookupRinkTeam` kept for a team, newest first and not stale. */
export function keptLookups(
  core: Pick<Core, "storage">,
  teamId: string,
  now: number,
) {
  return rinkCompanies()
    .map((company) => ({
      company,
      lookup: core.storage.kv.get<Lookup>(LOOKUP(teamId, company)),
    }))
    .flatMap(({ company, lookup }) =>
      lookup && now - lookup.at <= LOOKUP_SECONDS
        ? [{ company, at: lookup.at, candidates: lookup.candidates }]
        : [],
    );
}

function forget(core: Pick<Core, "storage">, rows: Key[]) {
  if (!rows.length) return;
  const kv = core.storage.kv;
  const pending = kv.get<Key[]>(FORGET) ?? [];
  kv.put(FORGET, [
    ...pending,
    ...rows.filter(
      (row) =>
        !pending.some(
          (item) => item.company === row.company && item.teamId === row.teamId,
        ),
    ),
  ]);
}

/** Removes a team's link at one company, or at every company, with the events matched through it. True when there was one. */
function drop(core: Core, teamId: string, company?: string): boolean {
  const sql = core.storage.sql;
  const rows = links(sql, teamId).filter(
    (row) => company === undefined || row.company === company,
  );
  for (const row of rows) {
    sql.exec(
      "DELETE FROM team_rink_teams WHERE team_id = ? AND company = ? AND rink_team_id = ?",
      teamId,
      row.company,
      row.rink_team_id,
    );
    sql.exec(
      "DELETE FROM game_rink_events WHERE team_id = ? AND company = ?",
      teamId,
      row.company,
    );
    core.storage.kv.delete(LOOKUP(teamId, row.company));
  }
  forget(
    core,
    rows.map((row) => ({ company: row.company, teamId: row.rink_team_id })),
  );
  return rows.length > 0;
}

/**
 * Confirms one of the candidates the last lookup returned as the team's rink team at a company. The same
 * confirm again changes nothing. A team has one link per company: another one there is replaced. The feed is told
 * by `settleRinks`. Returns whether anything changed.
 */
export function confirmRinkTeam(
  core: Core,
  input: { teamId: string; company: string; rinkTeamId: number; by: string },
  now: number,
): boolean {
  need(core, input.teamId, input.company);
  return core.storage.transactionSync(() => {
    const sql = core.storage.sql;
    const kept = core.storage.kv.get<Lookup>(
      LOOKUP(input.teamId, input.company),
    );
    const own = links(sql, input.teamId).find(
      (row) =>
        row.company === input.company && row.rink_team_id === input.rinkTeamId,
    );
    if (own) return false;
    const candidate =
      kept && now - kept.at <= LOOKUP_SECONDS
        ? kept.candidates.find((item) => item.id === input.rinkTeamId)
        : undefined;
    if (!candidate) throw new InputError(RINK_LOOK_AGAIN);
    const taken = sql
      .exec<{ team_id: string }>(
        "SELECT team_id FROM team_rink_teams WHERE company = ? AND rink_team_id = ? AND team_id <> ?",
        input.company,
        input.rinkTeamId,
        input.teamId,
      )
      .toArray()[0];
    if (taken) throw new InputError("Another team already has that one.");
    drop(core, input.teamId, input.company);
    sql.exec(
      "INSERT INTO team_rink_teams (team_id, company, rink_team_id, name, season, confirmed_by, confirmed_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      input.teamId,
      input.company,
      candidate.id,
      candidate.name,
      candidate.season,
      input.by,
      now,
    );
    core.storage.kv.delete(LOOKUP(input.teamId, input.company));
    return true;
  });
}

/** Removes a team's rink link, at one company or at all of them. It works while the switch is off. */
export function unlinkRinkTeam(
  core: Core,
  input: { teamId: string; company?: string },
): boolean {
  const sql = core.storage.sql;
  if (
    !sql.exec("SELECT 1 FROM teams WHERE id = ?", input.teamId).toArray().length
  )
    throw new InputError("Team not found.");
  return core.storage.transactionSync(() =>
    drop(core, input.teamId, input.company),
  );
}

/** A deleted team's links, in the delete's own transaction. */
export function forgetTeamRinks(core: Core, teamId: string) {
  if (tableReady(core.storage.sql)) drop(core, teamId);
}

/**
 * A person's pick of the game an event belongs to, for an event the matcher could not place (a tie, or none within
 * 90 minutes). The pair is sticky from then on. The same pick again changes nothing.
 */
export function pickRinkGame(
  core: Core,
  input: { teamId: string; eventId: string; gameId: string },
): boolean {
  need(core, input.teamId);
  return core.storage.transactionSync(() => {
    const sql = core.storage.sql;
    const event = sql
      .exec<{ game_id: string | null; matched: string | null }>(
        "SELECT game_id, matched FROM game_rink_events WHERE team_id = ? AND event_id = ? AND gone_at IS NULL",
        input.teamId,
        input.eventId,
      )
      .toArray()[0];
    if (!event) throw new InputError("That game isn’t on the rink schedule.");
    if (event.game_id === input.gameId) return false;
    if (event.game_id) throw new InputError("That game already has a match.");
    const game = sql
      .exec(
        "SELECT 1 FROM games WHERE id = ? AND team_id = ? AND archived_at IS NULL AND status IN ('scheduled','postponed')",
        input.gameId,
        input.teamId,
      )
      .toArray();
    if (!game.length) throw new InputError("Game not found.");
    const held = sql
      .exec(
        "SELECT 1 FROM game_rink_events WHERE team_id = ? AND game_id = ? AND gone_at IS NULL",
        input.teamId,
        input.gameId,
      )
      .toArray();
    if (held.length) throw new InputError("That game already has a match.");
    sql.exec(
      "UPDATE game_rink_events SET game_id = ?, matched = 'person', tie = NULL WHERE team_id = ? AND event_id = ?",
      input.gameId,
      input.teamId,
      input.eventId,
    );
    return true;
  });
}

const warn = (event: string, error: unknown) =>
  console.warn(
    JSON.stringify({
      event,
      error: error instanceof Error ? error.message : String(error),
    }),
  );

/**
 * Tells the feed what the links say, and nothing else: registers a team that was confirmed, unregisters one that
 * was removed, and unregisters every team while the switch or Teams is off. It never throws for the feed: a failed
 * call stays pending and the next wake tries again. Every call is safe to repeat.
 */
export async function settleRinks(core: Core, nowMs = Date.now()) {
  const sql = core.storage.sql;
  const kv = core.storage.kv;
  const serverId = core.league?.guildId;
  if (!core.rinks || !serverId || !tableReady(sql)) return;
  const feed = core.rinks.feed(RINK_PACK);
  const on = wanted(core);
  if (kv.get<boolean>(ON) !== on) kv.put(ON, on);
  const rows = links(sql);
  const still = (key: Key) =>
    on &&
    rows.some(
      (row) => row.company === key.company && row.rink_team_id === key.teamId,
    );
  let failed = false;
  const tell = async (
    action: "registerTeam" | "unregisterTeam",
    key: Key,
  ): Promise<boolean> => {
    try {
      await feed[action]({
        serverId,
        company: key.company,
        teamId: key.teamId,
      });
      return true;
    } catch (error) {
      failed = true;
      warn("rink_settle_failed", error);
      return false;
    }
  };
  const pending = kv.get<Key[]>(FORGET) ?? [];
  const left: Key[] = [];
  for (const key of pending)
    if (still(key) || (await tell("unregisterTeam", key))) continue;
    else left.push(key);
  if (left.length) kv.put(FORGET, left);
  else kv.delete(FORGET);
  const asked = kv.get<(Key & { at: number })[]>(ASKED) ?? [];
  const keep: (Key & { at: number })[] = [];
  for (const item of asked) {
    if (on && still({ company: item.company, teamId: item.teamId })) continue;
    if (on && nowMs / 1000 - item.at < ASKED_SECONDS) keep.push(item);
    else if (!(await tell("unregisterTeam", item))) keep.push(item);
  }
  if (keep.length) kv.put(ASKED, keep);
  else kv.delete(ASKED);
  const stamp = Math.floor(nowMs / 1000);
  for (const row of rows) {
    const key = { company: row.company, teamId: row.rink_team_id };
    if (on && row.told_at === null) {
      if (await tell("registerTeam", key))
        sql.exec(
          "UPDATE team_rink_teams SET told_at = ? WHERE team_id = ? AND company = ? AND rink_team_id = ?",
          stamp,
          row.team_id,
          row.company,
          row.rink_team_id,
        );
    } else if (!on && row.told_at !== null) {
      if (await tell("unregisterTeam", key))
        sql.exec(
          "UPDATE team_rink_teams SET told_at = NULL WHERE team_id = ? AND company = ? AND rink_team_id = ?",
          row.team_id,
          row.company,
          row.rink_team_id,
        );
    }
  }
  if (failed) kv.put(RETRY, nowMs + RETRY_MS);
  else kv.delete(RETRY);
}

/**
 * The read and the apply: settles the feed, reads the stored events of every linked team and matches them to the
 * games. Runs at most every ten minutes unless `force`. With the switch off, or Teams off, it only settles.
 */
export async function syncRinks(core: Core, nowMs = Date.now(), force = false) {
  await settleRinks(core, nowMs);
  const sql = core.storage.sql;
  const kv = core.storage.kv;
  if (!core.rinks || !tableReady(sql)) return;
  kv.put(CHECKED, nowMs);
  if (!wanted(core)) return;
  const rows = links(sql);
  if (!rows.length) return;
  if (!force && nowMs - (kv.get<number>(SYNCED) ?? 0) < SYNC_MS) return;
  const feed = core.rinks.feed(RINK_PACK);
  const now = Math.floor(nowMs / 1000);
  const teams = [
    ...new Map(
      rows.map((row) => [
        `${row.company}:${row.rink_team_id}`,
        { company: row.company, id: row.rink_team_id },
      ]),
    ).values(),
  ];
  const fetched: Record<string, boolean> = {};
  for (const company of new Set(rows.map((row) => row.company)))
    fetched[company] = (await feed.gamesStatus({ company })).fetchedAt !== null;
  const events = await feed.rinkEvents({
    teams,
    from: now - READ_BACK,
    to: now + READ_AHEAD,
  });
  const zone =
    core.storage.kv.get<{ timeZone?: string }>("settings")?.timeZone ??
    SEATTLE.timeZone;
  core.storage.transactionSync(() =>
    applyRinkEvents(sql, { now, zone, events, fetched }),
  );
  kv.put(SYNCED, nowMs);
}

/**
 * Epoch ms at which the alarm must run for the rink schedules: now while the feed has to be told, the end of the
 * hour a single match is kept, and every ten minutes while a link exists. It reads what the last settle stored, as
 * the alarm's wake has no environment.
 */
export function rinkWake(core: Pick<Core, "storage">): number[] {
  const sql = core.storage.sql;
  if (!tableReady(sql)) return [];
  const kv = core.storage.kv;
  const on = kv.get<boolean>(ON) === true && teamOn(core) && !teamBroken(core);
  const rows = links(sql);
  const wake: number[] = [];
  const retry = kv.get<number>(RETRY) ?? Date.now();
  if (
    (kv.get<Key[]>(FORGET) ?? []).length ||
    rows.some((row) => (row.told_at === null) === on)
  )
    wake.push(retry);
  for (const item of kv.get<(Key & { at: number })[]>(ASKED) ?? [])
    wake.push(on ? (item.at + ASKED_SECONDS) * 1000 : retry);
  if (rows.length) wake.push((kv.get<number>(CHECKED) ?? 0) + SYNC_MS);
  return wake;
}

export type RinkStatus = Record<
  string,
  { fetchedAt: number | null; failing: boolean }
>;
type EventView = {
  eventId: string;
  company: string;
  startsAt: number;
  endsAt: number;
  rink: string;
  sheet: string | null;
  lockerRoom: string | null;
  opponent: string | null;
  side: "home" | "away";
};
type EventRow = {
  event_id: string;
  company: string;
  game_id: string | null;
  starts_at: number;
  ends_at: number;
  rink: string;
  sheet: string | null;
  locker_room: string | null;
  opponent: string | null;
  side: "home" | "away";
  matched: "auto" | "person" | null;
  tie: string | null;
};

/** The companies a team is linked at, for `gamesStatus`. */
export const linkedCompanies = (core: Core, teamId: string): string[] =>
  tableReady(core.storage.sql)
    ? [...new Set(links(core.storage.sql, teamId).map((row) => row.company))]
    : [];

/**
 * What the dashboard row shows for a team: the links and the feed's state at each company, the candidates the last
 * look-up kept, the events matched to games, the ones no game fits (`unmatched`) and the ones two games fit
 * (`ties`, each with the games to pick from). Past events a day old are left out.
 */
export function rinkView(
  core: Core,
  teamId: string,
  status: RinkStatus,
  now: number,
) {
  const sql = core.storage.sql;
  const enabled = rinkGamesOn(core.env);
  if (!sql.exec("SELECT 1 FROM teams WHERE id = ?", teamId).toArray().length)
    throw new InputError("Team not found.");
  const ready = tableReady(sql);
  const events = ready
    ? sql
        .exec<EventRow>(
          `SELECT event_id, company, game_id, starts_at, ends_at, rink, sheet, locker_room, opponent, side, matched, tie
           FROM game_rink_events WHERE team_id = ? AND gone_at IS NULL AND starts_at >= ? ORDER BY starts_at, event_id`,
          teamId,
          now - READ_BACK,
        )
        .toArray()
    : [];
  const view = (row: EventRow): EventView => ({
    eventId: row.event_id,
    company: row.company,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    rink: row.rink,
    sheet: row.sheet,
    lockerRoom: row.locker_room,
    opponent: row.opponent,
    side: row.side,
  });
  const game = (id: string) =>
    sql
      .exec<{ id: string; starts_at: number; opponent: string }>(
        "SELECT id, starts_at, opponent FROM games WHERE id = ?",
        id,
      )
      .toArray()[0];
  return {
    enabled,
    teamId,
    companies: rinkCompanies(),
    links: ready
      ? links(sql, teamId).map((row) => ({
          company: row.company,
          rinkTeamId: row.rink_team_id,
          name: row.name,
          season: row.season,
          confirmedBy: row.confirmed_by,
          confirmedAt: row.confirmed_at,
          status: status[row.company] ?? null,
        }))
      : [],
    candidates: enabled ? keptLookups(core, teamId, now) : [],
    matched: events
      .filter((row) => row.game_id)
      .map((row) => ({
        ...view(row),
        gameId: row.game_id as string,
        by: row.matched,
      })),
    unmatched: events.filter((row) => !row.game_id && !row.tie).map(view),
    ties: events
      .filter((row) => !row.game_id && row.tie)
      .map((row) => ({
        ...view(row),
        games: (JSON.parse(row.tie as string) as string[]).flatMap((id) => {
          const found = game(id);
          return found
            ? [
                {
                  id: found.id,
                  startsAt: found.starts_at,
                  opponent: found.opponent,
                },
              ]
            : [];
        }),
      })),
  };
}
