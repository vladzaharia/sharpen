import { jobKey } from "./evidence";
import { dropMarks, filmFolder } from "./forgotten";
import { hurryAgain, madeOf, readAgainTarget } from "./record/making";
import { replayPartLimit } from "./replay-format";
import { archivePrefix, historyPrefix } from "./replays";
import { keyOf, uploadPath } from "./resources";
import { evidenceFiles, evidencePrefix, evidenceTarget } from "./run-evidence";
import type { ScrimmageReport } from "./scrimmage-types";
import { recordOnly, unpublishedFilm, withdrawnFilm } from "./storage";

type Sql = Pick<SqlStorage, "exec">;
/** How long a reading without plays is kept. */
export const recordKept = 30 * 86400;
const ended = `${recordOnly("hone_jobs")} AND state NOT IN ('reserved','running','uncertain')`;
type Bucket = Pick<R2Bucket, "list" | "delete">;
const pageSize = 500;
// A full Pano can have a movie and map per part plus indices, sightings, puck paths, highlights, stills and evidence.
// Its record has a file of places, of movement, of the puck and of skeletons for each of 240 minutes, five more parts and
// a head. For a day after a film was read again a second reading lies beside it: maps, their index and a record.
const reading = replayPartLimit + 1 + 4 * 240 + 6;
const maxPages = Math.ceil(
  (replayPartLimit + 6 + evidenceFiles + 2 * reading) / pageSize,
);
type Removal = {
  id: number;
  team_id: string;
  kind: "own" | "scout" | "history";
  target: string;
  attempts: number;
};

export function replayCleanupWake(sql: Sql) {
  // This is a Workshop wake even when the Teams module is off or failed
  // before installing the outbox.
  if (
    !sql
      .exec(
        "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='hone_replay_cleanup'",
      )
      .toArray().length
  )
    return;
  return (
    sql
      .exec<{ next: number | null }>(
        `SELECT min(next) next FROM (
          SELECT min(next_attempt) next FROM hone_replay_cleanup
          UNION ALL SELECT (min(created)+?)*1000 FROM hone_jobs WHERE ${ended})`,
        recordKept,
      )
      .one().next ?? undefined
  );
}

/** A repeated withdrawal can expedite only its own previous attempts. */
export function retryWithdrawal(sql: Sql, team: string, id: unknown) {
  if (!jobKey(id)) return;
  sql.exec(
    `UPDATE hone_replay_cleanup SET next_attempt=0 WHERE team_id=?1 AND kind<>'history' AND leased=0
    AND target IN (SELECT id FROM hone_jobs j WHERE team_id=?1 AND ${withdrawnFilm("j")}
      AND (id=?2 OR (state='withdrawn' AND fixture=(
        SELECT fixture FROM hone_jobs WHERE team_id=?1 AND id=?2 AND state='withdrawn'
      ))))`,
    team,
    id,
  );
}

// Never take an R2 prefix from a request or a report. Reconstruct it using
// the Workshop's server id, the deleted row's team and its canonical identity.
function scope(sql: Sql, guild: string, item: Removal) {
  const { team_id: team, kind, target } = item;
  if (kind === "history") {
    const old = JSON.parse(target) as ScrimmageReport;
    const prefix = historyPrefix(guild, team, old);
    return {
      prefixes: [prefix],
      film: filmFolder(prefix),
      retained: () => {
        const current = sql
          .exec<{ report: string }>(
            "SELECT report FROM hone_scrimmages WHERE team_id=? AND local_date=?",
            team,
            old.date,
          )
          .toArray()[0];
        if (!current) return false;
        const report = JSON.parse(current.report) as ScrimmageReport;
        return (
          !!report.video?.follow &&
          !!report.video.rink &&
          historyPrefix(guild, team, report) === prefix
        );
      },
    };
  }
  if (target.endsWith(":held")) {
    const id = target.slice(0, -":held".length);
    if (!jobKey(id)) return;
    return {
      keys: [uploadPath(guild, team, id, true)],
      prefixes: [],
      retained: () =>
        !!sql
          .exec(
            "SELECT 1 FROM hone_uploads WHERE id=? AND held IN ('waiting','yes')",
            id,
          )
          .toArray().length,
    };
  }
  const again = readAgainTarget(target);
  if (again) {
    // The files of a reading that does not stand: its folder, or in the film's own only what was read from the picture.
    const { film, made } = again;
    const folder = `replays/${keyOf(guild, team)}/${film}/`;
    if (made)
      return {
        prefixes: [`${folder}${made}/`],
        retained: () => madeOf(sql, team, film) === made,
      };
    return {
      keys: [
        `${folder}sightings.json`,
        ...Array.from(
          { length: replayPartLimit },
          (_, n) => `${folder}${n}.json`,
        ),
      ],
      prefixes: [`${folder}record/`],
      // A film that is gone, or came back, is not this one's to touch.
      retained: () => madeOf(sql, team, film) === undefined,
    };
  }
  if (target.endsWith(evidenceTarget)) {
    const job = target.slice(0, -evidenceTarget.length);
    if (!jobKey(job)) return;
    return {
      prefixes: [evidencePrefix(guild, team, job, kind === "own")],
      retained: () =>
        !!sql
          .exec(
            "SELECT 1 FROM hone_runs WHERE job=? AND evidence='stored'",
            job,
          )
          .toArray().length,
    };
  }
  // One clip, cut only for a player who asked to be forgotten.
  const [job, source, ...rest] = target.split("/");
  if (source !== undefined) {
    if (!jobKey(job) || !jobKey(source) || rest.length) return;
    return {
      prefixes: [`clips/${keyOf(guild, team)}/${job}/${source}.`],
      retained: () =>
        !!sql
          .exec(
            "SELECT 1 FROM hone_clips WHERE job=? AND source=?",
            job,
            source,
          )
          .toArray().length,
    };
  }
  if (!jobKey(target)) return;
  const root = `${keyOf(guild, team)}/${target}/`;
  // The scouting replay is nested in the job's clip directory. Team film
  // has a separate, permanent archive even when no clips were published.
  const prefixes = [`clips/${root}`, `candidates/${root}`];
  if (kind === "own")
    prefixes.unshift(archivePrefix(guild, team, target, true));
  return {
    prefixes,
    film: `game-${target}`,
    retained: () =>
      !!sql
        .exec(
          `SELECT 1 FROM hone_jobs j WHERE team_id=? AND id=? AND NOT ${withdrawnFilm("j")} AND NOT ${unpublishedFilm("j")}`,
          team,
          target,
        )
        .toArray().length,
  };
}

