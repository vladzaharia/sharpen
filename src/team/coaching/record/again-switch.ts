// A film that was read a second time: how its new files come to lie beside the old ones, and the one transaction in which
// they take their place. Until then everybody has the old reading, whole; after it the new one, whole.
//
// In this order, and any step again after it was cut off: `transferAgain` until "done", `closedAgain`, `transferSkeletons`
// until "done", `switchFilm`. The transfers are a runner's, who asks `reserveAgain` before each of their steps; the others
// are the Workshop's own.

import { sha256Hex } from "../../../sha256";
import { moveAdvice, tellAdvice } from "../advice";
import { deleteClips } from "../forget";
import { forgottenIn } from "../forgotten";
import {
  manifestBytes,
  mapBytes,
  type ReplayManifest,
  validReplayManifest,
  validReplayMap,
} from "../replay-format";
import { keyOf } from "../resources";
import {
  openReading,
  type Reading,
  type Refusal,
  switchNumbers,
  unsaid,
  withoutPlaces,
} from "./again-carry";
import type { BodyFile } from "./body";
import type { NumberRow } from "./carry";
import {
  type Head,
  headKey,
  type Loaded,
  partBytes,
  readHead,
  recordKey,
  unpackJson,
  unpackPart,
} from "./form";
import { type CountedFor, countedFor } from "./grant";
import { againTarget, hurryAgain, isMaking, madeIn, madeOf } from "./making";
import { closedIn, filmRevision, outdateBodies, stored } from "./numbers";
import {
  keysForRecord,
  nameBody,
  options,
  ourSide,
  readUpTo,
  storeOurs,
  storeWait,
  tidyBodies,
  transferBody,
  transferRecord,
  WAITS,
  type Waits,
  withBody,
  within,
} from "./store";

/** How long the files of a reading that does not stand are kept: a page that was open can still ask for one. */
const kept = 86_400_000;
/** Maps a step, and files read at a time. */
const step = 24;
const atOnce = 6;

type Fetch = (
  path: string,
  init?: { signal?: AbortSignal },
) => Promise<Response>;

/** `made` is the folder of the new files: 12 hex digits, new for every attempt and never those of another one. */
export type Again = {
  guildId: string;
  teamId: string;
  film: string;
  made: string;
};
export type Stop =
  | Refusal
  /** The film is not as it was at `closedAgain`: go on from there. The record and the maps stay good. */
  | "changed"
  /** Skeletons of the reading that stands are being made: the same call again when they are done. */
  | "busy"
  /**
   * The old reading has the puck, the plays or skeletons and the new one has none, or what is counted of us was promised
   * and did not come: the old one stays, whole. The last step of the record, sent again, asks for what is counted.
   */
  | "less"
  /** The files were given up, or are being removed. Begin again with another `made`. */
  | "late";
export type Stopped = { refused: Stop; why?: Refusal[] };

class Stopping extends Error {
  constructor(readonly stop: Stopped) {
    super(stop.refused);
  }
}
const stop = (refused: Stop, why?: Refusal[]) =>
  new Stopping({ refused, ...(why && { why }) });

/** What was stopped has written nothing. */
function all<T>(storage: DurableObjectStorage, work: () => T): T | Stopped {
  try {
    return storage.transactionSync(work);
  } catch (error) {
    if (error instanceof Stopping) return error.stop;
    throw error;
  }
}

const jobOf = ({ film }: Again) => film.slice("game-".length);
const filmPrefix = ({ guildId, teamId, film }: Again) =>
  `replays/${keyOf(guildId, teamId)}/${film}/`;

/** The film as a switch must find it again: who is left out of it, which game it is, and which reading stands. */
function revisionOf(sql: SqlStorage, { teamId, film }: Again) {
  const revision = filmRevision(sql, teamId, film);
  return (
    revision &&
    sha256Hex(
      new TextEncoder().encode(
        JSON.stringify([revision, madeOf(sql, teamId, film) ?? ""]),
      ),
    )
  );
}

type Kept = { attempts: number };
const keptOf = (sql: SqlStorage, { teamId, film }: Again, made: string) =>
  sql
    .exec<Kept>(
      "SELECT attempts FROM hone_replay_cleanup WHERE team_id=? AND kind='own' AND target=?",
      teamId,
      againTarget(film, made),
    )
    .toArray()[0];

