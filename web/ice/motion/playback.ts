import { createMotion } from "./pose";
import { sampler } from "./sample";
import { type Fit, newStance, type RawTrack, type Track } from "./stance";

type Path = { id: number; goalie: boolean; track: RawTrack };
type Prepared = { path: Path; poses: Track };
type Block = {
  start: number;
  pending: Path[];
  ready: Map<number, Prepared[]>;
};
type Job = { path: Path; block: Block };

// Bound both resident arrays and work between opportunities to reprioritize.
// Overlap absorbs the end conditions of the smoothing pass. A given time
// always uses its canonical block, regardless of seek direction.
const SECONDS = 8;
const GUARD = 2;
const first = ({ track }: Path) => track.from / track.rate;
const last = ({ track }: Path) =>
  (track.from + track.xyz.length - 1) / track.rate;

function clip(raw: RawTrack, start: number): RawTrack {
  const a = Math.max(0, (start - GUARD) * raw.rate - raw.from);
  const b = (start + SECONDS + GUARD) * raw.rate - raw.from + 1;
  return {
    rate: raw.rate,
    from: raw.from + a,
    xyz: raw.xyz.slice(a, b),
    how: raw.how?.slice(a, b),
    sure: raw.sure?.slice(a, b),
    skates: raw.skates?.slice(a, b),
    head: raw.head?.slice(a, b),
    skatesSure: raw.skatesSure?.slice(a, b),
    headSure: raw.headSure?.slice(a, b),
    anglesHow: raw.anglesHow?.slice(a, b),
    stick: raw.stick && {
      xyz: raw.stick.xyz.slice(a, b),
      how: raw.stick.how?.slice(a, b),
      sure: raw.stick.sure?.slice(a, b),
    },
  };
}

// The reader rebuilds a track when the next minute arrives, retaining the
// exact immutable sample objects for the previous minute. Keep the existing
// fit visible while extending it only if every supporting observation still
// belongs to that track. A moved cut, revoked page or new replay drops it.
function extendsFit(path: Path, next: Path, start: number) {
  const a = path.track,
    b = next.track;
  if (path.goalie !== next.goalie || a.rate !== b.rate) return false;
  const from = Math.max((start - GUARD) * a.rate, a.from);
  const to = Math.min(
    (start + SECONDS + GUARD) * a.rate + 1,
    a.from + a.xyz.length,
  );
  if (from < b.from || to > b.from + b.xyz.length) return false;
  for (let moment = from; moment < to; moment++) {
    const i = moment - a.from,
      j = moment - b.from;
    if (
      a.xyz[i] !== b.xyz[j] ||
      a.how?.[i] !== b.how?.[j] ||
      a.sure?.[i] !== b.sure?.[j] ||
      a.stick?.xyz[i] !== b.stick?.xyz[j] ||
      a.stick?.how?.[i] !== b.stick?.how?.[j] ||
      a.stick?.sure?.[i] !== b.stick?.sure?.[j] ||
      a.skates?.[i] !== b.skates?.[j] ||
      a.head?.[i] !== b.head?.[j] ||
      a.skatesSure?.[i] !== b.skatesSure?.[j] ||
      a.headSure?.[i] !== b.headSure?.[j] ||
      a.anglesHow?.[i] !== b.anglesHow?.[j]
    )
      return false;
  }
  return true;
}

const withStick = { stick: true },
  withoutStick = { stick: false };

