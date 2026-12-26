import { sha256Hex } from "../../sha256";
import { refreshHone } from "../hone";
import {
  filmFolder,
  forgottenIn,
  hiddenIn,
  withoutForgotten,
} from "./forgotten";
import { assignedNumbers } from "./identity";
import {
  type Observations,
  observationSource,
  parseObservations,
} from "./observations";
import { mapReader, type Told } from "./record/feet";
import { isGame, ownColor, sidedRows } from "./record/grant";
import { filmOf, numbersOf } from "./record/numbers";
import {
  manifestBytes,
  type ReplayIndex,
  validReplayManifest,
} from "./replay-format";
import {
  highlightBytes,
  type ReplayHighlight,
  validHighlights,
} from "./replay-highlights";
import { type ReplayPlay, validPlays } from "./replay-plays";
import { type ReplayLocation, replayLocation } from "./replays";
import {
  addMotion,
  finishMotion,
  keepOwn,
  MIN_CONNECTED_SECONDS,
  type MotionAccumulator,
  newMotion,
} from "./study-motion";
import { chartCoverage } from "./study-shifts";
import { activeStudy, hasStudies, studyWake } from "./study-store";
import {
  type StudyBucket as Bucket,
  checkAfter,
  checking,
  claimCheck,
  InterruptedRead,
  inventory,
  restartStudy,
  type StudyInventory,
} from "./study-version";

type Sql = Pick<SqlStorage, "exec">;
type Work = {
  id: number;
  source: string;
  team_id: string;
  lease: number;
  cursor: number;
  manifest: string | null;
  attempts: number;
  progress: string | null;
  inventory: string | null;
};
export type StudyPlay = Pick<
  ReplayPlay,
  "title" | "cue" | "rep" | "drill" | "count" | "start" | "end"
> & {
  at: number;
  index: number;
  step: number;
  scene?: { focus: string; read: string; limit: string };
};
export type StudyLessons = {
  plays: StudyPlay[];
  highlights: ReplayHighlight[];
  observations?: Observations & { tag: string };
};
const batch = 8;

/**
 * Whoever a study does not count. In a game also who is left out by now: its map is read again when our color is chosen.
 * Elsewhere they are left out where the study is read. What is counted is stored, so a mark for the other team takes
 * nothing out here: a game keeps only our rows, whichever color that turns out to be.
 */
const marksOf = (sql: Sql, team: string, source: string, film: string) =>
  (isGame(sql, source) ? hiddenIn : forgottenIn)(sql, team, film, true);

/** The numbers a study counts, of both sides: a game keeps the colors of both. */
function toldOf(sql: Sql, team: string, source: string, prefix: string): Told {
  const film = filmOf(prefix);
  const numbers = numbersOf(sql, team, film, true);
  const game = isGame(sql, source);
  return {
    rows: numbers,
    marks: marksOf(sql, team, source, film),
    bySide: (sides, paths) => sidedRows({ game, numbers }, sides, paths),
  };
}

// Confirm a private import or withdrawal without logging film, dates or jerseys.
function reportObservations(data: Observations | undefined) {
  console.log(
    JSON.stringify({
      event: "scrimmage_observations_updated",
      teamReads: data?.team.length ?? 0,
      positions: data?.positions.length ?? 0,
    }),
  );
}

function location(
  sql: Sql,
  guildId: string,
  row: Pick<Work, "team_id" | "source">,
  now: number,
) {
  if (!/^(?:game-|scrimmage-)/.test(row.source)) return;
  const viewer = {
    teamId: row.team_id,
    guildId,
    now,
    admin: false,
    review: false,
    staff: false,
  };
  const loc = replayLocation(sql, viewer, row.source, () => undefined);
  if (loc && !loc.master && !loc.replayOnly && (loc.history || loc.fullGame))
    return loc;
}

// Read the marks at the write itself: a player can be forgotten during a read.
const keep = (
  sql: Sql,
  { team_id, source }: Pick<Work, "team_id" | "source">,
  loc: ReplayLocation,
  read: Partial<Parameters<typeof withoutForgotten>[1]>,
) =>
  withoutForgotten(marksOf(sql, team_id, source, filmFolder(loc.prefix)), {
    motion: null,
    lessons: null,
    progress: null,
    ...read,
  });

// Treat invalid content as missing. Required manifests and maps still fail
// validation, while each optional annotation can be omitted independently.
// Storage interruptions must retry even for optional files.
async function read(
  bucket: Bucket,
  key: string,
  limit: number,
): Promise<unknown> {
  let file: R2ObjectBody | null;
  try {
    file = await bucket.get(key);
  } catch {
    throw new InterruptedRead();
  }
  if (!file) return;
  if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > limit) {
    await file.body.cancel();
    return;
  }
  try {
    return await file.json();
  } catch (error) {
    if (error instanceof SyntaxError) return;
    throw new InterruptedRead();
  }
}

