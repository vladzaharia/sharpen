/** What a stack knows of a job: its name and whether it stays above the open one. */
export type Job = { id: string; pinned?: boolean };
/** How a job is drawn: open, one line under the open one, or a stripe of its
 * full paint while every job is shut. */
export type Form = "open" | "shut" | "stripe";
export type Place = {
  form: Form;
  first: boolean;
  last: boolean;
  /** Open with nothing else to open, so its line is no button. */
  only: boolean;
};
/** Why a job left: done, so the line changes, or taken away by somebody else. */
export type Leaving = "done" | "withdrawn";
export type Gone<T> = { job: T; place: Place; how: "line" | "fade" };
export type Scene<T extends Job> = {
  /** In the order they are seen. */
  jobs: T[];
  open: string | null;
  gone: Gone<T>[];
  /** Counts the changes of place. A refresh of the same jobs is none. */
  turn: number;
};

/** The first in rank that is not pinned comes over the boards next. */
export const nextOf = (jobs: readonly Job[]): string | null =>
  (jobs.find((job) => !job.pinned) ?? jobs[0])?.id ?? null;

/** What is open: the wish, or the next one when that job is no longer there. */
export const openOf = (jobs: readonly Job[], wish: string | null) =>
  wish === null || jobs.some(({ id }) => id === wish) ? wish : nextOf(jobs);

/** Pinned jobs, the open one, then the others, each in rank. */
export function arrange<T extends Job>(
  jobs: readonly T[],
  open: string | null,
): T[] {
  if (open === null) return [...jobs];
  const above = (job: T) => (job.id === open ? 1 : job.pinned ? 0 : 2);
  return [0, 1, 2].flatMap((row) => jobs.filter((job) => above(job) === row));
}

export function placeOf<T extends Job>(
  { jobs, open }: Pick<Scene<T>, "jobs" | "open">,
  id: string,
): Place {
  return {
    form: open === null ? "stripe" : id === open ? "open" : "shut",
    first: jobs[0]?.id === id,
    last: jobs.at(-1)?.id === id,
    // Shut, even a single job needs its button, or nothing opens it.
    only: jobs.length === 1 && open === id,
  };
}

const same = <T extends Job>(one: Scene<T>, jobs: T[], open: string | null) =>
  one.open === open &&
  one.jobs.length === jobs.length &&
  one.jobs.every(({ id }, index) => id === jobs[index]?.id);

/** The next scene. A job that is no longer in the list goes, and what was
 * still going from the change before is gone at once. */
export function follow<T extends Job>(
  before: Scene<T> | null,
  list: readonly T[],
  wish: string | null,
  leaving: Leaving = "done",
  /** The list keeps the order it was given. */
  steady?: boolean,
): Scene<T> {
  // What stands in for a wish that is gone stays open while it is listed.
  const listed = (id: string | null) => list.some((job) => job.id === id);
  const open =
    before && wish !== null && !listed(wish) && listed(before.open)
      ? before.open
      : openOf(list, wish);
  const jobs = steady ? [...list] : arrange(list, open);
  if (!before) return { jobs, open, gone: [], turn: 0 };
  if (same(before, jobs, open)) return { ...before, jobs };
  return {
    jobs,
    open,
    gone: before.jobs
      .filter(({ id }) => !jobs.some((job) => job.id === id))
      .map((job) => ({
        job,
        place: placeOf(before, job.id),
        how: job.id === before.open && leaving === "done" ? "line" : "fade",
      })),
    turn: before.turn + 1,
  };
}
