// A game's record beside its film: taken from the container a few files a step,
// each checked before it is stored, the head last. One that fails leaves nothing.

import type { BodyFile } from "./body";
import {
  type Answer,
  checkParts,
  type Head,
  headKey,
  isPart,
  isStoredTally,
  type Kind,
  type Loaded,
  type Made,
  oneSided,
  PARTS,
  type PartName,
  type PathRow,
  partBytes,
  recordBytes,
  recordKey,
  type Shift,
  type StatList,
  type Tally,
  unpackPart,
  validHead,
} from "./form";
import type { CountedFor } from "./grant";
import { countsAs } from "./judge";
import list from "./stats.json" with { type: "json" };
import { versionsNow } from "./versions";

/** Of both sides as they come: they wait until it is known whom they are counted for, and only that is stored. */
export const WAITS = ["tally", "answers"] as const;
export type Waits = (typeof WAITS)[number];
const waits = (name: string) => (WAITS as readonly string[]).includes(name);

const step = 24;
/** How long one file, or one word with the bucket, may take. */
export const storeWait = 15_000;
/** Longer than a write that was given up, or cut off, can still take to land. */
export const lateWait = 10 * 60_000;

/** Rejects when `work` takes too long. The work itself may still end later. */
export function within<T>(
  work: Promise<T>,
  signal = AbortSignal.timeout(storeWait),
): Promise<T> {
  return new Promise((resolve, reject) => {
    const late = () => reject(new Error("Took too long"));
    if (signal.aborted) late();
    else signal.addEventListener("abort", late, { once: true });
    work.then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", late);
    });
  });
}

type File = { part: PartName; n: number; make: string; files: number };

/** In the order of PARTS, so a part that must fit another comes after it. */
const filesOf = (parts: Partial<Head["parts"]>): File[] =>
  (Object.keys(PARTS) as PartName[]).flatMap((part) => {
    const made = parts[part];
    if (!made) return [];
    const count = PARTS[part].minutes ? made.files : 1;
    return Array.from({ length: count }, (_, n) => ({
      part,
      n,
      make: made.make,
      files: made.files,
    }));
  });

const keyOfFile = (prefix: string, f: File) =>
  recordKey(prefix, f.part, f.make, f.n, f.files);

/** The head first: without it nobody reads the rest. */
export function keysForRecord(prefix: string, head?: Head): string[] {
  return [
    headKey(prefix),
    ...[head?.parts, head?.prior].flatMap((parts) =>
      parts ? filesOf(parts).map((f) => keyOfFile(prefix, f)) : [],
    ),
  ];
}

