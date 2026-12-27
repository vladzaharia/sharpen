// Whether and when a film's bodies are made: the Workshop's side of a job of its own, long after the review. The work is
// the runner's (`runner.ts`). Here is the row, what the job may see, what it costs, and whether its result still holds.

import type { Core } from "../../../core/module";
import { features } from "../../../credits/catalog";
import { creditBalance } from "../../../credits/ledger";
import type { Env } from "../../../env";
import { sha256Hex } from "../../../sha256";
import { lineupSettings } from "../../smartmatch/method";
import { bodyCosts, budgetMonth, holdBody, settleBody } from "../budget";
import { computeMicrosPerSecond } from "../budget-pricing";
import type { Mark } from "../forgotten";
import { assignedNumbers } from "../identity";
import { filmReady, keyOf } from "../resources";
import { isGame, ownColor } from "./grant";
import { filmRevision, numbersForMaking, openPaths } from "./numbers";

type Sql = Pick<SqlStorage, "exec">;

/** How long a try may work, in seconds. */
export const bodyLimit = 3 * 3600;
const holdMicros = bodyLimit * computeMicrosPerSecond;
/** What the bodies of one game cost at most, as a rule. A team's month has room for as many as it has reviews. */
const gameMicros = 650_000;
const maxTries = 3;
const day = 86_400;
/** After a try: longer than a write that was given up can still take to land (`lateWait`). */
const again = { busy: 900, changed: 3600, failed: 3600, form: 3600 } as const;
/** A start that was lost is sent again. The runner knows a try it already has. */
const resend = 300;

/**
 * A film's bodies: whether they are still to be made, and how often that failed. The row goes with the film's numbers.
 * `cut` holds the paths still to be cut out of their files; `run` names the try that is under way, or was the last.
 */
