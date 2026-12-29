import manifest from "../../../video/weights.json";
import { type Ask, stored } from "./places/lease";
import type { LiveNet } from "./places/networks";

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
  /** A network the job's list brought, that no release lists: its form is nothing without it. */
  learned?: true;
  /** The released file, sent because the one before it was refused. */
  floor?: true;
};
// The longest all the networks together may take to the container.
const patience = 30_000;
// To a place of our own each file has its own time: its size at 40 Mbit/s, and a start.
const perMs = 5_000;
const start = 5_000;
// The film program tries a form it does not know before it answers: 45 s at most.
const checkWait = 60_000;
export type Handover = {
  until: number;
  spent: number;
  tried: string[];
  /** Names as in `tried`: the film program refused the file, or the bucket lacks it. */
  refused?: string[];
  /** The networks that came over. The form of a learned one follows only then. */
  arrived?: string[];
};

/** The released networks, with those of the job's list in their place. */
export function liveWeights(
  of: Job,
  parts: Record<string, Part> = manifest,
  nets: LiveNet[] = [],
): Weight[] {
  return Object.entries(parts).flatMap(([part, { job, live, versions }]) => {
    const version = live && job === of ? versions[live] : undefined;
    if (!live || !version) return [];
    const { bytes, file, chip } = version;
    const net = nets.find((n) => n.part === part)?.net;
    if (net && net.sha256 !== live)
      return [{ part, file, ...net, learned: true as const }];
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
): Promise<"arrived" | "refused" | "lost"> {
  const found = bucket.get(sha256);
  const late = new Promise<null>((resolve) =>
    signal.addEventListener("abort", () => resolve(null)),
  );
  const object = await Promise.race([found, late]);
  if (!object) {
    // Let go of one that arrives after all.
    void found.then((o) => o?.body.cancel()).catch(() => {});
    // Nothing at all is the bucket's word; too late is the line's.
    return signal.aborted ? "lost" : "refused";
  }
  if (object.size !== bytes) {
    await object.body.cancel();
    return "refused";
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
  if (reply.ok) return "arrived";
  return reply.status === 400 ? "refused" : "lost";
}

/** The networks' forms for the chip, each under its part. */
const forms = (list: Weight[]): Weight[] =>
  list.flatMap(({ part, sha256, form, floor, learned }) =>
    form
      ? [
          {
            part,
            ...form,
            file: `${form.sha256}.coreml`,
            of: sha256,
            ...(floor && { floor }),
            ...(learned && { learned }),
          },
        ]
      : [],
  );
const isForm = ({ file }: Weight) => file.endsWith(".coreml");
// What `tried` keeps: a part's network and its form are sent once each.
const sent = (w: Weight) =>
  `${w.floor ? "floor:" : ""}${w.part}${isForm(w) ? ".coreml" : ""}`;

/** The files to send, in order. Once one of a part was refused, the released ones of that part follow. */
function files(
  list: Weight[],
  floor: Weight[],
  refused: string[],
  own: boolean,
): Weight[] {
  const back = (w: Weight): Weight | undefined => {
    if (refused.every((name) => name.split(".")[0] !== w.part)) return;
    const released = floor.find((f) => f.part === w.part);
    return released && released.sha256 !== w.sha256
      ? { ...released, floor: true }
      : undefined;
  };
  const networks = list.flatMap((w) => {
    const other = back(w);
    return other ? [w, other] : [w];
  });
  // A form is of one network: of the one that runs.
  return own
    ? [...networks, ...forms(list.map((w) => back(w) ?? w))]
    : networks;
}

/**
 * Hands the film program one more model file, and says whether to come back for
 * the next. A model that does not arrive never stops a review: the image's runs
 * instead. `save` keeps the file's name before it is sent, so none is sent twice.
 * A place of our own also gets the forms for the chip, after every network:
 * without one that network runs on processors. A refused file is noted, and where
 * `floor` names another for its part, that one goes instead.
 */
export async function handWeights(
  bucket: R2Bucket | undefined,
  fetch: (path: string, init: Ask) => Promise<Response>,
  state: Handover,
  save: () => unknown,
  list: Weight[],
  own = false,
  floor: Weight[] = [],
): Promise<boolean> {
  // On the way to a place of our own the files may take what the job has to spare.
  const left = (own ? state.spent : state.until) - Date.now();
  const all = files(list, floor, state.refused ?? [], own);
  // The program takes a learned network's form only where that network is there. A released one it knows from the
  // release, and runs the network of its image where the file did not come.
  const next = all.find(
    (w) =>
      !state.tried.includes(sent(w)) &&
      (!isForm(w) ||
        !w.learned ||
        state.arrived?.includes(sent(w).replace(".coreml", ""))),
  );
  if (!bucket || !next || left <= 0) return false;
  state.tried.push(sent(next));
  await save();
  const time = own
    ? Math.min(
        left,
        start + Math.ceil(next.bytes / perMs) + (isForm(next) ? checkWait : 0),
      )
    : left;
  let came: Awaited<ReturnType<typeof send>> = "lost";
  try {
    came = await send(bucket, fetch, next, AbortSignal.timeout(time));
  } catch {
    // The film program checks what it was given. Nothing here depends on it.
  }
  if (came === "arrived") {
    state.arrived = [...(state.arrived ?? []), sent(next)];
    await save();
  }
  if (came === "refused") {
    state.refused = [...(state.refused ?? []), sent(next)];
    await save();
  }
  if (came !== "arrived")
    console.log(
      isForm(next)
        ? "A form for the chip did not arrive."
        : "A network did not arrive.",
    );
  return true;
}
