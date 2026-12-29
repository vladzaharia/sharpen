/** Scouts each team's next opponent by itself: orders one game of theirs, and
 * once its record is home keeps figures of the whole team and removes the
 * record. `auto-scout.ts` chooses; this acts. */
import { Temporal } from "@js-temporal/polyfill";
import type { Core } from "../../core/module";
import { effectiveScope } from "../league/jobs";
import type { FeedResponse } from "../league/provider";
import { orderRecord } from "./admission";
import { autoFilmWake } from "./auto-film";
import {
  bought,
  chooseScout,
  nextOpponents,
  type ScoutSpent,
  scoutAhead,
  scoutMonth,
  scoutReadingMicros,
} from "./auto-scout";
import { rinkFilmMinutes } from "./budget-pricing";
import { runner } from "./jobs";
import { ownGames } from "./record/figures";
import { type Figure, scout } from "./record/scout";
import { clearRecord } from "./record/store";
import { archivePrefix } from "./replays";
import { ScoutError, type ScoutGame, scoutSchedule } from "./scout";
import {
  type ScoutSheet,
  scoutSheetNumbers,
  scoutSheetRequest,
  sheetAskKey,
} from "./scout-sheet";
import { scoutSide } from "./scout-side";
import { takeScoutRecord } from "./scout-take";
import { scoutOptions } from "./scout-teams";
import { TOLD, tellScout } from "./scout-tell";
import { signInHold } from "./sign-in-hold";

type Sql = Pick<SqlStorage, "exec">;

const minute = 60;
/** The shortest time between two orders, and before a failed step is tried again. */
const PASS = 10 * minute;
const LATER = 6 * 3600;
/** How long a finished record waits for the league's sheet. */
export const sheetWait = 48 * 3600;
/** How long one question to the league may go unanswered. */
const unanswered = 15 * minute;
/** Our own newest games that stand beside theirs. */
const ownCount = 3;

const ready = (sql: Sql) =>
  sql
    .exec("SELECT 1 FROM sqlite_schema WHERE name='hone_scout_reads'")
    .toArray().length > 0;

const teams = (sql: Sql) =>
  sql
    .exec<{ teamId: string }>(
      `SELECT h.team_id teamId FROM team_hone h
       JOIN teams t ON t.id=h.team_id AND t.archived_at IS NULL
       WHERE h.plus_granted=1 AND h.plus_enabled=1 AND coalesce(h.enabled,1)<>0 AND h.film_auto=1
       AND NOT EXISTS(SELECT 1 FROM server_hone WHERE id=1 AND enabled=0) ORDER BY h.team_id`,
    )
    .toArray()
    .map((r) => r.teamId);

/** What `rows` keeps of a reading that told something. */
export type Kept = { theirs: Figure[]; ours?: Figure[] };

type Read = {
  job: string;
  teamId: string;
  opponent: string;
  game: string;
  asked: number;
  state: string | null;
  updated: number | null;
  settled: number;
};

/** Readings whose record is not yet read and removed. */
const open = (sql: Sql) =>
  sql
    .exec<Read>(
      `SELECT r.job,r.team_id teamId,r.opponent,r.game,r.asked,j.state,j.updated,
       (r.rows IS NOT NULL OR r.reason IS NOT NULL) settled
       FROM hone_scout_reads r LEFT JOIN hone_jobs j ON j.id=r.job WHERE r.cleared=0 ORDER BY r.at,r.job`,
    )
    .toArray();

const underWay = (state: string | null) =>
  state === "reserved" || state === "running" || state === "uncertain";

const sheetKey = (job: string) => `hone-scout:numbers:${job}`;
type Asked = { job: string; provider: string; gameRef: string }[];

/** A reading that is over waits for no page: its job leaves every mark. */
function unmark(kv: SyncKvStorage, job: string) {
  for (const [key, asked] of [...kv.list<Asked>({ prefix: sheetAskKey("") })]) {
    const rest = asked.filter((a) => a.job !== job);
    if (!rest.length) kv.delete(key);
    else if (rest.length < asked.length) kv.put(key, rest);
  }
}

function note(
  sql: Sql,
  teamId: string,
  opponent: string,
  reason: string | null,
  next: number,
) {
  sql.exec(
    `INSERT INTO hone_scout_teams(team_id,opponent,reason,next) VALUES(?,?,?,?)
     ON CONFLICT(team_id,opponent) DO UPDATE SET reason=excluded.reason,next=excluded.next`,
    teamId,
    opponent,
    reason,
    next,
  );
}

