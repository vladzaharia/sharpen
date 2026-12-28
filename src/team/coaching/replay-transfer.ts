import { sha256Hex } from "../../sha256";
import { expectVideo, scoutVideos } from "./evidence";
import type { Dispatch } from "./jobs";
import { type Ask, stored } from "./places/lease";
import { keysForRecord } from "./record/store";
import {
  contextSeconds,
  manifestBytes,
  mapBytes,
  movieBytes,
  type ReplayManifest,
  type ReplayTick,
  replayPartLimit,
  validReplayManifest,
  validReplayMap,
} from "./replay-format";
import { type ReplayHighlight, validHighlights } from "./replay-highlights";
import { puckBytes, type ReplayPuckPath, validPuckPaths } from "./replay-puck";
import {
  appendSightings,
  findSightings,
  type Sighting,
  sightingBytes,
  validSightings,
} from "./replay-sightings";
import { archivePrefix } from "./replays";
import { replayStillBytes, validStills } from "./stills";
import type { ReviewedClip } from "./video-api";
export type ReplayStored = {
  parts: number;
  mapped: boolean;
  master?: true;
  // The game's record lies beside it.
  record?: true;
};
export type Transfer = ReplayStored & {
  version: string;
  next: number;
  bytes: number;
  sightings?: Sighting[];
  // Bounded, validated jump times from this recording's published map.
  ice?: Sighting[];
  iceConflicts?: number[];
  published?: true;
  // A master that grows: for each whole half hour, the parts through its last,
  // and the bytes of those once they are stored.
  halves?: number[];
  sizes?: number[];
  // The most parts it ever named: a write of one can still land after a rewind.
  reach?: number;
};
export class DeliveryError extends Error {}
// Only transport failures are retryable. Malformed processor output is terminal.
export async function delivery<T>(send: () => Promise<T>) {
  try {
    return await send();
  } catch {
    throw new DeliveryError();
  }
}
export function ready(transfer?: Transfer): ReplayStored | undefined {
  if (!transfer?.published) return;
  const { parts, mapped, master, record } = transfer;
  return {
    parts,
    mapped,
    ...(master && { master }),
    ...(record && { record }),
  };
}
export function masterIndex(replay: ReplayManifest): ReplayManifest {
  return {
    version: replay.version,
    seconds: replay.seconds,
    parts: replay.parts.map(({ start, seconds }) => ({ start, seconds })),
  };
}
type Result = {
  replay?: ReplayManifest;
  clips: ReviewedClip[];
  source?: number[];
};
const privateOptions = (contentType: string) => ({
  httpMetadata: { contentType, cacheControl: "private, no-store" },
});

export function keysForReplay(prefix: string, entry?: ReplayStored): string[] {
  if (
    !entry ||
    !Number.isSafeInteger(entry.parts) ||
    entry.parts < 1 ||
    entry.parts > replayPartLimit
  )
    return [];
  const keys = [prefix + (entry.master ? "master.json" : "index.json")];
  if (!entry.master && prefix.startsWith("replays/"))
    keys.push(
      `${prefix}highlights.json`,
      `${prefix}stills.json`,
      `${prefix}stills.bin`,
    );
  // Cleanup can run after a failed publication, without a sidecar receipt.
  // A retained raw master must never keep a discarded map's sightings.
  if (entry.mapped && !entry.master && prefix.startsWith("replays/"))
    keys.push(`${prefix}sightings.json`, `${prefix}puck.json`);
  // Without its head only the head can be named. The rest goes by the folder.
  if (entry.record) keys.push(...keysForRecord(prefix));
  for (let i = 0; i < entry.parts; i++) {
    keys.push(`${prefix + i}.mp4`);
    if (entry.mapped) keys.push(`${prefix + i}.json`);
  }
  return keys;
}
/** Takes the sweater numbers out of the files of a film whose record is kept: the Workshop's table has them. A file
 * that was removed meanwhile is not written again, and a second run changes nothing. */
