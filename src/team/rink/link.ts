import {
  RINK_LOOK_AGAIN,
  RINK_TEAM_ARCHIVED,
  RINK_UNAVAILABLE,
  rinkTaken,
} from "../../copy";
import type { Core } from "../../core/module";
import { halted } from "../../core/platform";
import { InputError } from "../../errors";
import { PACKS, type PackId } from "../../stick-puck/packs";
import { spSettings } from "../../stick-puck/settings";
import type {
  GamesLookup,
  Pack,
  RinkEvent,
  TeamCandidate,
} from "../../stick-puck/types";
import { DEFAULT_TIMEZONE } from "../../zones";
import { teamBroken, teamOn } from "../discord-controls";
import {
  answerAt,
  closeRow,
  type ReviewRow,
  settleDueReviews,
} from "../league/sync";
import { applyRinkGames, officialRoomChanged } from "./apply";
import { currentPosting } from "./assignment";
import { packCompanies } from "./company-names";
import { applyRinkEvents } from "./events";

/**
 * A team's link to its rink schedule (league cadence design 4.1): the manager looks the team up at a company,
 * confirms one candidate, and the Workshop tells the rink feed. The feed fetches games for a company only while
 * some server has a team registered, so nothing is fetched before a confirm. Every write is one transaction in the
 * Workshop; telling the feed happens after it and is repeated by `settleRinks` until it has been done, so a restart
 * between the commit and the call loses nothing. A team is registered only while Teams is on and whole, the server
 * is not paused and the team is not archived; in every other state `settleRinks` lets it go, also while the module
 * is off, because the Workshop wakes for it then too.
 */
type Sql = Pick<SqlStorage, "exec">;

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
const CHECKED = "rink-checked";
const RETRY = "rink-retry";
/** When the feed next has something new: an hour after its last fetch. */
const NEXT = "rink-next";
const FEED_MS = 3600_000;

type Key = { company: string; teamId: number };
type Asked = Key & { at: number };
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
  /** The team's own, read with the link. */
  archived_at: number | null;
};

/** The DaySmart companies a pack lists: where a team's rink schedule can be found. */
export const rinkCompanies = (pack: Pack): string[] => packCompanies(pack);

/** The pack of the server's ice-times area: where its teams look for a rink schedule. */
const areaPack = (core: Pick<Core, "storage">): Pack | undefined => {
  try {
    const area = spSettings(core.storage.sql).area;
    return area ? PACKS[area] : undefined;
  } catch {
    // Stick and Puck failed to set up: no area, so no rink to look up, and Teams carries on.
    return undefined;
  }
};

/** The companies the server's teams can link at; none while it has no area. */
export const serverCompanies = (core: Pick<Core, "storage">): string[] => {
  const pack = areaPack(core);
  return pack ? rinkCompanies(pack) : [];
};

const packOfCompany = (company: string): Pack | undefined =>
  Object.values(PACKS).find((pack) => rinkCompanies(pack).includes(company));

/** The feed that holds a company's games: its pack's, whatever area the server has now, so a link is always let go where it was made. */
export function rinkFeed(core: Pick<Core, "rinks">, company: string) {
  const pack = packOfCompany(company);
  return pack && core.rinks ? core.rinks.feed(pack.id as PackId) : undefined;
}

const tableReady = (sql: Sql) =>
  sql
    .exec(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'team_rink_teams'",
    )
    .toArray().length > 0;

/** Rink schedules work for this server now: Teams is on and whole, and the server is not paused. */
const wanted = (core: Pick<Core, "storage">) =>
  teamOn(core) && !teamBroken(core) && !halted(core.storage.kv);

/** A link the feed is told about: schedules work and its team is not archived. */
const live = (on: boolean, row: LinkRow) => on && row.archived_at === null;

const links = (sql: Sql, teamId?: string) =>
  sql
    .exec<LinkRow>(
      `SELECT l.*, t.archived_at FROM team_rink_teams l LEFT JOIN teams t ON t.id = l.team_id${teamId ? " WHERE l.team_id = ?" : ""} ORDER BY l.team_id, l.company, l.rink_team_id`,
      ...(teamId ? [teamId] : []),
    )
    .toArray();

