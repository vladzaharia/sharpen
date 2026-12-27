import type { Dispatch } from "../jobs";
import type { WorkState } from "./doors";

/** A place that has not asked for this long, three asks, is not there. */
const gone = 90_000;

export type Choice = { place: "own"; package: string } | { place: "container" };
export type Choosing = {
  choose(
    token: string,
    job: Pick<Dispatch, "request" | "previous">,
    deadline: number,
  ): Choice;
  free(token: string): void;
};

/** What a job was told, kept until its end. At most one holds `own`. */
type Chosen = Record<string, { own: boolean; until: number }>;

/**
 * Which place reads a job. The choice is stored, so a coordinator that starts again still hands `own` to its runner.
 * The last ask is not: until the place asks again, jobs go to the container.
 */
export class Places {
  #storage: DurableObjectStorage;
  #package: string;
  #asked?: { at: number; free: boolean };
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
  work({ state, package: has }: { state: WorkState; package: string | null }) {
    // A place with another package cannot take a job, so none is kept for it.
    const free = state === "free" && has === this.#package;
    this.#asked = { at: Date.now(), free };
    const runner =
      free && Object.entries(this.#chosen()).find(([, { own }]) => own)?.[0];
    return { package: this.#package, ...(runner && { runner }) };
  }
  choose(
    token: string,
    { request, previous }: Pick<Dispatch, "request" | "previous">,
    deadline: number,
  ): Choice {
    const chosen = this.#chosen();
    let mine = chosen[token];
    if (!mine) {
      const asked = this.#asked;
      // As `Leases.open` has it: a film somebody uploaded, or one read before, stays with the container.
      const leaves = !!request.recording && !request.feeds.length && !previous;
      mine = {
        own:
          leaves &&
          !!asked?.free &&
          Date.now() - asked.at <= gone &&
          !Object.values(chosen).some(({ own }) => own),
        until: deadline,
      };
      this.#storage.kv.put("chosen", { ...chosen, [token]: mine });
    }
    return mine.own
      ? { place: "own", package: this.#package }
      : { place: "container" };
  }
  /** The job is done with `own`, and is not offered it again. */
  free(token: string) {
    const chosen = this.#chosen();
    const mine = chosen[token];
    if (mine?.own)
      this.#storage.kv.put("chosen", {
        ...chosen,
        [token]: { ...mine, own: false },
      });
  }
}
