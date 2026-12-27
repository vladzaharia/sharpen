/** Orders each finished game's film by itself: one game at a time, the oldest
 * first. `admitGame` decides and writes; this only picks and delivers. */
import type { Core } from "../../core/module";
import { admitGame, FILM_DELAY, FILM_RETRY } from "./admission";
import { rinkFilmMinutes } from "./budget-pricing";
import { nameFilms, sheetNews } from "./film-names";
import {
  askAgain,
  keptUntil,
  recordedBy,
  type Span,
  unbought,
} from "./film-standing";
import { lifecycle, runner } from "./jobs";
import { signInHold } from "./sign-in-hold";

type Sql = Pick<SqlStorage, "exec">;

/** The shortest time between two passes over games that are already due. */
const PASS = 10 * 60;

/** A server being upgraded has no film columns until the team's steps have run. */
const ready = (sql: Sql) =>
  sql
    .exec("SELECT 1 FROM pragma_table_info('team_hone') WHERE name='film_auto'")
    .toArray().length > 0;

/** Games that may still be ordered, and the earliest time each one may. */
const open = (sql: Sql, now: number, held?: Span) =>
  sql
    .exec<{ teamId: string; gameId: string; due: number; kept: number }>(
      `SELECT g.team_id teamId,g.id gameId,${keptUntil("g", held)} kept,
       max(g.ends_at+?1,${recordedBy("g")},${askAgain("g")},
         coalesce(CASE WHEN a.reason IS NOT NULL THEN a.at+?2 END,0)) due
       FROM games g JOIN team_hone h ON h.team_id=g.team_id
       JOIN teams t ON t.id=g.team_id AND t.archived_at IS NULL
       LEFT JOIN hone_film_auto a ON a.team_id=g.team_id AND a.game_id=g.id
       LEFT JOIN hone_jobs j ON j.id=a.job
       WHERE h.plus_granted=1 AND h.plus_enabled=1 AND coalesce(h.enabled,1)<>0
       AND NOT EXISTS(SELECT 1 FROM server_hone WHERE id=1 AND enabled=0)
       AND h.film_auto=1 AND g.archived_at IS NULL
       AND g.status IN ('scheduled','final') AND g.kind IN ('game','playoff','scrimmage')
       AND g.ends_at>h.film_from AND ${keptUntil("g", held)}>=?3
       AND NOT (coalesce(a.reason,'')='long' AND g.ends_at-g.starts_at>?4)
       AND (a.job IS NULL OR (${unbought("j")} AND a.attempts<3))
       AND NOT EXISTS(SELECT 1 FROM hone_jobs o WHERE o.team_id=g.team_id AND o.game_id=g.id
         AND o.request->>'$.goalieCamera' IS NULL
         AND NOT (${unbought("o")} AND (o.state='cancelled' OR o.owner='auto')))
       ORDER BY g.ends_at,g.id`,
      FILM_DELAY,
      FILM_RETRY,
      now,
      rinkFilmMinutes * 60,
    )
    .toArray()
    .filter((g) => g.due <= g.kept);

/** The next pass, in milliseconds. `ran` is when the last one was. */
export function autoFilmWake(
  sql: Sql,
  now: number,
  ran = 0,
  held?: Span,
): number[] {
  if (!ready(sql)) return [];
  // News that failed to name its films waits like any other pass.
  const news = sheetNews(sql) ? [Math.max(now, ran + PASS) * 1000] : [];
  const due = open(sql, now, held).map((g) => g.due);
  if (!due.length) return news;
  const next = Math.min(...due);
  return [...news, (next > now ? next : Math.max(now, ran + PASS)) * 1000];
}

export async function runAutoFilm(core: Core, now: number) {
  const guildId = core.league?.guildId;
  const { env, storage } = core;
  // First, so that a wake never asks again at once.
  storage.kv.put("film-ran", now);
  if (!guildId || !env || !ready(storage.sql)) return;
  nameFilms(storage, now);
  // A grant made outside the team's own switch starts from its first pass.
  storage.sql.exec(
    "UPDATE team_hone SET film_from=? WHERE film_from=0 AND plus_granted=1 AND plus_enabled=1",
    now,
  );
  // No runner began this within its 30 minutes, and none holds a reserved job.
  // The same rule as a late claim cancels it and releases its credits.
  for (const ticket of storage.sql
    .exec<{ teamId: string; id: string }>(
      "SELECT team_id teamId,id FROM hone_jobs WHERE state='reserved' AND owner='auto' AND created<?",
      now - 1800,
    )
    .toArray())
    storage.transactionSync(() =>
      lifecycle(
        storage.sql,
        { guildId, ...ticket },
        env,
        now,
        true,
        { action: "begin" },
        storage,
      ),
    );
  // While sign-in is held nothing is ordered: no credits and no tries are used.
  // The hold is noted, so that no wait for film runs out meanwhile.
  let held = storage.kv.get<Span>("film-hold");
  if (!open(storage.sql, now, held).some((g) => g.due <= now)) return;
  const hold = await signInHold(env);
  if (hold) {
    held = {
      from: Math.floor(hold.from / 1000),
      until: Math.ceil(hold.until / 1000),
    };
    storage.kv.put("film-hold", held);
    if (hold.until > Date.now()) return;
  }
  // Nothing is awaited from this check to the order, so two passes cannot both order.
  if (
    storage.sql
      .exec(
        `SELECT 1 FROM hone_film_auto a JOIN hone_jobs j ON j.id=a.job
         WHERE j.state='reserved' LIMIT 1`,
      )
      .toArray().length
  )
    return;
  // One game that fails must not hold back the rest; the step still backs off.
  let failure: unknown;
  for (const { teamId, gameId, due } of open(storage.sql, now, held)) {
    if (due > now) continue;
    let order: ReturnType<typeof admitGame>;
    try {
      order = admitGame(storage, env, { guildId, teamId, gameId }, now);
    } catch (error) {
      failure ??= error;
      continue;
    }
    if (!order?.dispatch) continue;
    // The pass ends at its one order, also when the start is lost:
    // deliverReserved delivers it again.
    const ticket = { guildId, teamId, id: order.dispatch.id };
    await runner(env, ticket).start(ticket);
    break;
  }
  if (failure) throw failure;
}
