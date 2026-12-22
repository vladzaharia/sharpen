/** Something the person has to do now. `rank` is a fixed list of each app, lowest first. */
export type Job = {
  id: string;
  place: string;
  rank: number;
  /** Stays above the others and cannot be put off. */
  pinned?: boolean;
  /** Epoch ms from which there is nothing left to do. */
  until?: number;
};

/** The jobs in the order they come up. `put` holds when "Later" was pressed on a job, in epoch ms. */
export function nextJobs(
  jobs: Job[],
  put: Record<string, number>,
  now: number,
): Job[] {
  const place = (job: Job) => (job.pinned ? -1 : (put[job.id] ?? 0));
  return jobs
    .filter((job) => !(job.until !== undefined && job.until <= now))
    .sort((a, b) => place(a) - place(b) || a.rank - b.rank);
}