const read = (sql: Sql, teamId: string, opponent: string) =>
  bought(
    sql
      .exec<{ reason: string | null }>(
        "SELECT reason FROM hone_scout_reads WHERE team_id=? AND opponent=?",
        teamId,
        opponent,
      )
      .toArray(),
  );

const tried = (sql: Sql, teamId: string, key: string) =>
  sql
    .exec(
      "SELECT 1 FROM hone_scout_reads WHERE team_id=? AND json_extract(game,'$.key')=?",
      teamId,
      key,
    )
    .toArray().length > 0;

/** When the next pass has something to do, in milliseconds. */
export function autoScoutWake(
  storage: DurableObjectStorage,
  now: number,
): number[] {
  const { sql, kv } = storage;
  if (!ready(sql)) return [];
  const due: number[] = [];
  const ran = kv.get<number>("scout-ran") ?? 0;
  for (const row of open(sql)) {
    // The end of a job schedules by itself.
    if (underWay(row.state)) continue;
    if (row.state !== "complete" || row.settled || kv.get(sheetKey(row.job)))
      due.push(Math.max(now, ran + minute));
    else
      due.push(
        Math.max(now, row.asked ? row.asked + unanswered : ran + minute),
      );
  }
  for (const teamId of teams(sql)) {
    const next = nextOpponents(sql, teamId, now);
    const unread = next.filter((n) => !read(sql, teamId, n.opponent));
    if (!next[0]) {
      const later = sql
        .exec<{ at: number | null }>(
          `SELECT min(starts_at) at FROM games WHERE team_id=? AND archived_at IS NULL
           AND status='scheduled' AND kind IN ('game','playoff') AND starts_at>?`,
          teamId,
          now + scoutAhead,
        )
        .one().at;
      if (later) due.push(later - scoutAhead);
    } else if (!unread.length)
      due.push(Math.min(...next.map((n) => n.startsAt)));
    for (const { opponent } of unread) {
      const [kept] = sql
        .exec<{ next: number }>(
          "SELECT next FROM hone_scout_teams WHERE team_id=? AND opponent=?",
          teamId,
          opponent,
        )
        .toArray();
      due.push(Math.max(now, ran + minute, kept?.next ?? 0));
    }
  }
  return due.length ? [Math.min(...due) * 1000] : [];
}

export async function runAutoScout(core: Core, now: number) {
  const guildId = core.league?.guildId;
  const { env, storage } = core;
  storage.kv.put("scout-ran", now);
  if (!guildId || !env || !ready(storage.sql)) return;
  let failure: unknown;
  // One reading that fails must not hold back the rest; the step still backs off.
  for (const row of open(storage.sql))
    if (!underWay(row.state))
      try {
        await finish(core, guildId, row, now);
      } catch (error) {
        failure ??= error;
      }
  for (const teamId of teams(storage.sql))
    try {
      if (await order(core, guildId, teamId, now)) break;
    } catch (error) {
      failure ??= error;
    }
  if (failure) throw failure;
}