const removeAt = (
  sql: SqlStorage,
  { teamId, film }: Again,
  made: string | undefined,
  at: number,
) =>
  sql.exec(
    `INSERT INTO hone_replay_cleanup(team_id,kind,target,next_attempt,attempts) VALUES(?,'own',?,?,?)
      ON CONFLICT(team_id,kind,target) DO UPDATE SET next_attempt=excluded.next_attempt,attempts=excluded.attempts`,
    teamId,
    againTarget(film, made),
    at,
    // What goes at once holds a removal that waits for it (`holdsAgain`).
    Number(!at),
  );

/** A film that is gone takes the files of a run with it. */
function gone(sql: SqlStorage, { teamId, film }: Again): Stopped {
  hurryAgain(sql, teamId, film);
  return { refused: "gone" };
}

/**
 * Whether files may be written, asked before every step that writes some. The folder is noted to be removed a day from
 * now, whatever becomes of the run, and the switch takes that back. `own` goes to `transferAgain`.
 */
export function reserveAgain(
  storage: DurableObjectStorage,
  again: Again,
  now: number,
): { own: CountedFor } | { done: true } | Stopped {
  const { sql } = storage;
  const { teamId, film, made } = again;
  if (!isMaking(made)) throw new Error("Not a reading's folder");
  return storage.transactionSync(() => {
    if (!revisionOf(sql, again) || !stored(sql, teamId, film))
      return gone(sql, again);
    if (madeOf(sql, teamId, film) === made) return { done: true as const };
    if (forgottenIn(sql, teamId, film).length) return { refused: "forgotten" };
    if (keptOf(sql, again, made)?.attempts) return { refused: "late" };
    removeAt(sql, again, made, now + kept);
    return { own: countedFor(sql, film) };
  });
}

/** Where a transfer goes on. */
export type AgainStep = { of: "record" | "maps"; at: number };
export const firstStep: AgainStep = { of: "maps", at: 0 };

/**
 * One step of the maps and the record, from the film program into the reading's own folder. The head comes last, so a
 * folder with a head has every file the head stands for, wherever a run was killed. An answer other than a step
 * ends it: "refused" is out of form. It throws when the program or the bucket did not answer; the same step may be tried
 * again. `sent` is the program's word: the head, and the pieces that have a map.
 */
export async function transferAgain(
  bucket: R2Bucket,
  fetch: Fetch,
  again: Again & { own: CountedFor },
  sent: { head: Head; maps: readonly number[] },
  { of, at }: AgainStep,
  limit: AbortSignal,
): Promise<AgainStep | "done" | "refused"> {
  const film = filmPrefix(again);
  const prefix = madeIn({ prefix: film, made: again.made });
  if (of === "record") {
    const waiting = new Map<Waits, ArrayBuffer>();
    const next = await transferRecord(
      bucket,
      fetch,
      prefix,
      sent.head,
      at,
      limit,
      (part, data) => {
        waiting.set(part, data);
      },
    );
    if (next === "refused") return next;
    if (next !== "done") return { of, at: next };
    for (const [part, data] of waiting) {
      const made = sent.head.parts[part];
      if (made) await storeOurs(bucket, prefix, part, data, again.own, made);
    }
    return "done";
  }
  const wait = () => AbortSignal.any([limit, AbortSignal.timeout(storeWait)]);
  const index = await filmIndex(bucket, film);
  const { maps } = sent;
  // The program draws on the pieces that are stored: the film keeps its cut, its lens and its movie.
  if (
    !index?.lens ||
    !maps.length ||
    maps.some((n, i) => !index.parts[n] || (i && n <= (maps[i - 1] ?? 0)))
  )
    return "refused";
  const stopAt = Math.min(maps.length, at + step);
  for (const n of maps.slice(at, stopAt)) {
    const signal = wait();
    const answer = await within(fetch(`/record/map/${n}`, { signal }), signal);
    if (answer.status >= 500) {
      await answer.body?.cancel();
      throw new Error("No answer");
    }
    const data =
      answer.status === 200
        ? await readUpTo(answer, mapBytes, signal)
        : await answer.body?.cancel();
    const part = index.parts[n];
    if (!data || !part) return "refused";
    let map: unknown;
    try {
      map = await unpackJson(data, { packed: mapBytes, unpacked: mapBytes });
    } catch {
      return "refused";
    }
    if (!validReplayMap(map, part)) return "refused";
    // Beside a record no map says a number: those are asked in the Workshop, where somebody can be left out.
    for (const tick of map)
      for (const spot of tick[4] ?? []) if (spot.length === 15) spot[14] = null;
    await within(
      bucket.put(`${prefix}${n}.json`, JSON.stringify(map), {
        httpMetadata: { ...options.httpMetadata, contentType: json },
      }),
      wait(),
    );
  }
  if (stopAt < maps.length) return { of, at: stopAt };
  const mapped = new Set(maps);
  const parts = index.parts.map(({ start, seconds }, n) => ({
    start,
    seconds,
    ...(!mapped.has(n) && { plain: true as const }),
  }));
  await within(
    bucket.put(`${prefix}index.json`, JSON.stringify({ ...index, parts }), {
      httpMetadata: { ...options.httpMetadata, contentType: json },
      customMetadata: {
        counted: WAITS.filter((part) => sent.head.parts[part]).join(),
      },
    }),
    wait(),
  );
  return { of: "record", at: 0 };
}

