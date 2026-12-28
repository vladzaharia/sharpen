import type { Dispatch } from "../jobs";
import type { WorkState } from "./doors";
import { leaves, limits, offerWait } from "./lease";
import type { StopWord } from "./report";

const minute = 60_000;
/** A place that has not asked for this long, three asks, is not there. */
const gone = 90_000;
/** A 75 minute film at Cloudflare, with room: five minutes measured give 95 without the rest of a job. */
const atContainer = 180 * minute;
/** `own` is waited for when the game it reads has at most this long left, at this much for each minute of film. */
const longestWait = 45 * minute;
/** Nor once it is this far past its expected end. */
const longestOverrun = 10 * minute;
const ownPace = 0.65;

export type Choice =
  | { place: "own"; package: string }
  | { place: "container" }
  /** Not stored: the runner asks again. */
  | { place: "wait" };
type Job = Pick<Dispatch, "request" | "previous" | "startsAt" | "endsAt">;
export type Choosing = {
  choose(token: string, job: Job, deadline: number): Choice;
  free(token: string): void;
};

/** What a job was told, kept until its end. At most one holds `own`, `since` then and with this much film. */
type Chosen = Record<
  string,
  { own: boolean; until: number; since: number; film: number }
>;

/**
 * Which place reads a job. The choice is stored, so a coordinator that starts again still hands `own` to its runner.
 * The last ask is not: until the place asks again, no new job gets `own`.
 */
export class Places {
  #storage: DurableObjectStorage;
  #package: string;
  /** Forgotten once a runner is named: the `free` that took a job says nothing of the next. */
  #asked?: { at: number; free: boolean };
  #paused = false;
  #refused = false;
  /** When `own` was let go and has not asked since. */
  #freed?: number;
  /** When a job was last told to wait for `own`, or this object started: one may be waiting from before. */
  #waited = Date.now();
  constructor(storage: DurableObjectStorage, current: string) {
    this.#storage = storage;
    this.#package = current;
  }
  #chosen(): Chosen {
    const now = Date.now();
    return Object.fromEntries(
      Object.entries(this.#storage.kv.get<Chosen>("chosen") ?? {}).filter(
        ([, { until }]) => until > now,
      ),
    );
  }
  /** Whose job holds `own`. */
  holder(): string | undefined {
    return Object.entries(this.#chosen()).find(([, { own }]) => own)?.[0];
  }
  /** Since when `own` has its job; undefined while it has none. */
  reading(): number | undefined {
    return Object.values(this.#chosen()).find(({ own }) => own)?.since;
  }
  /** It asked for work a moment ago, and no job has it. */
  idle(): boolean {
    const asked = this.#asked;
    return !this.holder() && !!asked?.free && Date.now() - asked.at <= gone;
  }
  /** A job was told to wait a moment ago: it asks again, and `own` is for it. */
  awaited(): boolean {
    return Date.now() - this.#waited <= gone;
  }
  /** The run of the night gives way: until that is over, a job waits for `own`. */
  yielding() {
    this.#freed = Date.now();
  }
  /** Whether the place was there. It asks again within seconds, so to a job it is free. */
  yielded(there: boolean) {
    this.#asked = there ? { at: Date.now(), free: true } : this.#asked;
    if (!there) this.#freed = undefined;
  }
  /** Under `none`, and to a courier that is too old, no job goes. `night` has `own` while no job does. */
  work(
    { state, package: has }: { state: WorkState; package: string | null },
    refused = false,
    night?: string,
  ) {
    this.#refused = refused;
    // A place with another package cannot take a job, so none is kept for it.
    // To a job a spare place is free: it gives back what it does for the store.
    const free =
      !refused &&
      (state === "free" || state === "spare") &&
      has === this.#package;
    const job = this.holder();
    const holder = job ?? night;
    // A lease goes only to `free`: a spare place has its work to stop first.
    const runner = state === "free" && free && holder;
    this.#asked = runner ? undefined : { at: Date.now(), free };
    this.#paused = state === "paused";
    this.#freed = undefined;
    return {
      package: this.#package,
      ...(runner ? { runner } : holder && { holder }),
      ...(!job && night && { night: true as const }),
    };
  }
  choose(token: string, job: Job, deadline: number): Choice {
    const now = Date.now();
    const ended = this.#storage.kv.get<Record<string, number>>("ended");
    // As the coordinator's `place` has it. A call can arrive after its job has ended.
    if (
      ended?.[token] ||
      !Number.isSafeInteger(deadline) ||
      deadline <= now ||
      deadline > now + 360 * minute
    )
      return { place: "container" };
    const chosen = this.#chosen();
    let mine = chosen[token];
    if (!mine) {
      const holder = Object.values(chosen).find(({ own }) => own);
      // Whether the container could still read the film after `own` failed to, `left` from now.
      const inTime = (left: number) =>
        now + left + offerWait + limits.own.read + atContainer <= deadline;
      const may =
        leaves(job) &&
        !this.#paused &&
        !this.#refused &&
        this.#storage.kv.get<StopWord>("word") !== "none";
      if (may && holder) {
        const left = holder.film * ownPace - (now - holder.since);
        if (
          left <= longestWait &&
          left >= -longestOverrun &&
          inTime(Math.max(0, left))
        )
          return this.#wait(now);
      }
      const asked = this.#asked;
      const own =
        may && !holder && !!asked?.free && now - asked.at <= gone && inTime(0);
      // Let go a moment ago: it has had no time to ask.
      if (
        !own &&
        may &&
        !holder &&
        this.#freed !== undefined &&
        now - this.#freed <= gone &&
        inTime(0)
      )
        return this.#wait(now);
      mine = {
        own,
        until: deadline,
        since: now,
        film: (job.endsAt - job.startsAt) * 1000,
      };
      this.#storage.kv.put("chosen", { ...chosen, [token]: mine });
    }
    return mine.own
      ? { place: "own", package: this.#package }
      : { place: "container" };
  }
  #wait(now: number): Choice {
    this.#waited = now;
    return { place: "wait" };
  }
  /** The job is done with `own`, and is not offered it again. */
  free(token: string) {
    const chosen = this.#chosen();
    const mine = chosen[token];
    if (!mine?.own) return;
    this.#freed = Date.now();
    this.#storage.kv.put("chosen", {
      ...chosen,
      [token]: { ...mine, own: false },
    });
  }
}