async function remove(sql: Sql, bucket: Bucket, guild: string, item: Removal) {
  const target = scope(sql, guild, item);
  if (!target || target.retained()) return;
  // Nobody may ask again for a run that was reading it.
  if (target.film) hurryAgain(sql, item.team_id, target.film);
  // One call takes 1,000 keys.
  for (let at = 0; at < (target.keys?.length ?? 0); at += 1000) {
    if (target.retained()) return;
    await bucket.delete(target.keys?.slice(at, at + 1000) ?? []);
  }
  for (const prefix of target.prefixes) {
    // Always restart at the first remaining key. A cursor into a changing
    // directory could skip a partially deleted page after an interrupted RPC.
    let previous: string | undefined;
    for (let page = 0; ; page++) {
      const { objects, truncated } = await bucket.list({
        prefix,
        limit: pageSize,
      });
      if (!objects.length && truncated === false) break;
      const first = objects[0]?.key;
      if (
        !first ||
        first === previous ||
        objects.some((o) => !o.key.startsWith(prefix))
      )
        throw new Error("Incomplete film cleanup");
      // Short pages are valid. Yield bounded work without exponential delay
      // while the first remaining key continues to change.
      if (page >= maxPages) return "more";
      previous = first;
      // A date can be restored or another alarm can reclaim the lease while
      // R2 is listing the old recording. Never act on a stale list.
      if (
        !sql
          .exec(
            "SELECT 1 FROM hone_replay_cleanup WHERE id=? AND attempts=? AND leased=1",
            item.id,
            item.attempts,
          )
          .toArray().length ||
        target.retained()
      )
        return;
      await bucket.delete(objects.map((o) => o.key));
    }
  }
  // The film can be back since the last list. Then its marks stay with it, as a game's do.
  if (target.film && !target.retained())
    dropMarks(sql, item.team_id, target.film);
}

/** Acknowledge only after listing every directory empty. A crash during R2
 * leaves a bounded lease, and a lost delete reply is safe to repeat. */
export async function drainReplayCleanup(
  storage: Pick<DurableObjectStorage, "sql">,
  bucket: Bucket,
  guild: string | null,
) {
  const sql = storage.sql;
  if (!guild || (replayCleanupWake(sql) ?? Infinity) > Date.now()) return;
  // The row's own trigger notes its files to be removed.
  sql.exec(
    `DELETE FROM hone_jobs WHERE ${ended} AND created<=?`,
    Math.floor(Date.now() / 1000) - recordKept,
  );
  for (let n = 0; n < 2; n++) {
    const now = Date.now();
    const item = sql
      .exec<Removal>(
        `UPDATE hone_replay_cleanup
      SET next_attempt=?1,attempts=attempts+1,leased=1 WHERE id=(
        SELECT id FROM hone_replay_cleanup WHERE next_attempt<=?2
        ORDER BY next_attempt,id LIMIT 1)
      RETURNING id,team_id,kind,target,attempts`,
        now + 60_000,
        now,
      )
      .toArray()[0];
    if (!item) return;
    let wait: number | undefined;
    try {
      if ((await remove(sql, bucket, guild, item)) === "more") wait = 100;
    } catch {
      wait = Math.min(3_600_000, 1000 * 2 ** Math.min(item.attempts, 12));
    }
    if (wait === undefined)
      sql.exec(
        "DELETE FROM hone_replay_cleanup WHERE id=? AND attempts=? AND leased=1",
        item.id,
        item.attempts,
      );
    else
      sql.exec(
        "UPDATE hone_replay_cleanup SET next_attempt=?,leased=0 WHERE id=? AND attempts=? AND leased=1",
        Date.now() + wait,
        item.id,
        item.attempts,
      );
  }
}