const json = "application/json";
async function filmIndex(
  bucket: R2Bucket,
  prefix: string,
): Promise<ReplayManifest | undefined> {
  const file = await within<R2ObjectBody | null>(
    bucket.get(`${prefix}index.json`),
  );
  if (!file || file.size > manifestBytes) return;
  const index = await within(file.json());
  return validReplayManifest(index) ? index : undefined;
}

/**
 * One step of the skeletons, from file `at`. Of the paths in `closed` (`closedAgain`) nothing is stored. They may be taken
 * again with other closed paths, before the switch.
 */
export async function transferSkeletons(
  bucket: R2Bucket,
  fetch: Fetch,
  again: Again,
  head: Head,
  closed: readonly number[],
  at: number,
  limit: AbortSignal,
): Promise<number | "done" | "refused"> {
  const { body } = head.parts;
  if (!body) return "done";
  const prefix = madeIn({ prefix: filmPrefix(again), made: again.made });
  const lies = async () => {
    const file = await within<R2ObjectBody | null>(bucket.get(headKey(prefix)));
    return file && { file, head: readHead(await within(file.arrayBuffer())) };
  };
  let there = await lies();
  // Taken again: until every one of them is without the paths closed since, the head names none.
  if (!at && there?.head.parts.body) {
    await tidyBodies(bucket, prefix);
    there = await lies();
  }
  const named = there && withBody(there.head, body);
  if (!there || !named) return "refused";
  const shut = new Set(closed);
  const without: Fetch = async (path, init) => {
    const answer = await fetch(path, init);
    if (!shut.size || answer.status !== 200) return answer;
    const data = await readUpTo(
      answer,
      partBytes("body").packed,
      init?.signal ?? limit,
    );
    if (!data) return new Response(null, { status: 404 });
    let found: BodyFile;
    try {
      found = (await unpackPart("body", data, named)) as BodyFile;
    } catch {
      return new Response(null, { status: 404 });
    }
    const rows = found.rows.filter((row) => !shut.has(row.id));
    const left = await new Response(
      new Blob([JSON.stringify({ ...found, rows })])
        .stream()
        .pipeThrough(new CompressionStream("gzip")),
    ).arrayBuffer();
    return new Response(left, {
      headers: { "Content-Length": `${left.byteLength}` },
    });
  };
  const next = await transferBody(
    bucket,
    without,
    prefix,
    named,
    shut,
    at,
    limit,
  );
  if (next !== "done") return next;
  return (await nameBody(bucket, prefix, there.file.etag, body))
    ? "done"
    : "refused";
}