async function observe(
  bucket: Bucket,
  loc: ReplayLocation,
  edition?: StudyInventory,
) {
  if (!loc.history || !edition?.observations) return;
  const raw = await read(
    bucket,
    `${loc.prefix}observations.json`,
    manifestBytes,
  );
  const data = parseObservations(
    raw,
    observationSource(loc.prefix, edition.fingerprint),
    loc.seconds,
  );
  return data && { ...data, tag: edition.observations };
}

function covered(index: ReplayIndex, at: number) {
  const stamp = Math.round(at * 1e6);
  return index.parts.some(
    (p) =>
      stamp >= Math.round(p.start * 1e6) &&
      stamp < Math.round((p.start + p.seconds) * 1e6),
  );
}

// Persist a cue and its validated jump, never the annotated frames, puck
// paths, media keys, names or URLs. Clips cannot authorize a study.
async function lessons(
  bucket: Bucket,
  loc: ReplayLocation,
  index: ReplayIndex,
): Promise<StudyLessons> {
  const [raw, marks] = await Promise.all([
    loc.history
      ? read(bucket, `${loc.prefix}plays.json`, manifestBytes)
      : undefined,
    read(bucket, `${loc.prefix}highlights.json`, highlightBytes),
  ]);
  const plays: StudyPlay[] = [];
  if (validPlays(raw, loc.seconds))
    for (const [i, p] of raw.entries()) {
      const { title, rep, cue, drill, count, start, end } = p;
      const step = p.steps[Math.floor(p.steps.length / 2)];
      if (step && covered(index, step.seconds))
        plays.push({
          index: i,
          step: Math.floor(p.steps.length / 2),
          scene: { focus: p.focus, read: step.read, limit: p.limit },
          title,
          rep,
          cue,
          drill,
          count,
          start,
          end,
          at: step.seconds,
        });
    }
  return { plays, highlights: validHighlights(marks, index) ? marks : [] };
}

async function examine(
  bucket: Bucket,
  work: Pick<Work, "cursor" | "manifest" | "progress">,
  loc: ReplayLocation,
  live: () => boolean,
  yieldBatch: () => boolean,
  edition: StudyInventory | undefined,
  told: Told,
  coverage?: ReturnType<typeof chartCoverage>,
  /** Our color in a game, asked at each checkpoint and at the end: it can become known during a read. */
  own?: () => number | undefined,
) {
  const raw = await read(bucket, `${loc.prefix}index.json`, manifestBytes);
  if (!live()) return;
  if (
    !validReplayManifest(raw) ||
    raw.seconds !== loc.seconds ||
    (loc.expected &&
      (loc.expected.parts !== raw.parts.length ||
        loc.expected.mapped !== !!raw.lens))
  )
    throw new Error("Recording changed");
  const manifest = sha256Hex(new TextEncoder().encode(JSON.stringify(raw)));
  if (work.manifest !== null && manifest !== work.manifest)
    throw new Error("Parts changed");
  const index: ReplayIndex = {
    ...raw,
    parts: raw.parts.map((part, index) => ({ ...part, index })),
  };
  const motion: MotionAccumulator = work.progress
    ? JSON.parse(work.progress)
    : newMotion();
  if (motion.next !== work.cursor) throw new Error("Tracking changed");
  let end = index.lens
    ? Math.min(work.cursor + batch, index.parts.length)
    : index.parts.length;
  const readMap = mapReader(bucket, loc.prefix, told, (key, limit) =>
    read(bucket, key, limit),
  );
  // Arrays can hold many small detections. Never decode a whole game at once.
  if (index.lens)
    for (let i = work.cursor; i < end; i += 2) {
      if (!live()) return;
      // Checkpoint only whole map pairs. Leave other Workshop alarm work
      // responsive even when several metadata reads arrive late together.
      if (i > work.cursor && yieldBatch()) {
        end = i;
        break;
      }
      const parts = index.parts.slice(i, Math.min(i + 2, end));
      const maps = await Promise.all(
        parts.map((p) =>
          // A file out of form reads as nothing: what throws is the storage.
          p.plain
            ? []
            : readMap(p).catch(() => {
                throw new InterruptedRead();
              }),
        ),
      );
      for (const [k, p] of parts.entries()) {
        const ticks = maps[k];
        if (!ticks) throw new Error("Incomplete map");
        addMotion(motion, index, p, ticks, coverage?.pairs, coverage?.window);
      }
    }
  if (!live()) return;
  if (end < index.parts.length) {
    // While our color is not known, both sides wait for it here.
    const color = own?.();
    if (color !== undefined) keepOwn(motion, color);
    return { manifest, progress: JSON.stringify(motion), end };
  }
  const guide = await lessons(bucket, loc, index);
  if (live()) guide.observations = await observe(bucket, loc, edition);
  const totals = finishMotion(motion, coverage?.pairs, own && { own: own() });
  return {
    manifest,
    progress: null,
    end,
    lessons: JSON.stringify(guide),
    observations: guide.observations,
    motion: JSON.stringify(totals),
    eligible: totals.pairs.some((p) => p.seconds >= MIN_CONNECTED_SECONDS),
  };
}