/** Figures or a reason, and then no record. Each half can be done again. */
async function finish(core: Core, guildId: string, row: Read, now: number) {
  const { env, storage } = core;
  const { sql, kv } = storage;
  if (!env) return;
  const prefix = archivePrefix(guildId, row.teamId, row.job, false);
  /** Whether this was the run that settled it. */
  const settle = (reason: string | null, rows: Kept | null = null) => {
    const { rowsWritten } = sql.exec(
      "UPDATE hone_scout_reads SET reason=?,rows=?,read_at=? WHERE job=? AND rows IS NULL AND reason IS NULL",
      reason,
      rows && JSON.stringify(rows),
      now,
      row.job,
    );
    unmark(kv, row.job);
    console.log(
      JSON.stringify({
        event: "hone_scout",
        job: row.job,
        outcome: reason ?? "figures",
      }),
    );
    return rowsWritten > 0;
  };
  if (!row.settled) {
    if (row.state !== "complete")
      settle(row.state === null ? "record" : row.state);
    else if (!teams(sql).includes(row.teamId)) settle("off");
    else {
      const numbers = kv.get<ScoutSheet>(sheetKey(row.job));
      if (!numbers) {
        if (now - (row.updated ?? now) < sheetWait) {
          if (now - row.asked >= unanswered)
            await ask(core, guildId, row, now, settle);
          return;
        }
        settle("no_sheet");
      } else {
        const record = await takeScoutRecord(env.HONE_FILM, prefix);
        if (!record) settle("record");
        else {
          const game = JSON.parse(row.game) as ScoutGame;
          const home = game.home === row.opponent;
          const side = scoutSide(
            record.numbers,
            record.sides,
            numbers[home ? "home" : "away"],
            numbers[home ? "away" : "home"],
          );
          if (side) {
            const ours = scout(
              await ownGames(
                sql,
                env.HONE_FILM,
                {
                  guildId,
                  teamId: row.teamId,
                  admin: false,
                  review: false,
                  staff: true,
                  now,
                },
                ownCount,
              ),
              true,
            );
            const theirs = scout([{ ...record, side }]);
            const first = settle(null, {
              theirs,
              ...(ours.length && { ours }),
            });
            if (first && theirs.length >= TOLD) tellScout(core, row, now);
          } else settle("side");
        }
      }
    }
  }
  kv.delete(sheetKey(row.job));
  // The record names single opponents by number: it goes as soon as it is read.
  await clearRecord(env.HONE_FILM, prefix);
  sql.exec("UPDATE hone_scout_reads SET cleared=1 WHERE job=?", row.job);
}

async function ask(
  core: Core,
  guildId: string,
  row: Read,
  now: number,
  settle: (reason: string) => void,
) {
  const { storage, league, env } = core;
  if (!league || !env) return;
  storage.sql.exec(
    "UPDATE hone_scout_reads SET asked=? WHERE job=?",
    now,
    row.job,
  );
  const game = JSON.parse(row.game) as ScoutGame;
  const link = scoutOptions(storage.sql, row.teamId, env).get(
    row.opponent,
  )?.link;
  const gameRef = (JSON.parse(game.key) as string[])[3];
  const scope = effectiveScope(core, league.fetch);
  const request =
    link && gameRef
      ? await scoutSheetRequest(link, gameRef, { scope, guildId })
      : null;
  // Without the sheet nobody can tell the sides: it is over at once.
  if (!link || !gameRef || !request) {
    settle("no_sheet");
    await clearRecord(
      env.HONE_FILM,
      archivePrefix(guildId, row.teamId, row.job, false),
    );
    storage.sql.exec(
      "UPDATE hone_scout_reads SET cleared=1 WHERE job=?",
      row.job,
    );
    return;
  }
  const key = sheetAskKey(request.key);
  const asked = (storage.kv.get<Asked>(key) ?? []).filter(
    (a) => a.job !== row.job,
  );
  storage.kv.put(key, [
    ...asked,
    { job: row.job, provider: link.provider, gameRef },
  ]);
  await league
    .feed(link.provider)
    .request(
      guildId,
      `hone-scout-sheet:${row.job}`,
      { ...request, cls: 3 },
      scope,
    );
}

/** Takes the numbers from a sheet that was asked for. Names are dropped as it
 * arrives, and nothing else of it is kept. */
export function autoScoutResponse(core: Core, response: FeedResponse) {
  const { kv } = core.storage;
  const key = sheetAskKey(response.key);
  const asked = kv.get<Asked>(key);
  if (!asked) return;
  // A page that is missing or refused for good ends the ask. After any other failure it is asked for again.
  const over =
    response.refused === "disallowed" || [404, 410].includes(response.status);
  if (!over && (response.status !== 200 || response.refused)) return;
  kv.delete(key);
  if (over) return;
  for (const { job, provider, gameRef } of asked) {
    // A settled reading has no more use for them, and nothing would remove them.
    const open = core.storage.sql
      .exec(
        "SELECT 1 FROM hone_scout_reads WHERE job=? AND rows IS NULL AND reason IS NULL",
        job,
      )
      .toArray().length;
    if (!open) continue;
    const numbers = scoutSheetNumbers(provider, gameRef, response);
    if (numbers) kv.put(sheetKey(job), numbers);
  }
}

/** A night's hour in Los Angeles, or too little time to wait for one. */
function mayRun(now: number, ourGame: number, film: number) {
  const { hour } = Temporal.Instant.fromEpochMilliseconds(
    now * 1000,
  ).toZonedDateTimeISO("America/Los_Angeles");
  return (
    hour >= 23 ||
    hour < 7 ||
    ourGame - now <= 48 * 3600 ||
    now - film >= 26 * 86400
  );
}