export function createPlayback(
  binds: { skater: Float32Array; goalie: Float32Array },
  invalidate: () => void,
) {
  const skater = createMotion(binds.skater, false);
  const keeper = createMotion(binds.goalie, true);
  const stance = newStance();
  let paths: readonly Path[] = [];
  const blocks = new Map<number, Block>();
  let worker: Worker | undefined;
  let busy: Job | undefined;
  let current = -1;
  let closed = false;
  let priority: number | undefined;

  function close() {
    closed = true;
    paths = [];
    blocks.clear();
    busy = undefined;
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
      worker = undefined;
    }
  }

  function failed() {
    close();
    if (import.meta.env.DEV) console.warn("Motion fitting unavailable");
    invalidate();
  }

  function enqueue(start: number, t: number) {
    if (start < 0 || blocks.has(start)) return;
    const pending = paths.filter(
      (p) => first(p) < start + SECONDS && last(p) >= start,
    );
    const rank = (p: Path) => {
      if (last(p) < t) return SECONDS + t - last(p);
      if (first(p) > t) return first(p) - t;
      return priority === p.id ? -1 : 0;
    };
    pending.sort((a, b) => rank(a) - rank(b));
    blocks.set(start, { start, pending, ready: new Map() });
  }

  function pump() {
    if (!worker || busy) return;
    for (const start of [current, current + SECONDS, current - SECONDS]) {
      const block = blocks.get(start);
      const path = block?.pending.shift();
      if (!block || !path) continue;
      busy = { path, block };
      try {
        worker.postMessage({
          goalie: path.goalie,
          track: clip(path.track, start),
        });
      } catch {
        failed();
      }
      return;
    }
  }

  function receive({ data }: MessageEvent<Fit>) {
    const job = busy;
    busy = undefined;
    // A different set of minutes, seek or teardown invalidates outstanding
    // work. Identical path numbers on another replay are never sufficient.
    if (job && blocks.get(job.block.start) === job.block) {
      const { block, path } = job;
      const poses = sampler(data);
      if (poses) {
        const ready = block.ready.get(path.id) ?? [];
        const old = ready.findIndex((entry) => entry.path === path);
        if (old < 0) ready.push({ path, poses });
        else ready[old] = { path, poses };
        block.ready.set(path.id, ready);
        if (block.start === current) invalidate();
      }
    }
    pump();
  }

  function focus(t: number) {
    const start = Math.floor(t / SECONDS) * SECONDS;
    if (current === start || closed || !worker) return;
    current = start;
    for (const key of blocks.keys())
      if (Math.abs(key - start) > SECONDS) blocks.delete(key);
    enqueue(start, t);
    enqueue(start + SECONDS, start + SECONDS);
    pump();
  }

  return {
    set(tracks: readonly Path[], timeSec = 0, priorityId?: number) {
      if (closed) return;
      paths = tracks;
      const old = blocks.get(Math.floor(timeSec / SECONDS) * SECONDS);
      blocks.clear();
      current = -1;
      priority = priorityId;
      if (!tracks.length) return;
      if (!worker) {
        try {
          worker = new Worker(new URL("./prepare.worker.ts", import.meta.url), {
            type: "module",
          });
          worker.onmessage = receive;
          worker.onerror = failed;
          worker.onmessageerror = failed;
        } catch {
          failed();
          return;
        }
      }
      if (old) {
        enqueue(old.start, timeSec);
        const fresh = blocks.get(old.start);
        if (fresh)
          for (const path of fresh.pending) {
            const previous = old.ready
              .get(path.id)
              ?.find((entry) => extendsFit(entry.path, path, old.start));
            if (!previous) continue;
            const same = fresh.ready.get(path.id) ?? [];
            same.push({ path, poses: previous.poses });
            fresh.ready.set(path.id, same);
          }
      }
      focus(timeSec);
    },
    write(
      out: Float32Array,
      offset: number,
      id: number,
      timeSec: number,
      xFt: number,
      yFt: number,
      goalie?: boolean,
    ) {
      focus(timeSec);
      const candidates = blocks.get(current)?.ready.get(id);
      if (!candidates) return null;
      for (const { path, poses } of candidates) {
        if (goalie !== undefined && goalie !== path.goalie) continue;
        if (!poses.at(timeSec, stance, xFt, yFt)) continue;
        (path.goalie ? keeper : skater).write(out, offset, stance);
        return stance.stick ? withStick : withoutStick;
      }
      return null;
    },
    close,
  };
}