export async function stripNumbers(
  bucket: R2Bucket,
  prefix: string,
  parts: number,
) {
  await bucket.delete(`${prefix}sightings.json`);
  for (let start = 0; start < parts; start += 6)
    await Promise.all(
      Array.from({ length: Math.min(6, parts - start) }, async (_, i) => {
        const key = `${prefix}${start + i}.json`;
        // A part without a map has no file. The others were checked when stored.
        const file = await bucket.get(key);
        if (!file) return;
        const ticks = await file.json<ReplayTick[]>();
        let found = false;
        for (const tick of ticks)
          for (const spot of tick[4] ?? [])
            if (spot.length === 15 && spot[14] !== null) {
              spot[14] = null;
              found = true;
            }
        if (found)
          await bucket.put(key, JSON.stringify(ticks), {
            ...privateOptions("application/json"),
            onlyIf: { etagMatches: file.etag },
          });
      }),
    );
}
export const stillsWait = 15_000;
// Throws only when the film could not be read or written in time.
export async function copyStills(
  bucket: R2Bucket,
  fetch: (path: string, init?: { signal?: AbortSignal }) => Promise<Response>,
  path: string,
  key: string,
  limit: number,
  valid: (bytes: number) => boolean,
): Promise<boolean> {
  const pack = await fetch(path, { signal: AbortSignal.timeout(stillsWait) });
  const bytes = Number(pack.headers.get("Content-Length"));
  if (
    pack.status !== 200 ||
    !pack.body ||
    !Number.isSafeInteger(bytes) ||
    bytes < 1 ||
    bytes > limit ||
    !valid(bytes)
  ) {
    await pack.body?.cancel();
    return false;
  }
  await bucket.put(key, pack.body, privateOptions("application/octet-stream"));
  return true;
}

export async function clearFilm(bucket: R2Bucket, paths: string[]) {
  for (let start = 0; start < paths.length; start += 500)
    await bucket.delete(paths.slice(start, start + 500));
}

function checkWindow(
  job: Dispatch,
  manifest: ReplayManifest,
  clips: ReviewedClip[],
) {
  expectVideo(
    !job.previous &&
      (["game", "playoff", "scrimmage"].includes(job.kind) ||
        (job.kind === "practice" &&
          job.level === "own" &&
          job.request.sessionKind === "stick-puck")) &&
      job.endsAt - job.startsAt === manifest.seconds,
  );
  if (job.level === "own") return;
  expectVideo(job.kind !== "scrimmage");
  const windows = clips
    .filter(
      (c) =>
        c.angle === "rink" &&
        c.reads.length &&
        c.score >= 75 &&
        c.at >= 0 &&
        c.at < manifest.seconds &&
        c.start <= c.at &&
        c.end >= c.at &&
        c.end - c.start <= 60,
    )
    .map(
      (c) =>
        [
          Math.max(0, c.start - contextSeconds),
          Math.min(manifest.seconds, c.end + contextSeconds),
        ] as const,
    );
  for (const p of manifest.parts) {
    const end = p.start + p.seconds;
    // No portion may cross a permission boundary. It is safe to share a
    // stored part between two windows only when both cover the entire part.
    let belongs = false;
    for (const [a, b] of windows) {
      if (p.start >= b - 1e-6 || end <= a + 1e-6) continue;
      expectVideo(p.start >= a - 1e-6 && end <= b + 1e-6);
      belongs = true;
    }
    expectVideo(belongs);
  }
}

// Keep the original part numbers only for reading from the processor. A
// discarded finding and all of its unshared context are never copied to R2.
export function forStorage(job: Dispatch, result: Result) {
  const { clips, replay } = result;
  if (job.level === "own") {
    const seconds = job.endsAt - job.startsAt;
    return {
      clips: clips.filter(
        (c) => c.start >= 0 && c.end <= seconds && c.at >= 0 && c.at < seconds,
      ),
      replay,
      source: undefined,
    };
  }
  const retained = scoutVideos(clips, job.endsAt - job.startsAt);
  if (!replay || !retained.length)
    return { clips: retained, replay: undefined, source: undefined };
  expectVideo(validReplayManifest(replay));
  // Reject out-of-scope processor output even if only a subset will be shown.
  checkWindow(job, replay, clips);
  const source: number[] = [];
  const parts = replay.parts.filter((part, index) => {
    const keep = retained.some(
      (c) =>
        part.start >= c.start - contextSeconds - 1e-6 &&
        part.start + part.seconds <= c.end + contextSeconds + 1e-6,
    );
    if (keep) source.push(index);
    return keep;
  });
  return {
    clips: retained,
    replay: parts.length ? { ...replay, parts } : undefined,
    source,
  };
}

