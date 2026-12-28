import manifest from "../../../video/weights.json";
import { type Ask, stored } from "./places/lease";

/** Each kind of job runs its own networks, and is given no other. */
type Job = "review" | "bodies";
type Part = {
  job: string;
  live: string | null;
  versions: Record<string, { bytes: number; file: string; chip?: Form }>;
};
/** A network's form for Apple's chip, for a place of our own that has one. */
type Form = { sha256: string; bytes: number };
export type Weight = {
  part: string;
  sha256: string;
  bytes: number;
  file: string;
  /** The form of this network. `weights.json` calls it `chip`. */
  form?: Form;
  /** On a form as it is sent: the hash of its network. */
  of?: string;
};
// The longest all the networks together may take to the container.
const patience = 30_000;
// To a place of our own each file has its own time: its size at 40 Mbit/s, and a start.
const perMs = 5_000;
const start = 5_000;
export type Handover = { until: number; spent: number; tried: string[] };

export function liveWeights(
  of: Job,
  parts: Record<string, Part> = manifest,
): Weight[] {
  return Object.entries(parts).flatMap(([part, { job, live, versions }]) => {
    const version = live && job === of ? versions[live] : undefined;
    if (!live || !version) return [];
    const { bytes, file, chip } = version;
    return [{ part, sha256: live, bytes, file, ...(chip && { form: chip }) }];
  });
}

/**
 * One time limit for every file of a job, and never more than half of what
 * the job has to spare over the least time it needs.
 */
export function handover(spare: number): Handover {
  const allowed = Math.max(0, Math.min(patience, spare / 2));
  const now = Date.now();
  return { until: now + allowed, spent: now + Math.max(0, spare), tried: [] };
}

async function send(
  bucket: R2Bucket,
  fetch: (path: string, init: Ask) => Promise<Response>,
  { part, sha256, bytes, file, of }: Weight,
  signal: AbortSignal,
): Promise<boolean> {
  const found = bucket.get(sha256);
  const late = new Promise<null>((resolve) =>
    signal.addEventListener("abort", () => resolve(null)),
  );
  const object = await Promise.race([found, late]);
  if (!object) {
    // Let go of one that arrives after all.
    void found.then((o) => o?.body.cancel()).catch(() => {});
    return false;
  }
  if (object.size !== bytes) {
    await object.body.cancel();
    return false;
  }
  const reply = await fetch(`/weights/${sha256}`, {
    method: "PUT",
    headers: {
      "Content-Length": String(bytes),
      "Content-Type": "application/octet-stream",
      "X-Hone-Part": part,
      "X-Hone-File": file,
      ...(of && { "X-Hone-Of": of }),
    },
    body: stored(bucket, sha256, object, sha256),
    signal,
  });
  await reply.body?.cancel();
  return reply.ok;
}

/** The networks' forms for the chip, each under its part. */
const forms = (list: Weight[]): Weight[] =>
  list.flatMap(({ part, sha256, form }) =>
    form ? [{ part, ...form, file: `${form.sha256}.coreml`, of: sha256 }] : [],
  );
const isForm = ({ file }: Weight) => file.endsWith(".coreml");
// What `tried` keeps: a part's network and its form are sent once each.
const sent = (w: Weight) => (isForm(w) ? `${w.part}.coreml` : w.part);

/**
 * Hands the film program one more model file, and says whether to come back for
 * the next. A model that does not arrive never stops a review: the image's runs
 * instead. `save` keeps the file's name before it is sent, so none is sent twice.
 * A place of our own also gets the forms for the chip, after every network:
 * without one that network runs on processors.
 */
export async function handWeights(
  bucket: R2Bucket | undefined,
  fetch: (path: string, init: Ask) => Promise<Response>,
  state: Handover,
  save: () => unknown,
  list: Weight[],
  own = false,
): Promise<boolean> {
  // On the way to a place of our own the files may take what the job has to spare.
  const left = (own ? state.spent : state.until) - Date.now();
  const all = own ? [...list, ...forms(list)] : list;
  const next = all.find((w) => !state.tried.includes(sent(w)));
  if (!bucket || !next || left <= 0) return false;
  state.tried.push(sent(next));
  await save();
  const time = own
    ? Math.min(left, start + Math.ceil(next.bytes / perMs))
    : left;
  let arrived = false;
  try {
    arrived = await send(bucket, fetch, next, AbortSignal.timeout(time));
  } catch {
    // The film program checks what it was given. Nothing here depends on it.
  }
  if (!arrived)
    console.log(
      isForm(next)
        ? "A form for the chip did not arrive."
        : "A network did not arrive.",
    );
  return true;
}