/** Everything under the record's folder, page by page. */
async function listRecord(
  bucket: R2Bucket,
  prefix: string,
  wait?: () => AbortSignal,
) {
  const root = headKey(prefix).slice(0, -"head.json".length);
  const objects: R2Object[] = [];
  let cursor: string | undefined;
  do {
    const page = await within(bucket.list({ prefix: root, cursor }), wait?.());
    objects.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return objects;
}

const isBody = (key: string) => key.includes("/record/body-");

/** Removes the record's folder, whatever is in it. A `held` record stays while
 * it is whole: once some of it is gone, the rest is what landed after. What
 * waited (`WAITS`) does not make it whole, and goes where the head does not name
 * it. Nor do bodies: the job that makes them clears its own files (`tidyBodies`). */
export async function clearRecord(
  bucket: R2Bucket,
  prefix: string,
  held = false,
) {
  let keys = (await listRecord(bucket, prefix)).map((o) => o.key);
  if (held) {
    const file = await within<R2ObjectBody | null>(bucket.get(headKey(prefix)));
    if (file) {
      const head = await within(file.json<Head>());
      const named = keysForRecord(prefix, head);
      const waited = (k: string) =>
        WAITS.some((part) => k.includes(`/record/${part}-`));
      if (named.every((k) => waited(k) || isBody(k) || keys.includes(k)))
        keys = keys.filter((k) => waited(k) && !named.includes(k));
    }
  }
  if (keys.length) await within(bucket.delete(keys));
}

/** What of a stored record says which sweater each path wore. */
export async function storedPaths(
  bucket: R2Bucket,
  prefix: string,
  head: Head,
) {
  const read = async (part: "paths" | "shifts") => {
    const made = head.parts[part];
    if (!made) return;
    const file = await within<R2ObjectBody | null>(
      bucket.get(recordKey(prefix, part, made.make, 0, made.files)),
    );
    if (!file) throw new Error("The record lost a file");
    return unpackPart(part, await within(file.arrayBuffer()), head);
  };
  return {
    paths: (await read("paths")) as PathRow[],
    shifts: ((await read("shifts")) ?? []) as Shift[],
  };
}

/** The side of a record that wears our color, or both where the team plays itself. Nothing: not known. */
export function ourSide({ sides }: Head, own: CountedFor) {
  if (own === undefined || sides.a === sides.b) return;
  if (own === "both") return own;
  return sides.a === own ? "a" : sides.b === own ? "b" : undefined;
}

const named = new Set((list as StatList).stats.flatMap((one) => one.sums));

/** What was counted, by the sums today's list asks for. */
function listed(tally: Tally): Tally {
  const { list: version, keys, rows, bins } = tally;
  const kept = keys.filter((key) => named.has(key));
  if (kept.length === keys.length) return tally;
  const at = keys.map((key) => kept.indexOf(key));
  const moved = <T extends [number, number, number, ...unknown[]]>(some: T[]) =>
    some.flatMap((row) => {
      const key = at[row[2]] as number;
      return key >= 0
        ? [Object.assign([...row], { 2: key }) as unknown as T]
        : [];
    });
  return { list: version, keys: kept, rows: moved(rows), bins: moved(bins) };
}

const pack = (value: Tally | Answer[]) =>
  new Response(
    new Blob([JSON.stringify(value)])
      .stream()
      .pipeThrough(new CompressionStream("gzip")),
  ).arrayBuffer();

/**
 * Our skaters and goalies: their paths, and their shifts that are ours by their own side and by every path they stand on.
 * What the job says about sides is not asked. Where the team plays itself anybody who plays may be one of ours, also on a
 * side that is not known: whose a shift is stays open until a sweater is somebody's, and only `figuresOf` tells it.
 */
function ourPlayers(
  { paths, shifts }: { paths: PathRow[]; shifts: Shift[] },
  side: OurSide,
) {
  const playing = (kind?: Kind) => kind === "skater" || kind === "goalie";
  const kinds = new Map(paths.map((p) => [p[0], countsAs(p[1], p[2])]));
  const sides = new Map(paths.map((p) => [p[0], p[3]]));
  const ours = (one: PathRow[3]) => side === "both" || one === side;
  /** Whether a path is not of a shift on this side. */
  const against = (path: number, one: PathRow[3]) =>
    one !== null && (sides.get(path) ?? one) !== one;
  const others = new Set(
    paths
      .filter((p) => !playing(kinds.get(p[0])) && kinds.get(p[0]) !== "unknown")
      .map((p) => p[0]),
  );
  return {
    against,
    paths: new Set(
      paths
        .filter((p) => ours(p[3]) && playing(kinds.get(p[0])))
        .map((p) => p[0]),
    ),
    shifts: new Map(
      shifts
        .filter(
          (s) =>
            ours(s.side) &&
            playing(s.kind) &&
            s.parts.some(([path]) => playing(kinds.get(path))) &&
            !s.parts.some(
              ([path]) => others.has(path) || against(path, s.side),
            ),
        )
        .map((s) => [s.id, s.side]),
    ),
  };
}
type OurSide = "a" | "b" | "both";
type Ours = ReturnType<typeof ourPlayers>;

/**
 * What was counted for our side, its team as shift 0: only our shifts, only sums the list names. Where the team plays
 * itself neither side is its team.
 */
function ownTally(tally: Tally, { shifts }: Ours, side: OurSide): Tally {
  const ours = new Map([...shifts.keys()].map((id) => [id, id]));
  if (side !== "both") ours.set(side === "a" ? 0 : -1, 0);
  const own = <T extends [number, ...unknown[]]>(some: T[]) =>
    some.flatMap((row) => {
      const shift = ours.get(row[0]);
      return shift !== undefined
        ? [Object.assign([...row], { 0: shift }) as unknown as T]
        : [];
    });
  return listed({ ...tally, rows: own(tally.rows), bins: own(tally.bins) });
}

/** Of what the tracking says about single moments: only what is about a path of ours, on no shift that is not. */
const ownAnswers = (answers: Answer[], { against, paths, shifts }: Ours) =>
  answers.filter(({ path, shift }) => {
    if (!paths.has(path)) return false;
    const side = shift === null ? null : shifts.get(shift);
    return side !== undefined && !against(path, side);
  });

/**
 * What was counted for our side of a stored record, `own` being whom it is counted for now. Nothing: not counted, our
 * side is not known, or it was corrected since, until the film is counted again.
 */
export async function storedTally(
  bucket: R2Bucket,
  prefix: string,
  head: Head,
  own: CountedFor,
): Promise<Tally | undefined> {
  const made = head.parts.tally;
  const side = ourSide(head, own);
  if (!made || !side) return;
  const file = await within<R2ObjectBody | null>(
    bucket.get(recordKey(prefix, "tally", made.make, 0, made.files)),
  );
  if (!file) return;
  if (
    file.customMetadata?.side !== side ||
    file.size > partBytes("tally").packed
  ) {
    await file.body.cancel();
    return;
  }
  const data = await within(file.arrayBuffer());
  // Unpacking checks the whole form: only what a stored file must hold on top of it is left.
  return unpackPart("tally", data, head).then(
    (value) => (oneSided(value as Tally) ? listed(value as Tally) : undefined),
    () => undefined,
  );
}

/**
 * Stores what waited until our color was known: our side of it, by the paths and shifts that lie in the store. The head
 * names it last, and only where it still lies as it was read: a record that was removed meanwhile does not come back.
 */
export async function storeOurs(
  bucket: R2Bucket,
  prefix: string,
  part: Waits,
  data: ArrayBuffer,
  own: CountedFor,
  made: Made,
) {
  const file = await within<R2ObjectBody | null>(bucket.get(headKey(prefix)));
  if (!file) return;
  const head = await within(file.json<Head>());
  const side = ourSide(head, own);
  if (!side || head.parts[part] || !head.parts.paths || !head.parts.shifts)
    return;
  const all = await unpackPart(part, data, head);
  // Counted by another list: its names may mean something else by now.
  if (part === "tally" && (all as Tally).list !== list.version) return;
  const ours = ourPlayers(await storedPaths(bucket, prefix, head), side);
  const value =
    part === "tally"
      ? ownTally(all as Tally, ours, side)
      : ownAnswers(all as Answer[], ours);
  const packed = await pack(value);
  if (part === "tally" && !isStoredTally(value)) return;
  if (packed.byteLength > partBytes(part).packed) return;
  const named = {
    ...head,
    parts: { ...head.parts, [part]: made },
  };
  if (!validHead(named)) return;
  const key = recordKey(prefix, part, made.make, 0, made.files);
  // Another try writes the same name: what its head names stays.
  const drop = async () => {
    const now = await within<R2ObjectBody | null>(bucket.get(headKey(prefix)));
    const there = now && (await within(now.json<Head>()));
    if (!there || !keysForRecord(prefix, there).includes(key))
      await within(bucket.delete(key));
  };
  const work = bucket.put(key, packed, {
    ...options,
    customMetadata: { side },
  });
  try {
    await within(work);
  } catch (error) {
    // One that lands after all is named by nothing.
    work.then(drop).catch(() => {});
    throw error;
  }
  const put = await within(
    bucket.put(headKey(prefix), JSON.stringify(named), {
      ...options,
      onlyIf: { etagMatches: file.etag },
    }),
  );
  if (!put) await drop();
}

/** The part each of these must fit: its file of the same number, or its only one. */
const needs: Partial<Record<PartName, PartName>> = {
  movement: "places",
  shifts: "paths",
  puck: "paths",
};

/**
 * One step, from file `at`. A number: where to go on. It throws when the
 * container or the bucket did not answer, and the same step may be tried again.
 * "refused": the record is wrong, and nothing of it is left.
 */
export async function transferRecord(
  bucket: R2Bucket,
  fetch: (path: string, init?: { signal?: AbortSignal }) => Promise<Response>,
  prefix: string,
  head: Head,
  at: number,
  /** Ends every wait, and with it the writing. */
  limit?: AbortSignal,
  /** Gets what is of both sides, checked and as it came, once the rest is stored. Nothing of it is stored here. */
  waiting?: (part: Waits, data: ArrayBuffer) => void,
): Promise<number | "done" | "refused"> {
  const wait = () => {
    limit?.throwIfAborted();
    const own = AbortSignal.timeout(storeWait);
    return limit ? AbortSignal.any([limit, own]) : own;
  };
  const stored = () => listRecord(bucket, prefix, wait);
  const refuse = async () => {
    const keys = (await stored()).map((o) => o.key);
    if (keys.length) await within(bucket.delete(keys), wait());
    return "refused" as const;
  };
  // False when a put was given up while under way. It can still land, so it is
  // removed once it has, and the record is not tried again.
  const put = async (key: string, data: ArrayBuffer | string) => {
    const signal = wait();
    let settled = false;
    const work = bucket.put(key, data, options).finally(() => {
      settled = true;
    });
    try {
      await within(work, signal);
    } catch (error) {
      if (settled) throw error;
      work.then(() => bucket.delete(key)).catch(() => {});
      return false;
    }
    return true;
  };
  // After a write was given up the same names are never written again, also
  // when the clearing fails: the late write removes itself, and the folder is
  // cleared later.
  const givenUp = () => refuse().catch(() => "refused" as const);
  // Only what can be checked here is kept. What is of both sides is not named before it is told apart.
  // Bodies come from a job of their own (`transferBody`).
  const { prior: _, ...rest } = head;
  const kept = {
    ...rest,
    parts: Object.fromEntries(
      Object.entries(head.parts).filter(
        ([name]) => isPart(name) && !waits(name) && name !== "body",
      ),
    ) as Head["parts"],
  };
  if (!validHead(kept)) return refuse();
  const files = filesOf(kept.parts);
  const sizes = new Map((await stored()).map((o) => [o.key, o.size]));
  // The record is whole by now: whatever is wrong with these, they are only left out.
  const done = async () => {
    let more = 0;
    for (const part of waiting ? WAITS : [])
      if (head.parts[part])
        try {
          const { packed: most } = partBytes(part);
          const signal = wait();
          const answer = await within(
            fetch(`/record/${part}/0`, { signal }),
            signal,
          );
          if (
            answer.status !== 200 ||
            Number(answer.headers.get("Content-Length")) > most
          ) {
            await answer.body?.cancel();
            continue;
          }
          const data = await readUpTo(answer, most, signal);
          if (!data) continue;
          const all = (await stored())
            .filter((o) => !isBody(o.key))
            .reduce((sum, o) => sum + o.size, more);
          if (all + data.byteLength > recordBytes) continue;
          const sent = await unpackPart(part, data, head);
          let kept = data;
          if (part === "tally") {
            const tally = sent as Tally;
            if (tally.list !== list.version) continue;
            // Both sides wait: nothing the list does not ask for goes along.
            if (!tally.keys.every((key) => named.has(key)))
              kept = await pack(listed(tally));
          }
          waiting?.(part, kept);
          more += kept.byteLength;
        } catch {
          // No answer, or not in form.
        }
    return "done" as const;
  };
  if (sizes.has(headKey(prefix))) return done();
  let total = 0;
  for (const f of files.slice(0, at))
    total += sizes.get(keyOfFile(prefix, f)) ?? 0;
  const stop = Math.min(files.length, at + step);
  for (const f of files.slice(at, stop)) {
    const signal = wait();
    const data = await takeFile(fetch, f, signal);
    if (!data) return refuse();
    total += data.byteLength;
    if (total > recordBytes) return refuse();
    let value: unknown;
    try {
      value = await unpackPart(f.part, data, kept);
    } catch {
      return refuse();
    }
    const other = needs[f.part];
    const made = other && kept.parts[other];
    if (other && made) {
      const n = PARTS[other].minutes ? f.n : 0;
      const of = { ...f, part: other, n, make: made.make };
      const file = await within(bucket.get(keyOfFile(prefix, of)), wait());
      if (!file) return refuse();
      const before = await within(file.arrayBuffer(), wait());
      try {
        const parts: Loaded = {
          [other]: { [n]: await unpackPart(other, before, kept) },
          [f.part]: { [f.n]: value },
        };
        checkParts(parts, kept);
      } catch {
        return refuse();
      }
    }
    if (!(await put(keyOfFile(prefix, f), data))) return givenUp();
  }
  if (stop < files.length) return stop;
  // A removal between two steps takes files the head would still name.
  const there = new Set((await stored()).map((o) => o.key));
  if (!files.every((f) => there.has(keyOfFile(prefix, f)))) return refuse();
  if (!(await put(headKey(prefix), JSON.stringify(kept)))) return givenUp();
  return done();
}

/** Null: more than a file may have, or none. Throws when nobody answered. */
async function takeFile(
  fetch: (path: string, init?: { signal?: AbortSignal }) => Promise<Response>,
  { part, n }: File,
  signal: AbortSignal,
) {
  const answer = await within(
    fetch(`/record/${part}/${n}`, { signal }),
    signal,
  );
  if (answer.status >= 500) {
    await answer.body?.cancel();
    throw new Error("No answer");
  }
  const { packed } = partBytes(part);
  if (
    answer.status !== 200 ||
    Number(answer.headers.get("Content-Length")) > packed
  ) {
    await answer.body?.cancel();
    return null;
  }
  return readUpTo(answer, packed, signal);
}

/** All bodies of a game, packed. The other parts have `recordBytes` for themselves. */
export const bodyBytes = 24 * 1024 ** 2;

/** The head with bodies in it. Nothing: they do not belong to this record. */
export function withBody(head: Head, body: Made): Head | undefined {
  const named = { ...head, parts: { ...head.parts, body } };
  return validHead(named) ? named : undefined;
}

/**
 * One step of a game's bodies, from file `at`, each checked against the places it stands on. A number: where to go on.
 * "refused": out of form, or somebody in `shut` is in it. What was stored stays, named by nothing, until `tidyBodies`.
 * It throws when the container or the bucket did not answer: the same step may be tried again, with the same files.
 */
export async function transferBody(
  bucket: R2Bucket,
  fetch: (path: string, init?: { signal?: AbortSignal }) => Promise<Response>,
  prefix: string,
  /** With the bodies in it, as `withBody` gives it. */
  head: Head,
  shut: ReadonlySet<number>,
  at: number,
  limit: AbortSignal,
): Promise<number | "done" | "refused"> {
  const wait = () => {
    limit.throwIfAborted();
    return AbortSignal.any([limit, AbortSignal.timeout(storeWait)]);
  };
  const { body, places, paths } = head.parts;
  if (!body || !places || !paths) return "refused";
  const files = filesOf({ body });
  const sizes = new Map(
    (await listRecord(bucket, prefix, wait)).map((o) => [o.key, o.size]),
  );
  const read = async (part: "places" | "paths", n: number, made: Made) => {
    const file = await within<R2ObjectBody | null>(
      bucket.get(recordKey(prefix, part, made.make, n, made.files)),
      wait(),
    );
    // The film went meanwhile: the Workshop says so when it is asked next.
    if (!file) throw new Error("The record lost a file");
    return unpackPart(part, await within(file.arrayBuffer(), wait()), head);
  };
  let total = 0;
  for (const f of files.slice(0, at)) {
    const size = sizes.get(keyOfFile(prefix, f));
    if (size === undefined) throw new Error("The record lost a file");
    total += size;
  }
  const ways = await read("paths", 0, paths);
  const stop = Math.min(files.length, at + step);
  for (const f of files.slice(at, stop)) {
    const data = await takeFile(fetch, f, wait());
    if (!data) return "refused";
    total += data.byteLength;
    if (total > bodyBytes) return "refused";
    const ground = await read("places", f.n, places);
    try {
      const value = await unpackPart("body", data, head);
      if ((value as BodyFile).rows.some((row) => shut.has(row.id)))
        return "refused";
      const parts: Loaded = {
        paths: { 0: ways },
        places: { [f.n]: ground },
        body: { [f.n]: value },
      };
      checkParts(parts, head);
    } catch {
      return "refused";
    }
    await within(bucket.put(keyOfFile(prefix, f), data, options), wait());
  }
  return stop < files.length ? stop : "done";
}

/**
 * Names bodies whose files all lie in the store, in one word: only where the head still is the one the job began with.
 * False: it is not, or a file went.
 */
export async function nameBody(
  bucket: R2Bucket,
  prefix: string,
  etag: string,
  body: Made,
): Promise<boolean> {
  const file = await within<R2ObjectBody | null>(bucket.get(headKey(prefix)));
  if (!file) return false;
  const head = await within(file.json<Head>());
  // The word before was written, and only its answer was lost.
  if (head.parts.body?.make === body.make) return true;
  const named = file.etag === etag ? withBody(head, body) : undefined;
  if (!named) return false;
  const there = new Set((await listRecord(bucket, prefix)).map((o) => o.key));
  // What they stand on. Another part may be written anew meanwhile, which is nothing to them.
  const { places, paths } = named.parts;
  const under = filesOf({ places, paths, body });
  if (!under.every((f) => there.has(keyOfFile(prefix, f)))) return false;
  return !!(await within(
    bucket.put(headKey(prefix), JSON.stringify(named), {
      ...options,
      onlyIf: { etagMatches: etag },
    }),
  ));
}

/** Says in the head that the skeletons of today's numbers were tried. It throws when the head was changed under it. */
export async function spendSkeletons(bucket: R2Bucket, prefix: string) {
  const file = await within<R2ObjectBody | null>(bucket.get(headKey(prefix)));
  if (!file) return;
  const head = await within(file.json<Head>());
  const versions = {
    places: 0,
    puck: 0,
    answers: 0,
    ...head.versions,
    skeletons: versionsNow().skeletons,
  };
  const put = await within(
    bucket.put(headKey(prefix), JSON.stringify({ ...head, versions }), {
      ...options,
      onlyIf: { etagMatches: file.etag },
    }),
  );
  if (!put) throw new Error("The record was changed");
}

/**
 * Takes bodies out of the head, then every file of them. Only those with the make `keep` stay, where the head names them.
 * It may run again at any time. It throws when the head was changed under it.
 */
export async function tidyBodies(
  bucket: R2Bucket,
  prefix: string,
  keep?: string,
) {
  const file = await within<R2ObjectBody | null>(bucket.get(headKey(prefix)));
  const head = file && (await within(file.json<Head>()));
  const body = head?.parts.body;
  if (file && head && body && body.make !== keep) {
    const { body: _, ...parts } = head.parts;
    const put = await within(
      bucket.put(headKey(prefix), JSON.stringify({ ...head, parts }), {
        ...options,
        onlyIf: { etagMatches: file.etag },
      }),
    );
    if (!put) throw new Error("The head changed");
  }
  const stay = new Set(
    body?.make === keep && body
      ? filesOf({ body }).map((f) => keyOfFile(prefix, f))
      : [],
  );
  const keys = (await listRecord(bucket, prefix))
    .map((o) => o.key)
    .filter((key) => isBody(key) && !stay.has(key));
  if (keys.length) await within(bucket.delete(keys));
}

/** Counted as it arrives: the length a sender states is not trusted. */
export async function readUpTo(
  { body }: Response,
  limit: number,
  signal: AbortSignal,
) {
  const chunks: Uint8Array[] = [];
  const reader = body?.getReader();
  let size = 0;
  while (reader) {
    const { done, value } = await within(reader.read(), signal);
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new Blob(chunks as Uint8Array<ArrayBuffer>[]).arrayBuffer();
}

export const options = {
  httpMetadata: { cacheControl: "private, no-store" },
};