export function startTransfer(
  job: Dispatch,
  result: Result,
  current?: Transfer,
): Transfer | undefined {
  const { replay, clips } = result;
  if (replay === undefined) {
    expectVideo(!current);
    return;
  }
  expectVideo(validReplayManifest(replay));
  checkWindow(job, replay, clips);
  const encoded = new TextEncoder().encode(JSON.stringify(replay));
  expectVideo(encoded.byteLength <= manifestBytes);
  const version = sha256Hex(
    new TextEncoder().encode(
      JSON.stringify([job.id, replay, clips, result.source]),
    ),
  );
  if (current) {
    expectVideo(current.version === version);
    return current;
  }
  return {
    version,
    next: 0,
    parts: replay.parts.length,
    mapped: !!replay.lens,
    bytes: 0,
  };
}

/** A master that a program reports half hour by half hour. Parts and half hours it reported before never change. */
export function growTransfer(
  job: Dispatch,
  replay: ReplayManifest,
  halves: number[],
  current?: Transfer,
): Transfer {
  const all = startTransfer(job, { replay, clips: [] });
  expectVideo(
    all &&
      Array.isArray(halves) &&
      halves.length > 0 &&
      halves.length <= job.quote.downloads &&
      halves.at(-1) === all.parts &&
      halves.every(
        (end, i) => Number.isSafeInteger(end) && end > (halves[i - 1] ?? 0),
      ),
  );
  if (!current) return { ...all, master: true, halves, reach: all.parts };
  expectVideo(current.halves?.every((end, i) => halves[i] === end));
  startTransfer(
    job,
    {
      replay: { ...replay, parts: replay.parts.slice(0, current.parts) },
      clips: [],
    },
    current,
  );
  Object.assign(current, {
    version: all.version,
    parts: all.parts,
    halves,
    reach: Math.max(current.reach ?? current.parts, all.parts),
  });
  return current;
}

const masterPath = (job: Dispatch) =>
  `${archivePrefix(job.guildId, job.teamId, job.id, true)}master.json`;
/** The master as stored, whole or still growing. */
async function storedMaster(
  bucket: R2Bucket,
  job: Dispatch,
  parts: number,
): Promise<ReplayManifest | undefined> {
  const stored = await delivery(async () =>
    (await bucket.get(masterPath(job)))?.json<
      ReplayManifest & { more?: true }
    >(),
  );
  if (!stored) return;
  const { more: _, ...index } = stored;
  if (!validReplayManifest(index) || index.parts.length < parts) return;
  return { ...index, parts: index.parts.slice(0, parts) };
}
const growing = (index: ReplayManifest) =>
  JSON.stringify({ ...masterIndex(index), more: true });

/** Takes a master back to the last half hour that is stored whole. False when there is none. */
export async function rewindMaster(
  bucket: R2Bucket,
  job: Dispatch,
  transfer: Transfer,
): Promise<boolean> {
  const halves = transfer.halves?.filter((end) => end <= transfer.next) ?? [];
  const end = halves.at(-1);
  const bytes = transfer.sizes?.[halves.length - 1];
  if (!end || bytes === undefined) return false;
  if (end === transfer.parts) return true;
  const index = await storedMaster(bucket, job, end);
  const version =
    index && startTransfer(job, { replay: index, clips: [] })?.version;
  if (!index || !version) return false;
  // The index first: it never names a part that is gone.
  await delivery(() =>
    bucket.put(
      masterPath(job),
      growing(index),
      privateOptions("application/json"),
    ),
  );
  const prefix = archivePrefix(job.guildId, job.teamId, job.id, true);
  await delivery(() =>
    bucket.delete(
      Array.from(
        { length: transfer.parts - end },
        (_, i) => `${prefix}${end + i}.mp4`,
      ),
    ),
  );
  Object.assign(transfer, {
    version,
    parts: end,
    next: end,
    bytes,
    halves,
    sizes: transfer.sizes?.slice(0, halves.length),
  });
  return true;
}