/** The team must exist; a new link needs it not archived and a company of the server's pack. */
function need(core: Core, teamId: string, company?: string, fresh = false) {
  const sql = core.storage.sql;
  const team = sql
    .exec<{ archived_at: number | null }>(
      "SELECT archived_at FROM teams WHERE id = ?",
      teamId,
    )
    .toArray()[0];
  if (!team) throw new InputError("Team not found.");
  if (fresh && team.archived_at !== null)
    throw new InputError(RINK_TEAM_ARCHIVED);
  if (company !== undefined) {
    const companies = serverCompanies(core);
    if (!companies.length) throw new InputError(RINK_UNAVAILABLE);
    if (!companies.includes(company)) throw new InputError("Choose a rink.");
  }
}

const same = (a: Key, b: Key) =>
  a.company === b.company && a.teamId === b.teamId;

/** Takes the processed items out of a pending list as it is now: whatever was added while a call to the feed was out stays. */
function settled<T extends Key>(
  core: Pick<Core, "storage">,
  name: string,
  done: T[],
  match: (a: T, b: T) => boolean = same,
) {
  const kv = core.storage.kv;
  const now = kv.get<T[]>(name) ?? [];
  const left = now.filter((item) => !done.some((one) => match(item, one)));
  if (left.length === now.length) return;
  if (left.length) kv.put(name, left);
  else kv.delete(name);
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
  need(core, query.teamId, query.company, true);
  const name = core.storage.sql
    .exec<{ name: string }>("SELECT name FROM teams WHERE id = ?", query.teamId)
    .one().name;
  const feed = query.serverId ? rinkFeed(core, query.company) : undefined;
  if (!feed) throw new InputError(RINK_UNAVAILABLE);
  const answer = await feed.games({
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
      // The feed registered a single match itself. A crash between its answer and this write leaves that unrecorded; the answer's cache keeps the next look from adding more.
      const key = { company: query.company, teamId: answer.team.id };
      const asked = kv.get<Asked[]>(ASKED) ?? [];
      const first = asked.find((item) => same(item, key));
      kv.put(ASKED, [
        ...asked.filter((item) => !same(item, key)),
        { ...key, at: first?.at ?? now },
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
  return serverCompanies(core)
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

/** Closes the open rink questions of these games: the rink schedule they came from is no longer linked. */
function closeRinkQuestions(core: Core, gameIds: string[]) {
  const sql = core.storage.sql;
  const now = Math.floor(Date.now() / 1000);
  for (const gameId of gameIds)
    for (const row of sql
      .exec<ReviewRow>(
        "SELECT * FROM league_review WHERE kind = 'edited' AND game_id = ? AND subject LIKE 'game:%:rink' AND decision IS NULL AND json_extract(detail, '$.source') = 'rink'",
        gameId,
      )
      .toArray())
      closeRow({ sql, now }, row, "unlink");
}

/** Removes a team's link at one company, or at every company, with the events matched through it. True when there was one. */
function drop(
  core: Core,
  teamId: string,
  company?: string,
  /** False when another link takes its place at once, so nothing is unlinked. */
  closing = true,
): boolean {
  const sql = core.storage.sql;
  const rows = links(sql, teamId).filter(
    (row) => company === undefined || row.company === company,
  );
  const games: string[] = [];
  const posted = new Set<string>();
  for (const row of rows) {
    for (const event of sql
      .exec<{ game_id: string; posted: number }>(
        "SELECT game_id, MAX(gone_at IS NULL AND TRIM(locker_room) <> '') AS posted FROM game_rink_events WHERE team_id = ? AND company = ? AND game_id IS NOT NULL GROUP BY game_id",
        teamId,
        row.company,
      )
      .toArray()) {
      games.push(event.game_id);
      if (event.posted && currentPosting(sql, event.game_id))
        posted.add(event.game_id);
    }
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
  for (const gameId of posted) officialRoomChanged(sql, gameId);
  if (closing) closeRinkQuestions(core, games);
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
  need(core, input.teamId, input.company, true);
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
    if (taken) throw new InputError(rinkTaken(candidate.name));
    drop(core, input.teamId, input.company, false);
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

/** Removes a team's rink link, at one company or at all of them. It works while Teams is off. */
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

/** A deleted team's links and kept look-ups, in the delete's own transaction. */
export function forgetTeamRinks(core: Core, teamId: string) {
  if (tableReady(core.storage.sql)) drop(core, teamId);
  for (const [key] of core.storage.kv.list({
    prefix: `rink-lookup:${teamId}:`,
  }))
    core.storage.kv.delete(key);
}

/**
 * A person's pick of the game an event belongs to, for an event the matcher could not place (a tie, or none within
 * 90 minutes) or placed wrongly. The pair is sticky from then on. The same pick again changes nothing.
 */
export function pickRinkGame(
  core: Core,
  input: { teamId: string; eventId: string; gameId: string },
): boolean {
  need(core, input.teamId);
  return core.storage.transactionSync(() => {
    const sql = core.storage.sql;
    const event = sql
      .exec<{ game_id: string | null }>(
        "SELECT game_id FROM game_rink_events WHERE team_id = ? AND event_id = ? AND gone_at IS NULL",
        input.teamId,
        input.eventId,
      )
      .toArray()[0];
    if (!event) throw new InputError("That game isn’t on the rink schedule.");
    if (event.game_id === input.gameId) return false;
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
    const previous = event.game_id && currentPosting(sql, event.game_id);
    sql.exec(
      "UPDATE game_rink_events SET game_id = ?, matched = 'person', tie = NULL WHERE team_id = ? AND event_id = ?",
      input.gameId,
      input.teamId,
      input.eventId,
    );
    if (event.game_id && previous) officialRoomChanged(sql, event.game_id);
    if (currentPosting(sql, input.gameId))
      officialRoomChanged(sql, input.gameId);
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
 * was removed, and unregisters every team while Teams is off or broken, the server is paused or its team is
 * archived. It never throws for the feed: a failed call stays pending and the next wake tries again. Every call
 * is safe to repeat, and a pending list is written back by what was processed, never by the snapshot read before
 * the calls, so what another request adds meanwhile is kept.
 */
export async function settleRinks(core: Core, nowMs = Date.now()) {
  const sql = core.storage.sql;
  const kv = core.storage.kv;
  const serverId = core.league?.guildId;
  if (!core.rinks || !serverId || !tableReady(sql)) return;
  const on = wanted(core);
  const rows = links(sql);
  const still = (key: Key) =>
    rows.some(
      (row) =>
        same(key, { company: row.company, teamId: row.rink_team_id }) &&
        live(on, row),
    );
  let failed = false;
  const tell = async (
    action: "registerTeam" | "unregisterTeam",
    key: Key,
  ): Promise<boolean> => {
    const feed = rinkFeed(core, key.company);
    // A company no pack lists has no feed to tell.
    if (!feed) return true;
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
  const forgotten: Key[] = [];
  for (const key of kv.get<Key[]>(FORGET) ?? [])
    if (still(key) || (await tell("unregisterTeam", key))) forgotten.push(key);
  settled(core, FORGET, forgotten);
  const answered: Asked[] = [];
  for (const item of kv.get<Asked[]>(ASKED) ?? []) {
    if (still(item)) answered.push(item);
    else if (on && nowMs / 1000 - item.at < ASKED_SECONDS) continue;
    else if (await tell("unregisterTeam", item)) answered.push(item);
  }
  settled(core, ASKED, answered, (a, b) => same(a, b) && a.at === b.at);
  const stamp = Math.floor(nowMs / 1000);
  for (const row of rows) {
    const key = { company: row.company, teamId: row.rink_team_id };
    if (live(on, row) && row.told_at === null) {
      if (await tell("registerTeam", key))
        sql.exec(
          "UPDATE team_rink_teams SET told_at = ? WHERE team_id = ? AND company = ? AND rink_team_id = ?",
          stamp,
          row.team_id,
          row.company,
          row.rink_team_id,
        );
    } else if (!live(on, row) && row.told_at !== null) {
      if (await tell("unregisterTeam", key))
        sql.exec(
          "UPDATE team_rink_teams SET told_at = NULL WHERE team_id = ? AND company = ? AND rink_team_id = ?",
          row.team_id,
          row.company,
          row.rink_team_id,
        );
    }
  }
  // Look-ups nobody confirmed are good for a day, then gone.
  for (const [key, kept] of kv.list<Lookup>({ prefix: "rink-lookup:" }))
    if (nowMs / 1000 - kept.at > LOOKUP_SECONDS) kv.delete(key);
  if (failed) kv.put(RETRY, nowMs + RETRY_MS);
  else kv.delete(RETRY);
}

/**
 * The read and the apply: settles the feed, reads the stored events of every linked team and matches them to the
 * games. Runs at most every ten minutes unless `force`. While schedules do not work for the server (Teams off or
 * broken, paused) or for a team (archived), it only settles.
 */
export async function syncRinks(core: Core, nowMs = Date.now(), force = false) {
  await settleRinks(core, nowMs);
  const sql = core.storage.sql;
  const kv = core.storage.kv;
  if (!core.rinks || !tableReady(sql)) return;
  kv.put(CHECKED, nowMs);
  const on = wanted(core);
  const rows = links(sql).filter((row) => live(on, row));
  if (!rows.length) return;
  // A question nobody answered is answered when its time comes, whether or not the feed is read now.
  core.storage.transactionSync(() =>
    settleDueReviews(sql, Math.floor(nowMs / 1000)),
  );
  if (!force && nowMs - (kv.get<number>(SYNCED) ?? 0) < SYNC_MS) return;
  // A read that fails is tried again in ten minutes.
  kv.put(NEXT, nowMs + SYNC_MS);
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
  let next = Number.POSITIVE_INFINITY;
  for (const company of new Set(rows.map((row) => row.company))) {
    const status = await rinkFeed(core, company)?.gamesStatus({ company });
    fetched[company] = status?.fetchedAt != null;
    // The feed changes hourly: the next look is an hour after its last fetch, and in ten minutes when that is overdue.
    next = Math.min(
      next,
      status?.fetchedAt != null
        ? Math.max(status.fetchedAt + FEED_MS, nowMs + SYNC_MS)
        : nowMs + SYNC_MS,
    );
  }
  const byPack = new Map<Pack, typeof teams>();
  for (const team of teams) {
    const pack = packOfCompany(team.company);
    if (pack) byPack.set(pack, [...(byPack.get(pack) ?? []), team]);
  }
  const events: RinkEvent[] = [];
  for (const [pack, own] of byPack)
    events.push(
      ...(await core.rinks.feed(pack.id as PackId).rinkEvents({
        teams: own,
        from: now - READ_BACK,
        to: now + READ_AHEAD,
      })),
    );
  core.storage.transactionSync(() => {
    applyRinkEvents(sql, { now, zone: DEFAULT_TIMEZONE, events, fetched });
    applyRinkGames(sql, now);
  });
  kv.put(SYNCED, nowMs);
  kv.put(NEXT, next);
}

/**
 * Epoch ms at which the alarm must run for the rink schedules: now while the feed has to be told (also while the
 * module is off or the server paused, which is when the Workshop asks for it itself), the end of the hour a single
 * match is kept, and an hour after the feed's last fetch while a link is in use. It reads what the last settle
 * stored, as the alarm's wake has no environment.
 */
export function rinkWake(core: Pick<Core, "storage">): number[] {
  const sql = core.storage.sql;
  if (!tableReady(sql)) return [];
  const kv = core.storage.kv;
  // Nothing can be told to the feed without the server's id.
  if (!kv.get("guild-id")) return [];
  const on = wanted(core);
  const rows = links(sql);
  const wake: number[] = [];
  const now = Date.now();
  const retry = kv.get<number>(RETRY) ?? now;
  if (
    (kv.get<Key[]>(FORGET) ?? []).length ||
    rows.some((row) => (row.told_at === null) === live(on, row))
  )
    wake.push(retry);
  for (const item of kv.get<Asked[]>(ASKED) ?? [])
    wake.push(on ? (item.at + ASKED_SECONDS) * 1000 : retry);
  if (rows.some((row) => live(on, row))) {
    wake.push(kv.get<number>(NEXT) ?? (kv.get<number>(CHECKED) ?? 0) + SYNC_MS);
    // The moment an unanswered question about a game is answered by itself.
    const next = sql
      .exec<{ starts_at: number; field: string; detail: string }>(
        `SELECT g.starts_at, r.field, r.detail FROM league_review r JOIN games g ON g.id = r.game_id
         WHERE r.kind = 'edited' AND r.decision IS NULL AND r.field IN ('time','rink','locker_room')
           AND json_extract(r.detail, '$.source') IS NOT NULL AND g.status IN ('scheduled','postponed')
           AND g.archived_at IS NULL AND g.starts_at > ?
           AND EXISTS (SELECT 1 FROM team_rink_teams t WHERE t.team_id = g.team_id)`,
        Math.floor(now / 1000),
      )
      .toArray()
      .map((row) =>
        answerAt(row.starts_at, row.field, JSON.parse(row.detail).key),
      )
      .filter((at) => at * 1000 > now)
      .sort((x, y) => x - y)[0];
    if (next != null) wake.push(next * 1000);
  }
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
    teamId,
    companies: serverCompanies(core),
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
    candidates: keptLookups(core, teamId, now),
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
