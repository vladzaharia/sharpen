// A game's record beside its film: taken from the container a few files a step,
// each checked before it is stored, the head last. One that fails leaves nothing.

import {
  checkParts,
  type Head,
  headKey,
  isPart,
  type Loaded,
  PARTS,
  type PartName,
  partBytes,
  recordBytes,
  recordKey,
  unpackPart,
  validHead,
} from "./form";

const step = 24;
/** How long one file, or one word with the bucket, may take. */
export const storeWait = 15_000;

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
const filesOf = (parts: Head["parts"]): File[] =>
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

/** The part each of these must fit, at the same number. */
const needs: Partial<Record<PartName, PartName>> = {
  movement: "places",
  shifts: "paths",
};

/**
 * One step, from file `at`. A number: where to go on. It throws when the
 * container or the bucket did not answer, and the same step may be tried again.
 * "refused": the record is wrong, and nothing of it is left.
 */
export async function transferRecord(
  bucket: R2Bucket,
  fetch: (path: string, init?: RequestInit) => Promise<Response>,
  prefix: string,
  head: Head,
  at: number,
): Promise<number | "done" | "refused"> {
  const root = headKey(prefix).slice(0, -"head.json".length);
  const stored = async () =>
    (await within(bucket.list({ prefix: root }))).objects;
  const refuse = async () => {
    const keys = (await stored()).map((o) => o.key);
    if (keys.length) await within(bucket.delete(keys));
    return "refused" as const;
  };
  // Only what can be checked here is kept.
  const { prior: _, ...rest } = head;
  const kept = {
    ...rest,
    parts: Object.fromEntries(
      Object.entries(head.parts).filter(([name]) => isPart(name)),
    ) as Head["parts"],
  };
  if (!validHead(kept)) return refuse();
  const files = filesOf(kept.parts);
  const sizes = new Map((await stored()).map((o) => [o.key, o.size]));
  if (sizes.has(headKey(prefix))) return "done";
  let total = 0;
  for (const f of files.slice(0, at))
    total += sizes.get(keyOfFile(prefix, f)) ?? 0;
  const stop = Math.min(files.length, at + step);
  for (const f of files.slice(at, stop)) {
    const signal = AbortSignal.timeout(storeWait);
    const answer = await within(
      fetch(`/record/${f.part}/${f.n}`, { signal }),
      signal,
    );
    if (answer.status >= 500) {
      await answer.body?.cancel();
      throw new Error("No answer");
    }
    const length = Number(answer.headers.get("Content-Length"));
    if (answer.status !== 200 || !(length <= partBytes(f.part).packed)) {
      await answer.body?.cancel();
      return refuse();
    }
    const data = await within(answer.arrayBuffer(), signal);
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
      const file = await within(
        bucket.get(keyOfFile(prefix, { ...f, part: other, make: made.make })),
      );
      if (!file) return refuse();
      const before = await within(file.arrayBuffer());
      try {
        const parts: Loaded = {
          [other]: { [f.n]: await unpackPart(other, before, kept) },
          [f.part]: { [f.n]: value },
        };
        checkParts(parts, kept);
      } catch {
        return refuse();
      }
    }
    await within(bucket.put(keyOfFile(prefix, f), data, options));
  }
  if (stop < files.length) return stop;
  await within(bucket.put(headKey(prefix), JSON.stringify(kept), options));
  return "done";
}

const options = {
  httpMetadata: { cacheControl: "private, no-store" },
};