const ownIn = (sql: Sql, source: string) =>
  isGame(sql, source) ? () => ownColor(sql, source.slice(5)) : undefined;

/**
 * A number was changed by hand: what the study counted by number is stale, and the film is read anew. The colors staff
 * chose stay.
 */
export function readStudyAgain(
  sql: Sql,
  team: string,
  source: string,
  now: number,
) {
  sql.exec(
    `UPDATE hone_studies SET status='queued',cursor=0,manifest=NULL,progress=NULL,motion=NULL,lessons=NULL,
      check_at=NULL,attempts=0,due=0,lease=lease+1 WHERE team_id=? AND source=? AND status IN ('queued','ready')`,
    team,
    source,
  );
  refreshHone(sql, now, team);
}

/**
 * Reads a game's map once more after staff chose our color, for our own rows. The rest of its study stays. When the
 * film or its map is gone it ends without rows, and only another choice starts it again.
 */
async function readAgain(
  storage: Pick<DurableObjectStorage, "sql" | "transactionSync">,
  bucket: Bucket,
  work: NonNullable<ReturnType<typeof claimCheck>>,
  loc: ReplayLocation | undefined,
  { active, live }: Record<"active" | "live", () => boolean>,
  clock: () => number,
  yieldBatch: () => boolean,
) {
  const { sql } = storage;
  const { id, lease, team_id, source } = work;
  const wait = (ms: number, attempts: number) =>
    sql.exec(
      "UPDATE hone_studies SET check_at=?,attempts=? WHERE id=? AND lease=?",
      clock() + ms,
      attempts,
      id,
      lease,
    );
  const end = () =>
    sql.exec(
      "UPDATE hone_studies SET progress=NULL,check_at=NULL,attempts=0 WHERE id=? AND lease=?",
      id,
      lease,
    );
  try {
    if (!loc) throw new Error("Recording unavailable");
    const result = await examine(
      bucket,
      work,
      loc,
      live,
      yieldBatch,
      undefined,
      toldOf(sql, team_id, source, loc.prefix),
      undefined,
      ownIn(sql, source),
    );
    if (!result || !live()) return;
    storage.transactionSync(() => {
      const kept = keep(sql, work, loc, result);
      sql.exec(
        "UPDATE hone_studies SET cursor=?,progress=?,motion=coalesce(?,motion) WHERE id=? AND lease=?",
        result.end,
        kept.progress,
        kept.motion,
        id,
        lease,
      );
      if (result.progress !== null) wait(250, 0);
      else end();
      if (result.eligible)
        refreshHone(sql, Math.floor(clock() / 1000), team_id);
    });
  } catch (error) {
    if (!active()) return;
    const { attempts } = sql
      .exec<{ attempts: number }>(
        "SELECT attempts FROM hone_studies WHERE id=?",
        id,
      )
      .one();
    // As patient with the storage as the first read.
    if (error instanceof InterruptedRead && attempts + 1 < 29)
      wait(Math.min(3600000, 10000 * 4 ** attempts), attempts + 1);
    else end();
  }
}

