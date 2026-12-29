import type { Dispatch } from "../jobs";
import type { WorkState } from "./doors";
import { gone, leaves, limits, offerWait } from "./lease";
import type { StopWord } from "./report";

const minute = 60_000;
/** A question that says what the last one said is stored again only after this long. */
const storeAgain = 20_000;
/** How long ago a stored time was. One ahead of now, after the clock jumped back, counts as none. */
const since = (at: number, now = Date.now()) =>
  at <= now ? now - at : Infinity;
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
  choose(token: string, job: Job, deadline: number): Choice | Promise<Choice>;
  free(token: string): void;
};

/** What a job was told, kept until its end. At most one holds `own`, `since` then and with this much film. */
type Chosen = Record<
  string,
  { own: boolean; until: number; since: number; film: number }
>;

/** What the choice needs of the place's last question. Stored: the object leaves memory between two questions. */
type Heard = {
  /** Absent once a runner is named: the `free` that took a job says nothing of the next. `package` is the release it was judged against. */
  asked?: { at: number; free: boolean; package: string };
  paused?: boolean;
  refused?: boolean;
  /** Its courier hands over a record, so it may make the skeletons of new film. */
  records?: boolean;
  /** When `own` was let go and has not asked since. */
  freed?: number;
};

/**
 * Which place reads a job. The choice is stored, so a coordinator that starts again still hands `own` to its runner,
 * and so is what was last heard of the place.
 */
export class Places {
  #storage: DurableObjectStorage;
  #package: string;
  constructor(storage: DurableObjectStorage, current: string) {
    this.#storage = storage;
    this.#package = current;
  }
  #heard(): Heard {
    return this.#storage.kv.get<Heard>("heard") ?? {};
  }
  #hear(heard: Heard) {
    this.#storage.kv.put("heard", heard);
  }
  /** It asked a moment ago, for this release, and could take a job. */
  #there({ asked }: Heard) {
    return (
      !!asked?.free &&
      asked.package === this.#package &&
      since(asked.at) <= gone
    );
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
    return !this.holder() && this.#there(this.#heard());
  }
  /** A job was told to wait a moment ago: it asks again, and `own` is for it. Stored: the object leaves memory between two questions. */
  awaited(): boolean {
    return since(this.#storage.kv.get<number>("waited") ?? 0) <= gone;
  }
  /** The run of the night gives way: until that is over, a job waits for `own`. */
  yielding() {
    this.#hear({ ...this.#heard(), freed: Date.now() });
  }
  /** Whether the place was there. It asks again within seconds, so to a job it is free. */
  yielded(there: boolean) {
    const { freed, ...heard } = this.#heard();
    this.#hear(
      there
        ? {
            ...heard,
            freed,
            asked: { at: Date.now(), free: true, package: this.#package },
          }
        : heard,
    );
  }
  /** Under `none`, and to a courier that is too old, no job goes. `other`, skeletons or a film of the night, has `own`
   * while no job does. */
  work(
    {
      state,
      package: has,
      records = false,
    }: { state: WorkState; package: string | null; records?: boolean },
    refused = false,
    other?: string,
  ) {
    // A place with another package cannot take a job, so none is kept for it.
    // To a job a spare place is free: it gives back what it does for the store.
    const free =
      !refused &&
      (state === "free" || state === "spare") &&
      has === this.#package;
    const job = this.holder();
    const holder = job ?? other;
    // A lease goes only to `free`: a spare place has its work to stop first.
    const runner = state === "free" && free && holder;
    const now = Date.now();
    const paused = state === "paused";
    const last = this.#heard();
    const same = runner
      ? !last.asked
      : last.asked?.free === free &&
        last.asked.package === this.#package &&
        since(last.asked.at, now) < storeAgain;
    if (
      !same ||
      last.paused !== paused ||
      last.refused !== refused ||
      !!last.records !== records ||
      last.freed !== undefined
    )
      this.#hear({
        ...(!runner && {
          asked: { at: now, free, package: this.#package },
        }),
        paused,
        refused,
        records,
      });
    return {
      package: this.#package,
      ...(runner ? { runner } : holder && { holder }),
      ...(!job && other && { other: true as const }),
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
      // Whether the container could still read the film after `own` failed to, `left` from now.
      const place = leaves(job)
        ? this.#place(
            chosen,
            (left) =>
              now + left + offerWait + limits.own.read + atContainer <=
              deadline,
          )
        : "container";
      if (place === "wait") return this.#wait(now);
      const own = place === "own";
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
  /** The skeletons of a new film, by a review's rule. Their time begins anew in the container, so `own` is never too late. */
  bodies(): Choice["place"] {
    if (!this.records()) return "container";
    const place = this.#place(this.#chosen(), () => true);
    return place === "wait" ? this.#wait(Date.now()).place : place;
  }
  records() {
    return !!this.#heard().records;
  }
  #place(chosen: Chosen, inTime: (left: number) => boolean): Choice["place"] {
    const now = Date.now();
    const heard = this.#heard();
    if (
      heard.paused ||
      heard.refused ||
      this.#storage.kv.get<StopWord>("word") === "none"
    )
      return "container";
    const holder = Object.values(chosen).find(({ own }) => own);
    if (holder) {
      const left = holder.film * ownPace - (now - holder.since);
      return left <= longestWait &&
        left >= -longestOverrun &&
        inTime(Math.max(0, left))
        ? "wait"
        : "container";
    }
    if (!inTime(0)) return "container";
    if (this.#there(heard)) return "own";
    // Let go a moment ago: it has had no time to ask.
    return heard.freed !== undefined && since(heard.freed, now) <= gone
      ? "wait"
      : "container";
  }
  #wait(now: number): Choice {
    this.#storage.kv.put("waited", now);
    return { place: "wait" };
  }
  /** The job is done with `own`, and is not offered it again. */
  free(token: string) {
    const chosen = this.#chosen();
    const mine = chosen[token];
    if (!mine?.own) return;
    this.#hear({ ...this.#heard(), freed: Date.now() });
    this.#storage.kv.put("chosen", {
      ...chosen,
      [token]: { ...mine, own: false },
    });
  }
}
