// Whether and when a film's bodies are made: the Workshop's side of a job of its own, long after the review. The work is
// the runner's (`runner.ts`). Here is the row, what the job may see, what it costs, and whether its result still holds.

import type { Core } from "../../../core/module";
import { features } from "../../../credits/catalog";
import { creditBalance } from "../../../credits/ledger";
import type { Env } from "../../../env";
import { lineupSettings } from "../../smartmatch/method";
import { bodyCosts, budgetMonth, holdBody, settleBody } from "../budget";
import { computeMicrosPerSecond } from "../budget-pricing";
import { filmReady, keyOf } from "../resources";
import { filmRevision, numbersForMaking } from "./numbers";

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
};
export type BodyUpdate =
  | { action: "check"; revision: string }
  | { action: "done"; revision: string; seconds: number }
  | { action: "end"; why: keyof typeof again; seconds: number };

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
    revision: filmRevision(sql, row.team_id, row.film) ?? "",
    closed: (numbersForMaking(sql, row.team_id, row.film) ?? [])
      .filter((path) => path[1] === null)
      .map((path) => path[0]),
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
      filmRevision(sql, teamId, film) !== update.revision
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