/** Hands stored parts to a film program that begins again: at most four a call and at once, from the first it lacks. */
export async function sendFilm(
  bucket: R2Bucket,
  fetch: (path: string, init?: Ask) => Promise<Response>,
  job: Dispatch,
  halves: number[],
  given: number,
  have: number,
) {
  const index = await storedMaster(bucket, job, given);
  expectVideo(index);
  const prefix = archivePrefix(job.guildId, job.teamId, job.id, true);
  const send = async (n: number) => {
    const part = index.parts[n];
    const half = halves.findIndex((end) => n < end);
    const key = `${prefix}${n}.mp4`;
    const movie = await delivery(() => bucket.get(key));
    expectVideo(part && half >= 0 && movie);
    const r = await delivery(() =>
      fetch(`/film/${n}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Length": String(movie.size),
          "X-Hone-Block": String(half),
          "X-Hone-At": part.start.toFixed(6),
          "X-Hone-Seconds": part.seconds.toFixed(6),
          ...(halves[half] === n + 1 && { "X-Hone-Last": "1" }),
        },
        body: stored(bucket, key, movie),
      }),
    );
    await r.body?.cancel();
    // 409 is also the answer while the program still takes this part.
    if (r.status >= 500 || r.status === 409) throw new DeliveryError();
    expectVideo(r.status === 204);
  };
  const sent = await Promise.allSettled(
    Array.from({ length: Math.min(4, given - have) }, (_, i) => send(have + i)),
  );
  for (const one of sent) if (one.status === "rejected") throw one.reason;
}

/** Where each half hour of the stored parts lies in the game. */
export async function filmBlocks(
  bucket: R2Bucket,
  job: Dispatch,
  halves: number[],
) {
  const index = await storedMaster(bucket, job, halves.at(-1) ?? 0);
  expectVideo(index);
  return halves.map((end, i) => {
    const first = index.parts[halves[i - 1] ?? 0];
    const last = index.parts[end - 1];
    expectVideo(first && last);
    return {
      offset: first.start,
      seconds: last.start + last.seconds - first.start,
    };
  });
}

async function file(
  fetch: (path: string) => Promise<Response>,
  name: string,
  limit: number,
) {
  const r = await delivery(() => fetch(`/replay/${name}`));
  if (r.status >= 500) {
    await r.body?.cancel();
    throw new DeliveryError();
  }
  const n = Number(r.headers.get("Content-Length"));
  expectVideo(
    r.status === 200 &&
      r.body &&
      Number.isSafeInteger(n) &&
      n > 0 &&
      n <= limit,
  );
  return { body: r.body, bytes: n };
}

export async function transferParts(
  bucket: R2Bucket,
  fetch: (path: string) => Promise<Response>,
  job: Dispatch,
  index: ReplayManifest,
  transfer: Transfer,
  source?: number[],
  saved?: Transfer,
  highlights?: ReplayHighlight[],
  puckPaths?: ReplayPuckPath[],
  stills?: unknown,
): Promise<boolean> {
  const prefix = archivePrefix(
    job.guildId,
    job.teamId,
    job.id,
    job.level === "own",
  );
  if (saved) {
    expectVideo(job.level === "own" && saved.master === true);
    // A master still growing when the job ended holds the first parts only.
    const first = masterIndex(index);
    first.parts = first.parts.slice(0, saved.parts);
    startTransfer(job, { replay: first, clips: [] }, saved);
  }
  if (transfer.published) return true;
  const collect =
    job.level === "own" && !transfer.master && transfer.mapped && !!index.lens;
  const stop = Math.min(
    transfer.parts,
    transfer.next + (saved?.published ? 12 : 4),
  );
  // More half hours of a growing master are still to come.
  const more =
    !!transfer.halves && transfer.halves.length < job.quote.downloads;
  for (; transfer.next < stop; transfer.next++) {
    const part = transfer.next;
    const original = source?.[part] ?? part;
    let sightings: Sighting[] | undefined;
    if (transfer.mapped && !index.parts[part]?.plain) {
      const name = `${part}.json`;
      const motion = await file(fetch, `${original}.json`, mapBytes);
      const bytes = await delivery(() =>
        new Response(motion.body).arrayBuffer(),
      );
      expectVideo(bytes.byteLength === motion.bytes);
      const data: unknown = JSON.parse(
        new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(
          bytes,
        ),
      );
      const span = index.parts[part];
      expectVideo(span && validReplayMap(data, span));
      if (collect) {
        const conflicts = job.request.sessionId
          ? new Set(transfer.iceConflicts)
          : undefined;
        sightings = findSightings(data, span, conflicts, index.view);
        if (conflicts?.size) transfer.iceConflicts = [...conflicts];
      }
      await delivery(() =>
        bucket.put(
          prefix + name,
          JSON.stringify(data),
          privateOptions("application/json"),
        ),
      );
    }
    if (!saved || part >= saved.next) {
      const name = `${part}.mp4`;
      const movie = await file(fetch, `${original}.mp4`, movieBytes);
      expectVideo(
        (saved?.bytes ?? 0) + transfer.bytes + movie.bytes <= 6 * 1024 ** 3,
      );
      await delivery(() =>
        bucket.put(prefix + name, movie.body, privateOptions("video/mp4")),
      );
      transfer.bytes += movie.bytes;
    }
    // Advance both the cursor and the bounded list only after the entire
    // part succeeds, including when the master already owns its movie.
    if (sightings?.length)
      transfer.sightings = appendSightings(transfer.sightings ?? [], sightings);
    const half = transfer.halves?.indexOf(part + 1) ?? -1;
    if (half >= 0) {
      transfer.sizes ??= [];
      transfer.sizes[half] = transfer.bytes;
      // The index grows by whole half hours only. Its last form is written below.
      if (more || part + 1 < transfer.parts)
        await delivery(() =>
          bucket.put(
            `${prefix}master.json`,
            growing({ ...index, parts: index.parts.slice(0, part + 1) }),
            privateOptions("application/json"),
          ),
        );
    }
  }
  if (transfer.next !== transfer.parts) return false;
  if (more) return true;
  if (
    job.level === "own" &&
    job.kind !== "practice" &&
    !transfer.master &&
    highlights?.length &&
    validHighlights(highlights, index)
  ) {
    await delivery(() =>
      bucket.put(
        `${prefix}highlights.json`,
        JSON.stringify(highlights),
        privateOptions("application/json"),
      ),
    );
    if (stills !== undefined)
      try {
        const copied = await copyStills(
          bucket,
          fetch,
          "/stills/replay",
          `${prefix}stills.bin`,
          replayStillBytes,
          (bytes) =>
            validStills(stills, bytes, 0, index.seconds, 2 * highlights.length),
        );
        // Written last: the list never names a pack that is not there.
        if (copied)
          await bucket.put(
            `${prefix}stills.json`,
            JSON.stringify(stills),
            privateOptions("application/json"),
          );
      } catch {}
  }
  if (collect) {
    // Independent of the two-reader event gate. This is a measured layer
    // on the selected camera only, never a goal, a pass or puck ownership.
    if (
      job.kind !== "practice" &&
      puckPaths?.length &&
      validPuckPaths(puckPaths, index)
    ) {
      const paths = JSON.stringify(puckPaths);
      if (paths.length <= puckBytes) {
        await delivery(() =>
          bucket.put(
            `${prefix}puck.json`,
            paths,
            privateOptions("application/json"),
          ),
        );
      }
    }
    const path = `${prefix}sightings.json`;
    // Valid tuples contain only bounded integers, brackets and commas.
    const items = transfer.sightings;
    const json =
      items?.length && validSightings(items, index)
        ? JSON.stringify(items)
        : undefined;
    if (json && json.length <= sightingBytes) {
      await delivery(() =>
        bucket.put(path, json, privateOptions("application/json")),
      );
      if (job.request.sessionId) transfer.ice = items;
    } else {
      // An eviction may have lost the acknowledgement of an earlier write.
      await delivery(() => bucket.delete(path));
    }
  }
  await delivery(() =>
    bucket.put(
      prefix + (transfer.master ? "master.json" : "index.json"),
      JSON.stringify(index),
      privateOptions("application/json"),
    ),
  );
  delete transfer.sightings;
  transfer.published = true;
  return true;
}
