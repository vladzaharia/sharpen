// Whether and when a film's bodies are made: the Workshop's side of a job of its own, long after the review. The work is
// the runner's (`runner.ts`). Here is the row, what the job may see, what it costs, and whether its result still holds.

import type { Core } from "../../../core/module";
import { features } from "../../../credits/catalog";
import { creditBalance } from "../../../credits/ledger";
import type { Env } from "../../../env";
import { sha256Hex } from "../../../sha256";
import { lineupSettings } from "../../smartmatch/method";
import {
  bodyCosts,
  budgetMonth,
  freeLostBodies,
  holdBody,
  holdsBody,
  settleBody,
} from "../budget";
import { computeMicrosPerSecond } from "../budget-pricing";
import { iceRink } from "../ice-rinks";
import { filmReady, keyOf } from "../resources";
import { madeIn, madeOf } from "./making";
import { closedIn, filmRevision, hasBodies } from "./numbers";
import { tidyBodies } from "./store";

type Sql = Pick<SqlStorage, "exec">;

/** How long a try may work, in seconds. */
export const bodyLimit = 3 * 3600;
const holdMicros = bodyLimit * computeMicrosPerSecond;
/** What a team's month keeps for bodies, for each review it has. A full game of 75 minutes takes about half as much
 * again, so 20 reviews leave room for 12 of those. */
const gameMicros = 1_000_000;
/** By how the last one ended. A review and a change of the film may end more of them than a failure. */
const maxTries = {
  failed: 3,
  form: 3,
  changed: 6,
  busy: 6,
  uncut: 1,
  room: 6,
} as const;
const day = 86_400;
/** After a try: longer than a write that was given up can still take to land (`lateWait`). */
const again = {
  busy: 900,
  changed: 3600,
  failed: 3600,
  form: 3600,
  uncut: 0,
  room: day,
} as const;
/** A start that was lost is sent again. The runner knows a try it already has. */
const resend = 300;
/** Films whose files go in one alarm. */
const dropped = 5;

/**
 * A film's bodies: whether they are still to be made, and how often that failed. The row goes with the film's numbers.
 * `shut` holds the paths that were closed when they were made; `run` names the try that is under way, or was the last.
 * `stale`: somebody who is left out by now may be in the files. Nothing begins before those are gone (`outdateBodies`).
 */
export function initBodies(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_bodies (
    team_id TEXT NOT NULL, film TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('waiting','running','done','without')),
    tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL,
    shut TEXT NOT NULL DEFAULT '[]', seen TEXT, stale INTEGER NOT NULL DEFAULT 0, run TEXT,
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
      WHERE CASE WHEN json_valid(j.coverage) THEN j.coverage->'$.replay.record' END IS NOT NULL`,
    Math.floor(Date.now() / 1000) + 2 * day,
  );
}

/**
 * The paths to take out of a film's bodies before they are sent: whoever is hidden from it now. Nothing: it has none to
 * send. They are not done, or somebody was hidden since they were made.
 */
export function withheldFrom(sql: Sql, team: string, film: string) {
  const [made] = sql
    .exec<{ shut: string }>(
      "SELECT shut FROM hone_bodies WHERE team_id=? AND film=? AND state='done' AND stale=0",
      team,
      film,
    )
    .toArray();
  const closed = made && closedIn(sql, team, film);
  if (!closed) return;
  const shut = new Set(JSON.parse(made.shut) as number[]);
  return closed.every((path) => shut.has(path)) ? closed : undefined;
}

export type BodyTicket = {
  guildId: string;
  teamId: string;
  film: string;
  run: string;
};
/** What a try works with. `revision` stands for all of it: when it is another at the end, the result is refused. */
export type BodyJob = BodyTicket & {
  /** The film's folder, and the reading of it that stands: its maps and its record are the ones to work with. */
  prefix: string;
  made?: string;
  revision: string;
  /** Paths that are closed: never looked at, never drawn. */
  closed: number[];
  /** The sheet the film was recorded on, by the building's names: its map is kept under them. */
  sheet?: { venue: string; surface: string };
  /** We recorded it there: a place of our own may have it. A film somebody uploaded never leaves the container. */
  recorded?: true;
};
export type BodyUpdate =
  | { action: "check"; revision: string }
  /** The month's room for a container, asked for right before it starts. A place of our own needs none. */
  | { action: "hold"; revision: string }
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

/** The film as its bodies see it: a mark for the other team closes a path here as well, unlike in its record. */
function revisionOf(sql: Sql, team: string, film: string) {
  const revision = filmRevision(sql, team, film);
  return (
    revision &&
    sha256Hex(
      new TextEncoder().encode(
        JSON.stringify([revision, closedIn(sql, team, film)]),
      ),
    )
  );
}

const folderOf = (sql: Sql, guild: string, { team_id, film }: Row) => {
  const made = madeOf(sql, team_id, film);
  return {
    prefix: `replays/${keyOf(guild, team_id)}/${film}/`,
    ...(made && { made }),
  };
};

function sheetOf(sql: Sql, { team_id, film }: Row) {
  const [asked] = sql
    .exec<{ request: string }>(
      "SELECT j.request FROM hone_path_films f JOIN hone_jobs j ON j.id=f.job WHERE f.team_id=? AND f.film=?",
      team_id,
      film,
    )
    .toArray();
  const { recording, feeds } = asked ? JSON.parse(asked.request) : {};
  const sheet = recording && iceRink(recording);
  return (
    sheet && {
      sheet: { venue: sheet.venue, surface: sheet.surface },
      ...(!feeds?.length && { recorded: true as const }),
    }
  );
}

/** While one is under way nothing else begins, so nothing else wakes the server. */
export function bodiesWake(sql: Sql) {
  if (!hasBodies(sql)) return [];
  const { wake } = sql
    .exec<{ wake: number | null }>(
      `SELECT coalesce(min(CASE WHEN state='running' THEN next_at END),min(CASE WHEN state='waiting' AND stale=0 THEN next_at END)) wake
        FROM hone_bodies`,
    )
    .one();
  return wake === null ? [] : [wake * 1000];
}

/**
 * Begins the newest game that is due, one at a time in a server; the coordinator keeps it to one in the installation. A
 * film that may not have bodies now is asked again tomorrow, with a word in the log. That is no try. A team without Hone+
 * has none, also with credits that were granted to it: it was never sent what we say of them.
 */
function begin(core: Core, env: Env, guild: string, now: number) {
  const { sql } = core.storage;
  freeLostBodies(sql, now - 2 * bodyLimit);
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
    ...folderOf(sql, guild, row),
    // A film that went has no revision: the runner finds that out before it does anything.
    revision: revisionOf(sql, row.team_id, row.film) ?? "",
    closed: closedIn(sql, row.team_id, row.film) ?? [],
    ...sheetOf(sql, row),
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
        LEFT JOIN hone_jobs j ON j.id=f.job WHERE b.state='waiting' AND b.stale=0 AND b.next_at<=?
        ORDER BY j.starts_at DESC,b.film`,
      now,
    )
    .toArray()) {
    const next = job(row, crypto.randomUUID());
    const why = !filmReady(env)
      ? "off"
      : !lineupSettings(sql, row.team_id).honePlusEnabled
        ? "plan"
        : !next.revision && "film";
    if (!why) {
      put(row, "running", now + resend, next.run);
      sql.exec(
        "UPDATE hone_bodies SET shut=? WHERE run=?",
        JSON.stringify(next.closed),
        next.run,
      );
      return next;
    }
    console.log(JSON.stringify({ event: "film_bodies_wait", code: why }));
    put(row, "waiting", now + day, row.run);
  }
}