// One bounded lease per alarm. Reclaim the cursor after a Worker restart.
// A replacement, withdrawal, changed grant, pause or newer alarm wins over
// an in-flight read. No async transaction and no model or movie request.
export async function drainStudies(
  storage: Pick<DurableObjectStorage, "sql" | "transactionSync">,
  bucket: Bucket,
  guild: string | null,
  allowed: () => boolean,
  at?: number,
  readClock?: () => number,
) {
  const clock = readClock ?? (at === undefined ? Date.now : () => at);
  const nowMs = at ?? clock();
  const now = () => Math.floor(clock() / 1000);
  const sql = storage.sql;
  if (!guild || !bucket || !allowed()) return;
  if ((studyWake(sql) ?? Infinity) > nowMs) {
    if (!hasStudies(sql)) return;
    const check = claimCheck(sql, nowMs);
    if (!check) return;
    const active = () => allowed() && checking(sql, check);
    const loc = location(sql, guild, check, now());
    const live = () =>
      active() &&
      !!loc &&
      location(sql, guild, check, now())?.prefix === loc.prefix;
    // The files of a game never change, so a published one is only due for this.
    if (
      check.status === "ready" &&
      check.source.startsWith("game-") &&
      check.progress
    ) {
      await readAgain(
        storage,
        bucket,
        check,
        loc,
        { active, live },
        clock,
        () => clock() >= nowMs + 5000,
      );
      return;
    }
    let delay = checkAfter;
    try {
      if (loc) {
        const snapshot = await inventory(bucket, loc.prefix, live);
        const current = snapshot?.fingerprint;
        if (current && current !== check.inventory && live()) {
          restartStudy(storage, check, clock(), current);
          return;
        }
        if (
          current &&
          loc.history &&
          check.status === "ready" &&
          check.progress &&
          live()
        ) {
          const result = await examine(
            bucket,
            check,
            loc,
            live,
            () => clock() >= nowMs + 5000,
            snapshot,
            toldOf(sql, check.team_id, check.source, loc.prefix),
            chartCoverage(sql, check.team_id, check.source),
          );
          if (!result || !live()) return;
          if (result.progress !== null) {
            const { progress } = keep(sql, check, loc, result);
            sql.exec(
              `UPDATE hone_studies SET cursor=?,progress=?,check_at=? WHERE id=? AND lease=?`,
              result.end,
              progress,
              clock() + 250,
              check.id,
              check.lease,
            );
            return;
          }
          const final = await inventory(bucket, loc.prefix, live);
          if (!final || !live()) return;
          if (final.fingerprint !== current) {
            restartStudy(storage, check, clock(), final.fingerprint);
            return;
          }
          if (final.observations !== snapshot?.observations)
            throw new InterruptedRead();
          const kept = keep(sql, check, loc, result);
          // The extra route examples are for review only. Never recalculate
          // draft weights or replace confirmed pairs during a review upgrade.
          sql.exec(
            `UPDATE hone_studies SET cursor=?,progress=NULL,lessons=?,
            motion=json_patch(motion,json_object('routes',json(?)->'$.routes')),check_at=?
            WHERE id=? AND lease=?`,
            result.end,
            kept.lessons,
            kept.motion,
            clock() + checkAfter,
            check.id,
            check.lease,
          );
          if (result.observations) reportObservations(result.observations);
          return;
        }
        if (
          snapshot &&
          loc.history &&
          check.status === "ready" &&
          live() &&
          snapshot.observations !== (check.observationTag ?? undefined)
        ) {
          const observations = await observe(bucket, loc, snapshot);
          if (!live()) return;
          const final = await inventory(bucket, loc.prefix, live);
          if (!final || !live()) return;
          if (final.fingerprint !== snapshot.fingerprint) {
            restartStudy(storage, check, clock(), final.fingerprint);
            return;
          }
          if (final.observations !== snapshot.observations)
            throw new InterruptedRead();
          sql.exec(
            `UPDATE hone_studies SET lessons=json_patch(lessons,json(?)),check_at=?
            WHERE id=? AND lease=?`,
            keep(sql, check, loc, {
              lessons: JSON.stringify({ observations: observations ?? null }),
            }).lessons,
            clock() + checkAfter,
            check.id,
            check.lease,
          );
          reportObservations(observations);
          return;
        }
      }
    } catch {
      // Leave the published edition intact on a failed read.
      delay = 3600000;
    }
    if (active())
      sql.exec(
        "UPDATE hone_studies SET check_at=? WHERE id=? AND lease=?",
        clock() + delay,
        check.id,
        check.lease,
      );
    return;
  }
  const work = sql
    .exec<Work>(
      `UPDATE hone_studies SET due=?1,lease=lease+1 WHERE id=(
    SELECT s.id ${activeStudy} AND s.due<=?2 ORDER BY s.due,s.id LIMIT 1)
    RETURNING id,source,team_id,lease,cursor,manifest,attempts,progress,inventory`,
      nowMs + 90000,
      nowMs,
    )
    .toArray()[0];
  if (!work) return;
  const active = () =>
    allowed() &&
    !!sql
      .exec(
        `SELECT 1 ${activeStudy} AND s.id=?1 AND s.lease=?2`,
        work.id,
        work.lease,
      )
      .toArray().length;
  const loc = location(sql, guild, work, now());
  const live = () =>
    active() &&
    !!loc &&
    location(sql, guild, work, now())?.prefix === loc.prefix;
  try {
    if (!loc) throw new Error("Recording unavailable");
    // Historical sidecars may be corrected in place. Own game jobs already
    // get an immutable release path from the processor.
    const snapshot = loc.history && (await inventory(bucket, loc.prefix, live));
    const revision = snapshot?.fingerprint;
    if (!live()) return;
    if (revision && work.inventory !== null && work.inventory !== revision) {
      restartStudy(storage, work, clock(), revision);
      return;
    }
    if (revision && !work.inventory) {
      sql.exec(
        "UPDATE hone_studies SET inventory=? WHERE id=? AND lease=?",
        revision,
        work.id,
        work.lease,
      );
      work.inventory = revision;
    }
    const result = await examine(
      bucket,
      work,
      loc,
      live,
      () => clock() >= nowMs + 5000,
      snapshot,
      toldOf(sql, work.team_id, work.source, loc.prefix),
      chartCoverage(sql, work.team_id, work.source),
      ownIn(sql, work.source),
    );
    if (!result || !live()) return;
    if (revision && result.progress === null) {
      const final = await inventory(bucket, loc.prefix, live);
      if (!final || !live()) return;
      if (final.fingerprint !== revision) {
        restartStudy(storage, work, clock(), final.fingerprint);
        return;
      }
      if (final.observations !== snapshot?.observations)
        throw new InterruptedRead();
    }
    storage.transactionSync(() => {
      const kept = keep(sql, work, loc, result);
      if (result.progress !== null) {
        sql.exec(
          `UPDATE hone_studies SET manifest=?,progress=?,cursor=?,due=?,attempts=0
          WHERE id=? AND lease=?`,
          result.manifest,
          kept.progress,
          result.end,
          clock() + 250,
          work.id,
          work.lease,
        );
        return;
      }
      sql.exec(
        `UPDATE hone_studies SET status='ready',manifest=?,progress=NULL,cursor=?,motion=?,lessons=?,attempts=0,check_at=?
        WHERE id=? AND lease=?`,
        result.manifest,
        result.end,
        kept.motion,
        kept.lessons,
        loc.history ? clock() + checkAfter : null,
        work.id,
        work.lease,
      );
      // Session jerseys may be linked before a corrected recording finishes.
      // Competitive colors still need a fresh staff confirmation.
      if (
        result.eligible &&
        sql
          .exec(
            `WITH wearers AS MATERIALIZED (
            ${assignedNumbers()} AND j.team_id=?1 AND j.id=substr(?2,6)
            AND j.kind='scrimmage' AND n.goalie=0
          )
          SELECT 1 FROM json_each(?3,'$.pairs') q
          JOIN wearers a ON a.number=100*(q.value->>'$.color')+(q.value->>'$.a')
          JOIN wearers b ON b.number=100*(q.value->>'$.color')+(q.value->>'$.b')
          WHERE ?2 LIKE 'game-%' AND a.person_id<>b.person_id AND q.value->>'$.seconds'>=?4
          UNION ALL
          SELECT 1 FROM confirmed_scrimmage_film f
            JOIN hone_scrimmage_colors c USING(team_id,local_date,number)
          WHERE f.team_id=?1 AND f.game_id=?2
          GROUP BY f.game_id,c.color HAVING count(DISTINCT f.person_id)>=2 LIMIT 1`,
            work.team_id,
            work.source,
            kept.motion,
            MIN_CONNECTED_SECONDS,
          )
          .toArray().length
      )
        refreshHone(sql, now(), work.team_id);
    });
    if (result.observations) reportObservations(result.observations);
  } catch (error) {
    if (!active()) return;
    // Five attempts for incomplete recordings. A storage outage may retry
    // hourly for up to a day. A lost lease is not a failed read.
    const attempts = error instanceof InterruptedRead ? 29 : 5;
    const stop = work.attempts + 1 >= attempts;
    sql.exec(
      `UPDATE hone_studies SET attempts=attempts+1,due=?,status=?,check_at=?, inventory=?,
      progress=CASE WHEN ? THEN NULL ELSE progress END WHERE id=? AND lease=?`,
      clock() + Math.min(3600000, 10000 * 4 ** work.attempts),
      stop ? "skipped" : "queued",
      stop ? clock() + checkAfter : null,
      !loc || error instanceof InterruptedRead ? null : work.inventory,
      Number(stop),
      work.id,
      work.lease,
    );
  }
}