export function initBodies(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_bodies (
    team_id TEXT NOT NULL, film TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('waiting','running','done','without')),
    tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL,
    cut TEXT NOT NULL DEFAULT '[]', run TEXT,
    PRIMARY KEY(team_id,film),
    FOREIGN KEY(team_id,film) REFERENCES hone_path_films(team_id,film) ON DELETE CASCADE
  );
  -- Who said yes to their body in a team's films. Asked for every team but the owner's.
  CREATE TABLE IF NOT EXISTS hone_body_yes (
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    at INTEGER NOT NULL, PRIMARY KEY(team_id,person_id)
  )`);
}

/** The games from before the bodies: each with a record and its numbers, from two days after this step. */
export function awaitOldBodies(sql: Sql) {
  if (
    !sql
      .exec(
        "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='hone_path_films'",
      )
      .toArray().length
  )
    return;
  sql.exec(
    `INSERT OR IGNORE INTO hone_bodies(team_id,film,state,next_at)
      SELECT f.team_id,f.film,'waiting',? FROM hone_path_films f JOIN hone_jobs j ON j.id=f.job
      WHERE j.coverage->'$.replay.record' IS NOT NULL`,
    Math.floor(Date.now() / 1000) + 2 * day,
  );
}

/** The owner's teams, as `<server>:<team>` in `HONE_BODY_TEAMS` (space or comma separated). Every other asks each person. */
export const asksNobody = (
  env: { HONE_BODY_TEAMS?: string },
  guild: string,
  team: string,
) => (env.HONE_BODY_TEAMS ?? "").split(/[\s,]+/).includes(`${guild}:${team}`);

export type BodyTicket = {
  guildId: string;
  teamId: string;
  film: string;
  run: string;
};
/** What a try works with. `revision` stands for all of it: when it is another at the end, the result is refused. */
export type BodyJob = BodyTicket & {
  prefix: string;
  revision: string;
  /** Paths that are closed: never looked at, never drawn. */
  closed: number[];
  /** With a value, bodies of these paths alone. */
  only?: number[];
};
export type BodyUpdate =
  | { action: "check"; revision: string }
  | { action: "done"; revision: string; seconds: number }
  | { action: "end"; why: keyof typeof again; seconds: number };

/**
 * Whose body may be made and shown. Closed paths never. Where people are asked, only paths whose every number is one of
 * somebody who said yes, and of nobody who did not: a path nobody read a number on, or whose color is not known, is
 * nobody's yes. Nothing: the film is gone.
 */
export function bodyPaths(
  sql: Sql,
  asks: boolean,
  team: string,
  film: string,
): Pick<BodyJob, "revision" | "closed" | "only"> | undefined {
  const revision = filmRevision(sql, team, film);
  const rows = numbersForMaking(sql, team, film);
  if (!revision || !rows) return;
  const closed = rows.filter((row) => row[1] === null).map((row) => row[0]);
  if (!asks) return { revision, closed };
  // In a game a number is noted without its color: it is one of ours, so in ours alone.
  const game = isGame(sql, film);
  const own = game ? ownColor(sql, film.slice("game-".length)) : 0;
  const yes = new Set(
    sql
      .exec<{ number: number }>(
        `SELECT a.number FROM (${assignedNumbers()} AND 'game-'||n.job=?1 AND j.team_id=?2) a
          WHERE NOT EXISTS (SELECT 1 FROM hone_numbers o WHERE o.job=a.job AND o.number=a.number%100
            AND (o.color=0 OR a.number<100 OR o.color=a.number/100)
            AND o.person_id NOT IN (SELECT person_id FROM hone_body_yes WHERE team_id=?2))`,
        film,
        team,
      )
      .toArray()
      .flatMap(({ number }) =>
        own === undefined ? [] : [game ? (number % 100) + 100 * own : number],
      ),
  );
  const only = openPaths(sql, team, film, (all) =>
    all.flatMap(([, number, color]): Mark[] => {
      if (number === null) return [];
      return color !== null && yes.has(number + 100 * color)
        ? []
        : [{ number, color: color ?? 0 }];
    }),
  ).sort((a, b) => a - b);
  return {
    revision: sha256Hex(
      new TextEncoder().encode(JSON.stringify([revision, only])),
    ),
    closed,
    only,
  };
}

/** Bodies count in the team's compute as a review does. A month has room for one game's as often as for its review. */
function hasRoom(sql: Sql, team: string, now: number) {
  const { included } = creditBalance(sql, { teamId: team, userId: null }, now);
  const { held, spent } = bodyCosts(sql, team, budgetMonth(now));
  const room = Math.floor(included / features.game.credits) * gameMicros;
  return held + spent + holdMicros <= room;
}

type Row = { team_id: string; film: string; run: string | null };

/** While one is under way nothing else begins, so nothing else wakes the server. */
export function bodiesWake(sql: Sql) {
  const { wake } = sql
    .exec<{ wake: number | null }>(
      `SELECT coalesce(min(CASE WHEN state='running' THEN next_at END),min(CASE WHEN state='waiting' THEN next_at END)) wake
        FROM hone_bodies`,
    )
    .one();
  return wake === null ? [] : [wake * 1000];
}

/**
 * Begins the newest game that is due, one at a time in a server; the coordinator keeps it to one in the installation. A
 * film that may not have bodies now is asked again tomorrow. That is no try.
 */
function begin(core: Core, env: Env, guild: string, now: number) {
  const { sql } = core.storage;
  const put = (row: Row, state: string, next: number, run: string | null) =>
    sql.exec(
      "UPDATE hone_bodies SET state=?,next_at=?,run=? WHERE team_id=? AND film=?",
      state,
      next,
      run,
      row.team_id,
      row.film,
    );
  const job = (row: Row, run: string): BodyJob => ({
    guildId: guild,
    teamId: row.team_id,
    film: row.film,
    run,
    prefix: `replays/${keyOf(guild, row.team_id)}/${row.film}/`,
    // A film that went has no revision: the runner finds that out before it does anything.
    ...(bodyPaths(
      sql,
      !asksNobody(env, guild, row.team_id),
      row.team_id,
      row.film,
    ) ?? { revision: "", closed: [] }),
  });
  const [running] = sql
    .exec<Row & { next_at: number }>(
      "SELECT team_id,film,run,next_at FROM hone_bodies WHERE state='running' LIMIT 1",
    )
    .toArray();
  if (running) {
    if (running.next_at > now || !running.run) return;
    put(running, "running", now + resend, running.run);
    return job(running, running.run);
  }
  for (const row of sql
    .exec<Row>(
      `SELECT b.team_id,b.film,b.run FROM hone_bodies b JOIN hone_path_films f USING(team_id,film)
        LEFT JOIN hone_jobs j ON j.id=f.job WHERE b.state='waiting' AND b.next_at<=?
        ORDER BY j.starts_at DESC,b.film`,
      now,
    )
    .toArray()) {
    const next = job(row, crypto.randomUUID());
    if (
      filmReady(env) &&
      lineupSettings(sql, row.team_id).honePlusEnabled &&
      next.revision &&
      next.only?.length !== 0 &&
      hasRoom(sql, row.team_id, now)
    ) {
      holdBody(
        sql,
        { teamId: row.team_id, run: next.run, micros: holdMicros },
        now,
      );
      put(row, "running", now + resend, next.run);
      return next;
    }
    put(row, "waiting", now + day, row.run);
  }
}

export const bodyRunner = (
  env: Pick<Env, "HONE_RUNNERS">,
  t: Pick<BodyTicket, "guildId" | "teamId" | "film">,
) =>
  env.HONE_RUNNERS.getByName(`${keyOf(t.guildId, t.teamId)}:bodies:${t.film}`);

export async function deliverBodies(core: Core) {
  const guild = core.league?.guildId;
  const { env } = core;
  if (!guild || !env) return;
  const job = core.storage.transactionSync(() =>
    begin(core, env, guild, Math.floor(Date.now() / 1000)),
  );
  if (job) await bodyRunner(env, job).startBody(job);
}

/**
 * What the runner asks while it works, and its last word. "check" and "done" hold only for the try that is under way, on
 * a film that is as it was when the try began; the end is taken from every try, so that its cost is known.
 */
export function commitBodies(
  storage: DurableObjectStorage,
  asks: boolean,
  active: boolean,
  { teamId, film, run }: BodyTicket,
  update: BodyUpdate,
  now: number,
): boolean {
  return storage.transactionSync(() => {
    const { sql } = storage;
    const [row] = sql
      .exec<{ state: string; tries: number }>(
        "SELECT state,tries FROM hone_bodies WHERE team_id=? AND film=? AND run=?",
        teamId,
        film,
        run,
      )
      .toArray();
    if (update.action === "end") {
      settleBody(sql, run, update.seconds * computeMicrosPerSecond);
      if (row?.state !== "running") return true;
      const { why } = update;
      const tries = row.tries + (why === "failed" || why === "form" ? 1 : 0);
      const left = tries >= maxTries;
      if (left)
        console.log(JSON.stringify({ event: "film_bodies_left", code: why }));
      sql.exec(
        "UPDATE hone_bodies SET state=?,tries=?,next_at=? WHERE team_id=? AND film=?",
        left ? "without" : "waiting",
        tries,
        now + again[why],
        teamId,
        film,
      );
      return true;
    }
    // Its answer was lost.
    if (update.action === "done" && row?.state === "done") return true;
    if (
      !active ||
      row?.state !== "running" ||
      !lineupSettings(sql, teamId).honePlusEnabled ||
      bodyPaths(sql, asks, teamId, film)?.revision !== update.revision
    )
      return false;
    if (update.action === "done") {
      settleBody(sql, run, update.seconds * computeMicrosPerSecond);
      // Whoever was to be cut out of the files before is not in these.
      sql.exec(
        "UPDATE hone_bodies SET state='done',cut='[]' WHERE team_id=? AND film=?",
        teamId,
        film,
      );
    }
    return true;
  });
}