/** One reading as it is stored, with every minute's places. Undefined: a file of it is not there. */
async function readReading(bucket: R2Bucket, prefix: string) {
  const file = await within<R2ObjectBody | null>(bucket.get(headKey(prefix)));
  if (!file) return;
  const head = readHead(await within(file.arrayBuffer()));
  const parts = { places: {}, paths: {}, shifts: {} } satisfies Loaded;
  const files = (["paths", "shifts", "places"] as const).flatMap((part) => {
    const made = head.parts[part];
    return Array.from({ length: made?.files ?? 0 }, (_, n) => ({
      ...{ part, n },
      key: recordKey(prefix, part, made?.make ?? "", n, made?.files ?? 0),
    }));
  });
  for (let at = 0; at < files.length; at += atOnce) {
    const some = await Promise.all(
      files.slice(at, at + atOnce).map(async ({ part, n, key }) => {
        const file = await within<R2ObjectBody | null>(bucket.get(key));
        if (!file) return;
        const data = await within(file.arrayBuffer());
        return { part, n, value: await unpackPart(part, data, head) };
      }),
    );
    for (const one of some) {
      if (!one) return;
      (parts[one.part] as Record<number, unknown>)[one.n] = one.value;
    }
  }
  return openReading(head, parts);
}

/** Whether every file the new reading names is there: its record, its index and its maps. */
async function whole(bucket: R2Bucket, prefix: string, head: Head) {
  const index = await filmIndex(bucket, prefix);
  if (!index) return false;
  const there = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await within(bucket.list({ prefix, cursor }));
    for (const { key } of page.objects) there.add(key);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return (
    keysForRecord(prefix, head).every((key) => there.has(key)) &&
    index.parts.every((p, n) => p.plain || there.has(`${prefix}${n}.json`))
  );
}

const lost = (old: Reading, now: Reading, part: "puck" | "plays" | "body") =>
  !!old.head.parts[part] && !now.head.parts[part];

/** The reading that stands. Where nobody said anything its places are let go before the other one is opened. */
async function readStanding(
  { sql }: DurableObjectStorage,
  bucket: R2Bucket,
  again: Again,
) {
  const { teamId, film } = again;
  const stands = madeOf(sql, teamId, film);
  const prefix = madeIn({ prefix: filmPrefix(again), made: stands });
  const old = await readReading(bucket, prefix);
  if (!old) return;
  const quiet = unsaid(sql, teamId, film);
  return {
    ...{ stands, quiet, old: quiet ? withoutPlaces(old) : old },
    advice: tellAdvice(sql, jobOf(again), old),
  };
}

type Both = NonNullable<Awaited<ReturnType<typeof readStanding>>> & {
  now: Reading;
};
/** Both readings, opened: the slow half, before a transaction. */
async function readBoth(
  storage: DurableObjectStorage,
  bucket: R2Bucket,
  again: Again,
): Promise<Both | Stopped> {
  const standing = await readStanding(storage, bucket, again);
  if (!standing) return { refused: "old" };
  const { old } = standing;
  const folder = madeIn({ prefix: filmPrefix(again), made: again.made });
  const now = await readReading(bucket, folder);
  if (!now || !(await whole(bucket, folder, now.head)))
    return { refused: "late" };
  const index = await within(bucket.head(`${folder}index.json`));
  const promised = index?.customMetadata?.counted?.split(",");
  // Of a side that is not known nothing is counted.
  const known = ourSide(now.head, countedFor(storage.sql, again.film));
  if (
    lost(old, now, "puck") ||
    lost(old, now, "plays") ||
    WAITS.some(
      (part) =>
        promised?.includes(part) &&
        !now.head.parts[part] &&
        (known || old.head.parts[part]),
    )
  )
    return { refused: "less" };
  return { ...standing, now };
}

/**
 * The paths of the new reading that will be closed: whoever is left out of the film. The numbers are switched as they
 * would be and all of it is taken back, so it refuses as the switch would, before the skeletons are taken.
 */
export async function closedAgain(
  storage: DurableObjectStorage,
  bucket: R2Bucket,
  again: Again,
  rows: readonly NumberRow[],
): Promise<{ revision: string; closed: number[] } | Stopped> {
  const { sql } = storage;
  if (!revisionOf(sql, again)) return gone(sql, again);
  const both = await readBoth(storage, bucket, again);
  if ("refused" in both) return both;
  let found: { revision: string; closed: number[] } | undefined;
  const tried = all(storage, () => {
    const revision = revisionOf(sql, again);
    if (!revision) throw stop("gone");
    found = { revision, closed: exchange(sql, again, both, rows).closed };
    throw stop("changed");
  });
  return found ?? tried;
}