/** True when an order was made. */
async function order(core: Core, guildId: string, teamId: string, now: number) {
  for (const next of nextOpponents(core.storage.sql, teamId, now))
    if (await orderOne(core, guildId, teamId, next, now)) return true;
  return false;
}

async function orderOne(
  core: Core,
  guildId: string,
  teamId: string,
  next: ReturnType<typeof nextOpponents>[number],
  now: number,
) {
  const { env, storage } = core;
  const { sql, kv } = storage;
  const { opponent } = next;
  if (!env || read(sql, teamId, opponent)) return false;
  const [kept] = sql
    .exec<{ next: number }>(
      "SELECT next FROM hone_scout_teams WHERE team_id=? AND opponent=?",
      teamId,
      opponent,
    )
    .toArray();
  if (kept && kept.next > now) return false;
  const skip = (reason: string, wait = LATER) => {
    note(sql, teamId, opponent, reason, now + wait);
    return false;
  };
  let games: ScoutGame[];
  try {
    const schedule = await scoutSchedule(core, teamId, opponent, 10, now);
    if (schedule.pending) return skip("schedule", minute);
    // A reading takes no longer than a film of our own, however long the games are set.
    games = schedule.games.map((game) => ({
      ...game,
      minutes: Math.min(game.minutes, rinkFilmMinutes),
    }));
  } catch (error) {
    if (!(error instanceof ScoutError)) throw error;
    return skip(error.code);
  }
  const spent = () =>
    sql
      .exec<ScoutSpent>(
        `SELECT opponent,month,micros,minutes,reason,at,json_extract(game,'$.key') key,
         json_extract(game,'$.venue') venue,json_extract(game,'$.surface') surface
         FROM hone_scout_reads WHERE team_id=?`,
        teamId,
      )
      .toArray();
  const choice = chooseScout({
    opponent,
    // Our own film keeps only our side of a game, so it says nothing of theirs.
    films: games.map((game) => ({ game, sources: ["livebarn"] })),
    spent: spent(),
    ownWaiting: autoFilmWake(sql, now, 0, kv.get("film-hold")).some(
      (t) => t <= now * 1000,
    ),
    now,
  });
  if ("skip" in choice)
    return skip(choice.skip, choice.skip === "own_first" ? PASS : LATER);
  if (!("read" in choice)) return false;
  const game = choice.read;
  if (!mayRun(now, next.startsAt, game.startsAt)) return skip("night", PASS);
  const hold = await signInHold(env);
  if (hold && hold.until > Date.now()) return skip("sign_in", PASS);
  const coordinator = env.HONE_COORDINATOR.getByName("installation");
  const claim = JSON.stringify([guildId, teamId, game.key]);
  const month = scoutMonth(now);
  if (
    !(await coordinator.claimScout(
      claim,
      month,
      scoutReadingMicros,
      choice.minutes,
    ))
  )
    return skip("installation");
  // Another pass may have ordered while this one waited, and our game may be off.
  const stands = () =>
    !read(sql, teamId, opponent) &&
    nextOpponents(sql, teamId, now).some(
      (n) => n.gameId === next.gameId && n.startsAt === next.startsAt,
    );
  // Two orders of one game share the claim, and it is the one that was written's.
  const release = async () => {
    if (!tried(sql, teamId, game.key)) await coordinator.releaseScout(claim);
  };
  let dispatch: ReturnType<typeof orderRecord>;
  try {
    if (!stands()) {
      await release();
      return false;
    }
    dispatch = storage.transactionSync(() => {
      const made = orderRecord(storage, env, { guildId, teamId }, game, now);
      if (made)
        sql.exec(
          `INSERT INTO hone_scout_reads(job,team_id,opponent,game,month,micros,minutes,at)
           VALUES(?,?,?,?,?,?,?,?)`,
          made.id,
          teamId,
          opponent,
          JSON.stringify(game),
          month,
          scoutReadingMicros,
          choice.minutes,
          now,
        );
      return made;
    });
  } catch (error) {
    await release();
    throw error;
  }
  if (!dispatch) {
    await release();
    return skip("unavailable");
  }
  note(sql, teamId, opponent, null, now);
  // A start that is lost is delivered again with the other reserved jobs.
  const ticket = { guildId, teamId, id: dispatch.id };
  await runner(env, ticket).start(ticket);
  return true;
}
