import manifest from "../../../video/weights.json";
import { type Ask, stored } from "./places/lease";

/** Each kind of job runs its own networks, and is given no other. */
type Job = "review" | "bodies";
type Part = {
  job: string;
  live: string | null;
  versions: Record<string, { bytes: number; file: string }>;
};
export type Weight = {
  part: string;
  sha256: string;
  bytes: number;
  file: string;
};
// The longest all the files together may take.
const patience = 30_000;
export type Handover = { until: number; tried: string[] };

export function liveWeights(
  of: Job,
  parts: Record<string, Part> = manifest,
): Weight[] {
  return Object.entries(parts).flatMap(([part, { job, live, versions }]) => {
    const version = live && job === of ? versions[live] : undefined;
    return live && version
      ? [{ part, sha256: live, bytes: version.bytes, file: version.file }]
      : [];
  });
}

/**
 * One time limit for every file of a job, and never more than half of what
 * the job has to spare over the least time it needs.
 */
export function handover(spare: number): Handover {
  const allowed = Math.max(0, Math.min(patience, spare / 2));
  return { until: Date.now() + allowed, tried: [] };
}

async function send(
  bucket: R2Bucket,
  fetch: (path: string, init: Ask) => Promise<Response>,
  { part, sha256, bytes, file }: Weight,
  signal: AbortSignal,
) {
  const found = bucket.get(sha256);
  const late = new Promise<null>((resolve) =>
    signal.addEventListener("abort", () => resolve(null)),
  );
  const object = await Promise.race([found, late]);
  if (!object) {
    // Let go of one that arrives after all.
    void found.then((o) => o?.body.cancel()).catch(() => {});
    return;
  }
  if (object.size !== bytes) return object.body.cancel();
  const reply = await fetch(`/weights/${sha256}`, {
    method: "PUT",
    headers: {
      "Content-Length": String(bytes),
      "Content-Type": "application/octet-stream",
      "X-Hone-Part": part,
      "X-Hone-File": file,
    },
    body: stored(bucket, sha256, object, sha256),
    signal,
  });
  await reply.body?.cancel();
}

/**
 * Hands the container one more model file, and says whether to come back for the
 * next. A model that does not arrive never stops a review: the image's runs
 * instead. `save` keeps the part's name before it is sent, so none is sent twice.
 */
export async function handWeights(
  bucket: R2Bucket | undefined,
  fetch: (path: string, init: Ask) => Promise<Response>,
  state: Handover,
  save: () => unknown,
  list: Weight[],
): Promise<boolean> {
  const left = state.until - Date.now();
  const next = list.find(({ part }) => !state.tried.includes(part));
  if (!bucket || !next || left <= 0) return false;
  state.tried.push(next.part);
  await save();
  try {
    await send(bucket, fetch, next, AbortSignal.timeout(left));
  } catch {
    // The container checks what it was given. Nothing here depends on it.
  }
  return true;
}