/** Inside a transaction: the numbers of the new reading for those of the old. */
function exchange(
  sql: SqlStorage,
  { teamId, film }: Again,
  { stands, quiet, old, now }: Both,
  rows: readonly NumberRow[],
) {
  if (madeOf(sql, teamId, film) !== stands) throw stop("changed");
  // Somebody said something since, and where they meant was let go.
  if (quiet && !unsaid(sql, teamId, film)) throw stop("changed");
  const done = switchNumbers(sql, teamId, film, old, now, rows);
  if ("refused" in done) throw stop(done.refused, done.why);
  return {
    waiting: done.waiting,
    closed: closedIn(sql, teamId, film) ?? [],
  };
}

/**
 * The new reading takes the place of the old one, in one transaction, or nothing changes. `took` is from `closedAgain`,
 * and the skeletons were taken without its paths. Delivered again it says so again, without what waits.
 *
 * Corrections and answers are read in the transaction, so one that came during the run moves along. Everything else that
 * can happen to a film changes its revision.
 */
export async function switchFilm(
  storage: DurableObjectStorage,
  bucket: R2Bucket,
  again: Again,
  took: {
    revision: string;
    closed: readonly number[];
    rows: readonly NumberRow[];
  },
  now: number,
): Promise<{ ok: true; waiting: Refusal[] } | Stopped> {
  const { sql } = storage;
  const { teamId, film, made } = again;
  if (madeOf(sql, teamId, film) === made) return { ok: true, waiting: [] };
  if (!revisionOf(sql, again)) return gone(sql, again);
  const both = await readBoth(storage, bucket, again);
  if ("refused" in both) return both;
  let dropped = 0;
  const done = all(storage, () => {
    // Another delivery came first.
    if (madeOf(sql, teamId, film) === made)
      return { ok: true as const, waiting: [] };
    const revision = revisionOf(sql, again);
    if (!revision) throw stop("gone");
    if (revision !== took.revision) throw stop("changed");
    if (keptOf(sql, again, made)?.attempts !== 0) throw stop("late");
    // Who was closed in the old skeletons since they were made is asked now, not at the next alarm.
    outdateBodies(sql, Math.floor(now / 1000));
    const [bodies] = sql
      .exec<{ state: string; stale: number; tries: number }>(
        "SELECT state,stale,tries FROM hone_bodies WHERE team_id=? AND film=?",
        teamId,
        film,
      )
      .toArray();
    // Its maker writes into the reading that stands.
    if (bodies?.state === "running") throw stop("busy");
    // Its skeletons are of the old paths and cannot stand beside the new maps.
    if (lost(both.old, both.now, "body")) throw stop("less");
    const has = !!both.now.head.parts.body;
    const { waiting, closed } = exchange(sql, again, both, took.rows);
    const without = new Set(took.closed);
    if (has && !closed.every((path) => without.has(path)))
      throw stop("changed");
    const clips = moveAdvice(
      ...([sql, teamId, jobOf(again), both.advice, both.now] as const),
    );
    deleteClips(sql, clips);
    dropped = clips.length;
    sql.exec(
      "UPDATE hone_path_films SET made=? WHERE team_id=? AND film=?",
      made,
      teamId,
      film,
    );
    sql.exec(
      `UPDATE hone_bodies SET stale=0,state=iif(?1,'done',state),tries=iif(?1,0,tries),run=iif(?1,NULL,run),
        shut=iif(?1,?2,shut),seen=NULL WHERE team_id=?3 AND film=?4`,
      Number(has),
      JSON.stringify(closed),
      teamId,
      film,
    );
    // Given up before, and again without them. The film's new line has forgotten that, and they would be ordered anew.
    if (!has && bodies?.state === "without")
      sql.exec(
        "UPDATE hone_bodies SET state='without',tries=? WHERE team_id=? AND film=?",
        bodies.tries,
        teamId,
        film,
      );
    sql.exec(
      "DELETE FROM hone_replay_cleanup WHERE team_id=? AND kind='own' AND target=?",
      teamId,
      againTarget(film, made),
    );
    // Somebody who is left out by now may be in the old skeletons: those files do not wait.
    removeAt(sql, again, both.stands, bodies?.stale ? 0 : now + kept);
    return { ok: true as const, waiting };
  });
  // Moments of advice without a place, which are gone for good.
  if ("ok" in done && dropped)
    console.log(JSON.stringify({ event: "film_again_advice", dropped }));
  return done;
}