const staleRows = (sql: Sql) =>
  hasBodies(sql)
    ? sql
        .exec<Row & { state: string; next_at: number }>(
          "SELECT team_id,film,run,state,next_at FROM hone_bodies WHERE stale=1 ORDER BY next_at,film",
        )
        .toArray()
    : [];
/** Files somebody may be in who is left out by now are still there: a removal is not proven. */
export const holdsStale = (sql: Sql) => staleRows(sql).length > 0;

export const staleWake = (sql: Sql) =>
  staleRows(sql).map(
    (row) => (row.next_at + (row.state === "running" ? bodyLimit : 0)) * 1000,
  );

/**
 * Also in a server that is paused. What fails is tried again in some minutes. Returns whether more films are due: those go
 * in the next alarm, which is at once.
 */
export async function dropStale(
  { sql }: DurableObjectStorage,
  bucket: R2Bucket,
  guild: string,
) {
  if (!hasBodies(sql)) return false;
  const now = Math.floor(Date.now() / 1000);
  // Its start was lost, and a server that is paused does not send it again: no try works that long.
  sql.exec(
    "UPDATE hone_bodies SET state='waiting' WHERE stale=1 AND state='running' AND next_at<=?",
    now - bodyLimit,
  );
  const due = staleRows(sql).filter(
    (row) => row.state !== "running" && row.next_at <= now,
  );
  for (const row of due.slice(0, dropped)) {
    let left = 0;
    const folder = madeIn(folderOf(sql, guild, row));
    try {
      await tidyBodies(bucket, folder);
    } catch {
      console.error(JSON.stringify({ event: "film_bodies_not_removed" }));
      left = 1;
    }
    // Another reading took the place meanwhile. If its files have to go too, the next alarm removes them.
    if (madeIn(folderOf(sql, guild, row)) !== folder) continue;
    sql.exec(
      "UPDATE hone_bodies SET stale=?,next_at=? WHERE team_id=? AND film=? AND stale=1 AND state<>'running'",
      ...[left, now + (left ? resend : again.changed), row.team_id, row.film],
    );
  }
  return due.length > dropped;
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
 * What the runner asks while it works, and its last word. "check", "hold" and "done" hold only for the try that is under way, on
 * a film that is as it was when the try began; the end is taken from every try, so that its cost is known.
 * An end is answered with whether another try may come.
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
      // False: the film is left without them, also when that is told again.
      if (row?.state !== "running") return row?.state !== "without";
      const { why } = update;
      // Whatever ended it: once its container began, it was paid for.
      // What the program cannot cut stays so, though no container began.
      const counts =
        why === "failed" ||
        why === "form" ||
        why === "uncut" ||
        update.seconds > 0;
      const tries = row.tries + (counts ? 1 : 0);
      const left = tries >= maxTries[why];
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
      return !left;
    }
    // Its answer was lost.
    if (update.action === "done" && row?.state === "done") return true;
    if (
      !active ||
      row?.state !== "running" ||
      !lineupSettings(sql, teamId).honePlusEnabled ||
      revisionOf(sql, teamId, film) !== update.revision
    )
      return false;
    if (update.action === "hold" && !holdsBody(sql, run)) {
      if (!hasRoom(sql, teamId, now)) {
        console.log(
          JSON.stringify({ event: "film_bodies_wait", code: "room" }),
        );
        return false;
      }
      holdBody(sql, { teamId, run, micros: holdMicros }, now);
    }
    if (update.action === "done") {
      settleBody(sql, run, update.seconds * computeMicrosPerSecond);
      sql.exec(
        "UPDATE hone_bodies SET state='done',shut=?,stale=0 WHERE team_id=? AND film=?",
        JSON.stringify(closedIn(sql, teamId, film) ?? []),
        teamId,
        film,
      );
    }
    return true;
  });
}
